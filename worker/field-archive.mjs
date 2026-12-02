// Only completed walkarounds can be deliberately queued, to a fixed work/school
// OneDrive folder. References to Graph upload sessions are bearer capabilities.
function faConfig(env) {
  const {FIELD_ARCHIVE_TENANT:tenant, FIELD_ARCHIVE_CLIENT:client, FIELD_ARCHIVE_SECRET:secret,
    FIELD_ARCHIVE_DRIVE:drive, FIELD_ARCHIVE_FOLDER:folder, FIELD_ARCHIVE_SESSION_KEY:key,
    FIELD_ARCHIVE_TRANSFER_HOSTS:hostList}=env;
  if(!fieldMediaId.test(tenant||'')||!fieldMediaId.test(client||'')||!secret||!drive||!folder||!key||key.length<32||!hostList)return null;
  const hosts=new Set(hostList.split(',').map(s=>s.trim().toLowerCase()).filter(s=>/^[a-z0-9.-]+$/.test(s)));
  if(!hosts.size)return null;
  return {tenant,client,secret,drive,folder,key,hosts};
}
const faInfo=j=>({state:j.state,uploadedBytes:j.uploaded_bytes,verifiedAt:j.verified_at,error:j.error});
const faSleepUntil=()=>Date.now()+60000;
class FieldArchiveFailure extends Error {
  constructor(message,retry=60){super(message);this.retry=retry;}
}
function faTransferUrl(value,cfg) {
  let u;try{u=new URL(value);}catch{}
  if(!u||u.protocol!=='https:'||u.username||u.password||u.port||!cfg.hosts.has(u.hostname))throw new FieldArchiveFailure('archive_transfer_host_unapproved',300);
  return u.href;
}
async function faHTTP(url,init={}) {
  // No provider URLs, tokens or response bodies enter logs or client errors.
  const res=await fetch(url,{...init,redirect:'manual',signal:AbortSignal.timeout(20000)});
  if(res.status===429||res.status===503) {
    const raw=res.headers.get('Retry-After'),t=Number(raw)||((Date.parse(raw)-Date.now())/1000);
    throw new FieldArchiveFailure('provider_busy',Math.min(86400,Math.max(5,t||60)));
  }
  return res;
}
async function faToken(cfg) {
  const res=await faHTTP('https://login.microsoftonline.com/'+cfg.tenant+'/oauth2/v2.0/token',{method:'POST',
    body:new URLSearchParams({grant_type:'client_credentials',client_id:cfg.client,client_secret:cfg.secret,scope:'https://graph.microsoft.com/.default'})});
  const token=res.ok?(await res.json()).access_token:null;
  if(!token)throw new FieldArchiveFailure('archive_authorization_unavailable',300);
  return token;
}
async function faCrypt(cfg,mediaId,value,decrypt=false) {
  const te=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',te.encode(cfg.key)),{name:'AES-GCM'},false,['encrypt','decrypt']);
  const aad=te.encode([cfg.tenant,cfg.drive,cfg.folder,mediaId].join('/'));
  if(decrypt){
    const bytes=Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
    return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad},key,bytes.slice(12)));
  }
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,te.encode(value)));
  return btoa(String.fromCharCode(...iv,...bytes));
}
async function faRange(env,media,start,length){
  const data=new Uint8Array(length);
  let pos=start;
  while(pos<start+length) {
    const slot=Math.floor(pos/fieldMediaChunk),object=await env.BUCKET.get(fmKey(media.id,slot));
    if(!object)throw new FieldArchiveFailure('private_original_unavailable');
    const piece=new Uint8Array(await object.arrayBuffer());
    const at=pos%fieldMediaChunk, take=Math.min(piece.length-at,start+length-pos);
    if(take<=0)throw new FieldArchiveFailure('private_original_incomplete');
    data.set(piece.subarray(at,at+take),pos-start);pos+=take;
  }
  return data;
}
async function faVerify(cfg,token,media,item,graph,filename) {
  if(!item.id||!item.file||item.name!==filename||item.size!==media.bytes||!item.eTag||
     item.parentReference?.id!==cfg.folder||item.parentReference?.driveId!==cfg.drive)throw new FieldArchiveFailure('archive_destination_mismatch',3600);
  const route=graph+'/items/'+encodeURIComponent(item.id);
  const auth={Authorization:'Bearer '+token};
  let response=await faHTTP(route+'/content',{headers:auth});
  if(response.status===302)response=await faHTTP(faTransferUrl(response.headers.get('Location'),cfg)); // Never forward Graph token.
  if(!response.ok||!response.body)throw new FieldArchiveFailure('archive_verification_unavailable');
  const reader=response.body.getReader(),stream=typeof crypto.DigestStream==='function'?new crypto.DigestStream('SHA-256'):null;
  const writer=stream?.getWriter(),buffer=writer?null:new Uint8Array(media.bytes);let offset=0;
  try {
    while(true){
      const {done,value}=await reader.read();if(done)break;
      if(offset+value.length>media.bytes){await reader.cancel();throw new FieldArchiveFailure('archive_checksum_mismatch',3600);}
      if(writer)await writer.write(value);else buffer.set(value,offset);offset+=value.length;
    }
    if(writer)await writer.close();
    const digest=writer?fmHex(await stream.digest):await fmDigest(buffer);
    if(offset!==media.bytes||digest!==media.sha256)throw new FieldArchiveFailure('archive_checksum_mismatch',3600);
  } finally{reader.releaseLock();if(writer)writer.releaseLock();}
  // A concurrently changed remote object must never be marked verified.
  const confirmed=await faHTTP(route+'?$select=id,eTag,parentReference',{headers:auth});
  const now=confirmed.ok?await confirmed.json():null;
  if(now?.eTag!==item.eTag || now?.parentReference?.id!==cfg.folder || now?.parentReference?.driveId!==cfg.drive)
    throw new FieldArchiveFailure('archive_changed_during_verification');
}
async function faStep(env,cfg,media,job,lease) {
  const token=await faToken(cfg),auth={Authorization:'Bearer '+token};
  const graph='https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(cfg.drive);
  const ext={'video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm','video/3gpp':'3gp'}[media.mime];
  const filename='field-'+media.id+'.'+ext;
  const dest=graph+'/items/'+encodeURIComponent(cfg.folder)+':/'+filename;
  // Resolves a lost last PUT response and prevents overwriting a conflicting file.
  const existing=await faHTTP(dest+'?$select=id,name,size,file,eTag,parentReference',{headers:auth});
  if(existing.ok){
    const item=await existing.json();await faVerify(cfg,token,media,item,graph,filename);
    await env.DB.prepare("UPDATE field_archive_jobs SET state='verified',remote_id=?,uploaded_bytes=?,verified_at=?,session=NULL,error=NULL,next_attempt=0 WHERE media_id=? AND lease=?")
      .bind(item.id,media.bytes,fmNow(),media.id,lease).run();return;
  }
  if(existing.status!==404)throw new FieldArchiveFailure('archive_folder_access_failed',300);
  let session=null,start=0,rangeEnd=media.bytes-1;
  if(job.session) {
    session=faTransferUrl(await faCrypt(cfg,media.id,job.session,true),cfg);
    const status=await faHTTP(session);
    if(status.status===404||status.status===410)session=null;
    else{
      const ranges=status.ok?(await status.json()).nextExpectedRanges:null;
      const parsed=Array.isArray(ranges)?ranges.map(r=>/^(\d+)-(\d*)$/.exec(r)).filter(Boolean).map(m=>[Number(m[1]),m[2]?Number(m[2]):media.bytes-1]).sort((a,b)=>a[0]-b[0]):[];
      if(!parsed.length)throw new FieldArchiveFailure('archive_session_status_unavailable');
      [start,rangeEnd]=parsed[0];
    }
  }
  if(!session){
    const result=await faHTTP(dest+':/createUploadSession',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({item:{'@microsoft.graph.conflictBehavior':'fail',name:filename}})});
    if(!result.ok)throw new FieldArchiveFailure('archive_session_unavailable');
    session=faTransferUrl((await result.json()).uploadUrl,cfg);
    const saved=await env.DB.prepare("UPDATE field_archive_jobs SET state='uploading',session=?,error=NULL WHERE media_id=? AND lease=?")
      .bind(await faCrypt(cfg,media.id,session),media.id,lease).run();
    if(!saved.meta.changes)return;
  }
  if(!Number.isSafeInteger(start)||start<0||start>=media.bytes||!Number.isSafeInteger(rangeEnd)||rangeEnd<start)throw new FieldArchiveFailure('archive_range_unavailable');
  const length=Math.min(5*fieldMediaChunk,rangeEnd-start+1,media.bytes-start);
  if(start+length!==media.bytes && length%(320*1024)!==0)throw new FieldArchiveFailure('archive_fragment_alignment');
  const data=await faRange(env,media,start,length);
  const put=await faHTTP(session,{method:'PUT',headers:{'Content-Length':String(length),'Content-Range':'bytes '+start+'-'+(start+length-1)+'/'+media.bytes},body:data});
  if(![200,201,202].includes(put.status))throw new FieldArchiveFailure('archive_range_retry');
  await env.DB.prepare('UPDATE field_archive_jobs SET state=?,uploaded_bytes=?,error=NULL,next_attempt=0 WHERE media_id=? AND lease=?')
    .bind(put.status===202?'uploading':'verifying',start+length,media.id,lease).run();
}
const faJob=(env,id)=>env.DB.prepare('SELECT * FROM field_archive_jobs WHERE media_id=?').bind(id).first();
async function faRun(env,cfg,row) {
  const lease=crypto.randomUUID(),now=Date.now();
  const job=await env.DB.prepare("UPDATE field_archive_jobs SET lease=?,lease_until=? WHERE media_id=? AND state!='verified' AND lease_until<=? AND next_attempt<=? RETURNING *")
    .bind(lease,now+120000,row.id,now,now).first();
  if(!job)return faJob(env,row.id);
  try{
    if(job.drive!==cfg.drive || job.folder!==cfg.folder)throw new FieldArchiveFailure('archive_destination_changed',3600);
    await faStep(env,cfg,row,job,lease);
  }catch(err){
    const safe=err instanceof FieldArchiveFailure;
    await env.DB.prepare('UPDATE field_archive_jobs SET error=?,next_attempt=? WHERE media_id=? AND lease=?')
      .bind(safe?err.message:'archive_temporarily_unavailable',Date.now()+(safe?err.retry:60)*1000,row.id,lease).run();
  }finally{
    await env.DB.prepare('UPDATE field_archive_jobs SET lease=NULL,lease_until=0 WHERE media_id=? AND lease=?').bind(row.id,lease).run();
  }
  return faJob(env,row.id);
}
async function fieldArchiveAction(env,actor,row) {
  const cfg=faConfig(env);
  if(!cfg||!env.BUCKET)return json({error:'archive_not_configured'},503);
  if(row.kind!=='walkaround'||!row.completed_at || !(row.owner_id===actor.id || actor.role==='admin') || !await fmAccess(env,actor,row,'read'))return fmDenied();
  await env.DB.prepare('INSERT INTO field_archive_jobs(media_id,requested_by,drive,folder,created_at) VALUES(?,?,?,?,?) ON CONFLICT(media_id) DO NOTHING')
    .bind(row.id,actor.id,cfg.drive,cfg.folder,fmNow()).run();
  return json({archive:faInfo(await faRun(env,cfg,row))});
}
// Optional scheduled entry. A cron only advances originals explicitly queued by
// an active member who still has permission for that inspection.
export async function fieldArchiveTick(env) {
  const cfg=faConfig(env);if(!cfg || !env.BUCKET)return;
  const jobs=(await env.DB.prepare("SELECT * FROM field_archive_jobs WHERE state!='verified' AND next_attempt<=? AND lease_until<=? ORDER BY next_attempt,created_at LIMIT 2").bind(Date.now(),Date.now()).all()).results;
  for(const job of jobs) {
    const row=await fmGet(env.DB,job.media_id);
    const member=await env.DB.prepare("SELECT id,status,role,COALESCE(position_id,role) AS positionId FROM account_members WHERE id=? AND status='active'").bind(job.requested_by).first();
    const position=member && await resolveAccountPosition(env,member.positionId);
    const actor=position && position.baseRole===member.role ? {...member,effectiveGrants:position.grants,tank:position.tank}:null;
    if(!actor || !row || !(row.owner_id===actor.id||actor.role==='admin') || !await fmAccess(env,actor,row,'read')) {
      await env.DB.prepare("UPDATE field_archive_jobs SET error='archive_permission_required',next_attempt=? WHERE media_id=? AND lease_until<=?").bind(faSleepUntil()+240000,job.media_id,Date.now()).run();continue;
    }
    await faRun(env,cfg,row);
  }
}
