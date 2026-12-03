// Field originals live only in a private R2 namespace. Every first read, range
// request and retry resolves the present membership and resource assignment.
const fieldMediaChunk = 1024 * 1024;
const fieldMediaId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fieldMediaHash = /^[0-9a-f]{64}$/;
const fieldMediaImages = ['image/jpeg','image/png','image/webp','image/heic','image/heif'];
const fieldMediaTypes = {
  licence: [...fieldMediaImages,'application/pdf'], receipt: [...fieldMediaImages,'application/pdf'],
  outreach: fieldMediaImages, walkaround: ['video/mp4','video/webm','video/quicktime','video/3gpp']
};
const fmDenied = () => json({error:'not_found_or_forbidden'},404);
const fmBad = () => json({error:'invalid_field_document'},400);
const fmConflict = () => json({error:'stale_or_conflicting_record'},409);
const fmNow = () => new Date().toISOString();
const fmHex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2,'0')).join('');
const fmDigest = async buffer => fmHex(await crypto.subtle.digest('SHA-256',buffer));
const fmGet = (db,id) => db.prepare('SELECT * FROM field_media WHERE id=?').bind(id).first();
const fmExpense = (db,id) => db.prepare('SELECT * FROM field_expenses WHERE id=?').bind(id).first();
const fmKey = (id,n) => 'private-field-original/v1/'+id+'/'+n;
const fmCost = value => Number.isSafeInteger(value) && value>0 && value<=100000000;
const fmManager = member => ['admin','organiser'].includes(member.role);
function fmMember(shift,member) {
  return shift && (shift.tank.organiser_id===member.id || shift.shift.driver_id===member.id || shift.crew.some(c=>c.member_id===member.id && c.status!=='standby'));
}
async function fmLicenceReviewer(env,member,owner) {
  if(!fmManager(member)) return false;
  if(member.role==='admin')return positionAllows(member,'approveDriver','write',{});
  // Licences have no tank. An assigned approver must share an actual managed
  // tank with the driver; an unscoped fleet approver can review new drivers.
  if(!member.tank && positionAllows(member,'approveDriver','write',{assignedIds:[]}))return true;
  const rows=await env.DB.prepare('SELECT DISTINCT t.id,t.organiser_id FROM field_tanks t JOIN field_shifts s ON s.tank_id=t.id WHERE s.driver_id=?').bind(owner).all();
  return rows.results.some(t=>positionAllows(member,'approveDriver','write',fieldTankContext(t,null,[],member)));
}
async function fmAccess(env,actor,row,operation='read',attachedAccess) {
  const owns=actor.id===row.owner_id;
  if(row.kind==='licence') {
    if(owns) return actor.role==='driver' && positionAllows(actor,'licence',operation,{ownerId:actor.id,assignedIds:[actor.id],tankScoped:false});
    return operation==='read' && fmLicenceReviewer(env,actor,row.owner_id);
  }
  if(row.kind==='receipt' && owns && row.expense_id){
    const personal=await env.DB.prepare('SELECT s.tank_id FROM field_expenses c JOIN field_shifts s ON s.id=c.shift_id WHERE c.id=? AND c.shift_id=? AND c.owner_id=?').bind(row.expense_id,row.shift_id,actor.id).first();
    if(personal && positionAllows(actor,'claims',operation,{ownerId:actor.id,assignedIds:[actor.id],tankId:personal.tank_id}))return true;
  }
  const a=attachedAccess || await fieldShiftAccess(env,actor,row.shift_id);
  if(a) {
    const ctx={...a.context,ownerId:row.owner_id};
    if(row.kind==='receipt') {
      if(owns && fmMember(a,actor) && positionAllows(actor,'claims',operation,ctx)) return true;
      return operation==='read' && fmManager(actor) && positionAllows(actor,'approveExpense','write',ctx);
    }
    if(row.kind==='outreach') {
      if(row.consent==='withdrawn')return false;
      if(owns && actor.role==='bochur' && fmMember(a,actor) && positionAllows(actor,'photos',operation,ctx))return true;
      return operation==='read' && positionAllows(actor,'photos','read',ctx) && (fmMember(a,actor)||fmManager(actor));
    }
    if(row.kind==='walkaround') {
      if(owns && actor.role==='driver' && a.shift.driver_id===actor.id && positionAllows(actor,'condition',operation,ctx))return true;
      if(operation==='read' && fmManager(actor) && positionAllows(actor,'condition','read',ctx))return true;
    }
  }
  return operation==='read' && row.kind==='walkaround' && row.completed_at && typeof fieldCustodyClipAllowed==='function' &&
    await fieldCustodyClipAllowed(env,actor,row.shift_id,row.id);
}
function fmMeta(row) {
  return {id:row.id,kind:row.kind,ownerId:row.owner_id,shiftId:row.shift_id,expenseId:row.expense_id,
    bytes:row.bytes,mime:row.mime,sha256:row.sha256,capturedAt:row.captured_at,createdAt:row.created_at,
    uploadedAt:row.completed_at,consent:row.consent,consentNote:row.consent_note,decision:row.decision,expiresOn:row.expires_on};
}
export async function fieldMediaWalkaround(env,member,shiftId,mediaId) {
  if(!fieldMediaId.test(mediaId||''))return null;
  const row=await fmGet(env.DB,mediaId);
  return row && row.completed_at && row.shift_id===shiftId && row.owner_id===member.id && row.kind==='walkaround' &&
    await fmAccess(env,member,row,'write') ? fmMeta(row) : null;
}
async function fmStart(env,actor,b) {
  if(!fieldMediaId.test(b.id||'') || !Object.hasOwn(fieldMediaTypes,b.kind) || !fieldMediaTypes[b.kind].includes(b.mime) ||
      !Number.isSafeInteger(b.bytes) || b.bytes<=0 || b.bytes>(b.kind==='walkaround'?40:10)*fieldMediaChunk ||
      !fieldMediaHash.test(b.sha256||''))return fmBad();
  if(b.capturedAt && (typeof b.capturedAt!=='string'||!/^\d{4}-\d\d-\d\dT/.test(b.capturedAt)||!Number.isFinite(Date.parse(b.capturedAt))))return fmBad();
  const capture=b.capturedAt?new Date(b.capturedAt).toISOString():null;
  const note=b.kind==='outreach'?String(b.consentNote||'').trim():null;
  if(b.kind==='outreach' && (!['team','publication'].includes(b.consent) || !note || note.length>400))return fmBad();
  if(b.kind!=='licence' && !fieldId(b.shiftId) || b.kind==='receipt' && !fieldMediaId.test(b.expenseId||''))return fmBad();
  const row={id:b.id,kind:b.kind,owner_id:actor.id,shift_id:b.kind==='licence'?null:b.shiftId,expense_id:b.kind==='receipt'?b.expenseId:null,
    mime:b.mime,bytes:b.bytes,sha256:b.sha256,captured_at:capture,created_at:fmNow(),consent:b.kind==='outreach'?b.consent:null,consent_note:note};
  if(!await fmAccess(env,actor,row,'write'))return fmDenied();
  if(row.kind==='receipt') {
    const expense=await fmExpense(env.DB,row.expense_id||'');
    if(!expense||expense.owner_id!==actor.id || expense.shift_id!==row.shift_id || !['requested','preapproved','submitted'].includes(expense.status))return fmDenied();
  }
  await env.DB.prepare('INSERT INTO field_media(id,kind,owner_id,shift_id,expense_id,mime,bytes,sha256,captured_at,created_at,consent,consent_note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
    .bind(row.id,row.kind,row.owner_id,row.shift_id,row.expense_id,row.mime,row.bytes,row.sha256,row.captured_at,row.created_at,row.consent,row.consent_note).run();
  const stored=await fmGet(env.DB,row.id);
  if(!stored||Object.keys(row).some(key=>key!=='created_at' && row[key]!==stored[key]))return fmConflict();
  const parts=await env.DB.prepare('SELECT part FROM field_media_parts WHERE media_id=? ORDER BY part').bind(row.id).all();
  return json({media:fmMeta(stored),chunkSize:fieldMediaChunk,received:parts.results.map(p=>p.part)});
}
function fmRecognisedOriginal(bytes,mime){
  const text=(a,b)=>String.fromCharCode(...bytes.subarray(a,b));
  const starts=(...v)=>v.every((n,i)=>bytes[i]===n);
  if(mime==='image/jpeg')return starts(255,216,255);
  if(mime==='image/png')return starts(137,80,78,71,13,10,26,10);
  if(mime==='image/webp')return text(0,4)==='RIFF' && text(8,12)==='WEBP';
  if(mime==='application/pdf')return text(0,5)==='%PDF-';
  if(mime==='video/webm')return starts(0x1a,0x45,0xdf,0xa3);
  if(mime==='video/quicktime' && ['moov','mdat','wide'].includes(text(4,8)))return true;
  if(text(4,8)!=='ftyp')return false;
  if(mime==='image/heic'||mime==='image/heif'){
    const end=Math.min(bytes.length,128,new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0));
    const brands=[];for(let i=8;i+4<=end;i+=4)if(i!==12)brands.push(text(i,i+4));
    return brands.some(s=>['heic','heix','hevc','hevx','mif1','msf1'].includes(s));
  }
  return ['video/quicktime','video/mp4','video/3gpp'].includes(mime);
}
// Limit streamed input even for clients that omit or falsify Content-Length.
async function fmReadPart(req,length) {
  if(!req.body || (req.headers.has('Content-Length') && Number(req.headers.get('Content-Length'))!==length))return null;
  const reader=req.body.getReader(),data=new Uint8Array(length);let offset=0;
  try {
    while(true) {
      const {done,value}=await reader.read();if(done)break;
      if(offset+value.length>length){await reader.cancel();return null;}
      data.set(value,offset);offset+=value.length;
    }
  } finally {reader.releaseLock();}
  return offset===length?data:null;
}
async function fmPart(req,env,row,part) {
  if(!Number.isSafeInteger(part) || part<0 || part>=Math.ceil(row.bytes/fieldMediaChunk))return fmBad();
  const length=Math.min(fieldMediaChunk,row.bytes-part*fieldMediaChunk);
  const data=await fmReadPart(req,length);if(!data)return fmBad();
  const hash=await fmDigest(data), declared=req.headers.get('X-Chunk-SHA256');
  if(hash!==declared)return json({error:'chunk_checksum_mismatch'},422);
  if(part===0 && !fmRecognisedOriginal(data,row.mime))return json({error:'unsupported_file_contents'},415);
  const key=fmKey(row.id,part);
  // Conditional key creation means concurrent requests cannot replace an
  // already recorded chunk, even in the gap between R2 and the D1 write.
  const object=await env.BUCKET.put(key,data,{onlyIf:{etagDoesNotMatch:'*'},customMetadata:{sha256:hash}}) || await env.BUCKET.head(key);
  if(!object || object.size!==length || object.customMetadata?.sha256!==hash)return fmConflict();
  await env.DB.prepare('INSERT INTO field_media_parts(media_id,part,bytes,sha256) VALUES(?,?,?,?) ON CONFLICT(media_id,part) DO NOTHING').bind(row.id,part,length,hash).run();
  return json({part,sha256:hash});
}
async function fmFinish(env,row) {
  if(row.completed_at)return json({media:fmMeta(row)});
  const parts=(await env.DB.prepare('SELECT part,bytes,sha256 FROM field_media_parts WHERE media_id=? ORDER BY part').bind(row.id).all()).results;
  if(parts.length!==Math.ceil(row.bytes/fieldMediaChunk))return json({error:'parts_missing'},409);
  const hashStream=typeof crypto.DigestStream==='function'?new crypto.DigestStream('SHA-256'):null;
  const writer=hashStream?.getWriter(),buffer=writer?null:new Uint8Array(row.bytes);
  let offset=0;
  try {
    for(const [i,p] of parts.entries()) {
      if(i!==p.part || p.bytes!==Math.min(fieldMediaChunk,row.bytes-offset))return fmConflict();
      const object=await env.BUCKET.get(fmKey(row.id,i));
      if(!object)return json({error:'original_unavailable'},503);
      const chunk=new Uint8Array(await object.arrayBuffer());
      if(chunk.length!==p.bytes || await fmDigest(chunk)!==p.sha256)return json({error:'damaged_part'},422);
      if(writer)await writer.write(chunk);else buffer.set(chunk,offset);
      offset+=chunk.length;
    }
    if(writer)await writer.close();
    const hash=writer?fmHex(await hashStream.digest):await fmDigest(buffer);
    if(hash!==row.sha256)return json({error:'original_checksum_mismatch'},422);
  } finally {if(writer)writer.releaseLock();}
  await env.DB.prepare('UPDATE field_media SET completed_at=? WHERE id=? AND completed_at IS NULL').bind(fmNow(),row.id).run();
  return json({media:fmMeta(await fmGet(env.DB,row.id))});
}
async function fmOriginal(req,env,row) {
  if(!row.completed_at)return fmDenied();
  const tag='"'+row.sha256+'"';
  let start=0,end=row.bytes-1,partial=false;
  const range=req.headers.get('Range');
  if(range && (!req.headers.get('If-Range') || req.headers.get('If-Range')===tag)){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(m && (m[1] || m[2])){
      if(m[1]){start=Number(m[1]);end=m[2]?Math.min(end,Number(m[2])):end;}
      else start=Math.max(0,row.bytes-Number(m[2]));
      partial=Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end&&start<row.bytes;
    }
    if(!partial)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+row.bytes,'Cache-Control':'private, no-store'}});
  }
  const disposition=row.kind==='walkaround'?'inline':'attachment';
  const headers={'Content-Type':row.mime,'Content-Length':String(end-start+1),'Accept-Ranges':'bytes','ETag':tag,
    'Content-Disposition':disposition+'; filename="field-'+row.kind+'-'+row.id+'.'+
    ({'video/quicktime':'mov','video/3gpp':'3gp','image/jpeg':'jpg'}[row.mime]||row.mime.split('/')[1])+'"',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'"};
  if(partial)headers['Content-Range']='bytes '+start+'-'+end+'/'+row.bytes;
  let offset=start;
  const stream=req.method==='HEAD'?null:new ReadableStream({async pull(c){
    if(offset>end){c.close();return;}
    const part=Math.floor(offset/fieldMediaChunk),item=await env.BUCKET.get(fmKey(row.id,part));
    if(!item){c.error(new Error('Original unavailable'));return;}
    const data=new Uint8Array(await item.arrayBuffer()),at=offset%fieldMediaChunk;
    const piece=data.subarray(at,Math.min(at+end-offset+1,data.length));
    if(!piece.length){c.error(new Error('Incomplete original'));return;}
    offset+=piece.length;c.enqueue(piece);
  }});
  return new Response(stream,{status:partial?206:200,headers});
}
async function fmExpenseRights(env,actor,claim,attachedAccess) {
  const a=attachedAccess||await fieldShiftAccess(env,actor,claim.shift_id);
  if(!a){
    const historical=claim.id && claim.owner_id===actor.id && await env.DB.prepare('SELECT s.tank_id FROM field_expenses c JOIN field_shifts s ON s.id=c.shift_id WHERE c.id=? AND c.owner_id=?').bind(claim.id,actor.id).first();
    const owner=!!historical && positionAllows(actor,'claims','write',{tankId:historical.tank_id,ownerId:actor.id,assignedIds:[actor.id]});
    return {owner,approve:false,pay:false};
  }
  const ctx={...a.context,ownerId:claim.owner_id};
  const owner=claim.owner_id===actor.id && fmMember(a,actor) && positionAllows(actor,'claims','write',ctx);
  const approve=actor.id!==claim.owner_id && fmManager(actor) && positionAllows(actor,'approveExpense','write',ctx);
  const pay=actor.id!==claim.owner_id && fmManager(actor) && positionAllows(actor,'markPaid','write',ctx);
  return {owner,approve,pay};
}
async function fmClaimRequest(env,actor,b) {
  const purpose=typeof b.purpose==='string'?b.purpose.trim():'';
  if(!fieldMediaId.test(b.id||'')||!fmCost(b.requestedCents)||!purpose||purpose.length>280||!b.shiftId)return fmBad();
  const now=fmNow(),rights=await fmExpenseRights(env,actor,{shift_id:b.shiftId,owner_id:actor.id});
  if(!rights.owner)return fmDenied();
  await env.DB.prepare("INSERT INTO field_expenses(id,shift_id,owner_id,purpose,requested_cents,currency,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'requested',?,?) ON CONFLICT(id) DO NOTHING")
    .bind(b.id,b.shiftId,actor.id,purpose,b.requestedCents,typeof fieldCommunity==='function'?fieldCommunity(env).currency:'AUD',now,now).run();
  const c=await fmExpense(env.DB,b.id);
  if(c.owner_id!==actor.id || c.shift_id!==b.shiftId || c.purpose!==purpose || c.requested_cents!==b.requestedCents)return fmConflict();
  return json({expense:c});
}
async function fmApplyDecision(env,actor,target,body,isClaim,request) {
  const {action,id,version}=body;
  if(!fieldMediaId.test(id||''))return fmBad();
  const claimCol=isClaim?'expense_id':'media_id',table=isClaim?'field_expenses':'field_media';
  const fp=JSON.stringify([action,version??null,body.actualCents??null,body.receiptId??null,body.expiresOn??null]);
  const existing=await env.DB.prepare('SELECT * FROM field_document_events WHERE id=?').bind(id).first();
  if(existing && (existing[claimCol]!==target.id || existing.actor_id!==actor.id || existing.fingerprint!==fp))return fmConflict();
  const db=env.DB,now=fmNow();
  let statement;
  if(isClaim) {
    if(!Number.isSafeInteger(version)||version<1)return fmBad();
    const rights=await fmExpenseRights(env,actor,target);
    const transitions={preapprove:['approve',['requested'],'preapproved'],decline:['approve',['requested','submitted'],'declined'],
      submit:['owner',['requested','preapproved'],'submitted'],approve:['approve',['submitted'],'approved'],paid:['pay',['approved'],'paid']};
    const t=Object.hasOwn(transitions,action)?transitions[action]:null;
    if(!t||!rights[t[0]])return fmDenied();
    if(existing)return json({recorded:true});
    let actual=target.actual_cents,receipt=target.receipt_id,person=target.payee_person,ref=target.profile_ref;
    if(action==='submit'){
      if(!fmCost(body.actualCents)||!fieldMediaId.test(body.receiptId||''))return fmBad();
      const attached=await fmGet(db,body.receiptId);
      if(!attached || attached.owner_id!==actor.id || attached.expense_id!==target.id || attached.kind!=='receipt'|| !attached.completed_at)return fmBad();
      actual=body.actualCents;receipt=body.receiptId;
      const mapped=await rbMember(request,env);
      if(mapped?.personId && env.BUCKET && positionAllows(actor,'repayment','read',{ownerId:actor.id,assignedIds:[actor.id],tankScoped:false})){
        const url=new URL('/api/reimbursement-profile',request.url);url.searchParams.set('person',mapped.personId);
        const response=await reimbursementProfileRequest(new Request(url,{headers:request.headers}),env);
        if(!response.ok)return json({error:'private_profile_unavailable'},503);
        const summary=await response.json();if(summary.profile?.profileRef){person=mapped.personId;ref=summary.profile.profileRef;}
      }
    }
    if(!t[1].includes(target.status))return fmConflict();
    statement=db.prepare('UPDATE field_expenses SET status=?, actual_cents=?, receipt_id=?, payee_person=?, profile_ref=?, version=version+1, updated_at=?, last_event=? WHERE id=? AND version=? AND status=? AND NOT EXISTS (SELECT 1 FROM field_document_events WHERE id=?)')
      .bind(t[2],actual,receipt,person,ref,now,id,target.id,version,target.status,id);
  } else {
    if(!target.completed_at)return fmDenied();
    if(action==='withdraw' && target.kind==='outreach' && target.owner_id===actor.id) {
      if(existing)return json({recorded:true});
      statement=db.prepare("UPDATE field_media SET consent='withdrawn',last_event=? WHERE id=? AND consent!='withdrawn' AND NOT EXISTS (SELECT 1 FROM field_document_events WHERE id=?)").bind(id,target.id,id);
    } else {
      if(!['approved','declined'].includes(action)||target.kind!=='licence'||target.owner_id===actor.id||!await fmLicenceReviewer(env,actor,target.owner_id))return fmDenied();
      if(existing)return json({recorded:true});
      const expires=action==='approved'?body.expiresOn:null;
      if(action==='approved' && (typeof expires!=='string'||!/^\d{4}-\d\d-\d\d$/.test(expires) || !Number.isFinite(Date.parse(expires)) || new Date(expires).toISOString().slice(0,10)!==expires || expires<fmNow().slice(0,10)))return fmBad();
      statement=db.prepare('UPDATE field_media SET decision=?, expires_on=?, last_event=? WHERE id=? AND decision IS NULL AND NOT EXISTS (SELECT 1 FROM field_document_events WHERE id=?)').bind(action,expires,id,target.id,id);
    }
  }
  // The immutable event is inserted only by the request that won the mutation.
  await db.batch([statement,db.prepare('INSERT INTO field_document_events(id,'+claimCol+',actor_id,action,fingerprint,recorded_at) SELECT ?,?,?,?,?,? FROM '+table+' WHERE id=? AND last_event=? ON CONFLICT(id) DO NOTHING')
    .bind(id,target.id,actor.id,action,fp,now,target.id,id)]);
  const record=await db.prepare('SELECT * FROM field_document_events WHERE id=?').bind(id).first();
  return record && record[claimCol]===target.id && record.actor_id===actor.id && record.fingerprint===fp?json({recorded:true}):fmConflict();
}
async function fmList(env,actor,shiftId) {
  const db=env.DB,documents=[],expenses=[];
  const a=shiftId?await fieldShiftAccess(env,actor,shiftId):null;
  if(shiftId&&!a)return fmDenied();
  const rows=shiftId?
    await db.prepare('SELECT * FROM field_media WHERE shift_id=? AND completed_at IS NOT NULL ORDER BY created_at DESC').bind(shiftId).all():
    await db.prepare("SELECT * FROM field_media WHERE completed_at IS NOT NULL AND ((kind='licence' AND (owner_id=? OR ?=1)) OR (kind='receipt' AND owner_id=?)) ORDER BY created_at DESC").bind(actor.id,fmManager(actor)?1:0,actor.id).all();
  for(const row of rows.results) {
    if(!await fmAccess(env,actor,row,'read',a))continue;
    const info=fmMeta(row);
    if(row.kind==='walkaround' && (row.owner_id===actor.id || actor.role==='admin') && typeof faConfig==='function' && faConfig(env)) {
      const archive=await faJob(env,row.id);info.archive=archive?faInfo(archive):{state:'available'};
    }
    if(row.kind==='licence' && row.owner_id!==actor.id) {
      const owner=await db.prepare("SELECT COALESCE(NULLIF(profile_name,''),name) AS label FROM account_members WHERE id=?").bind(row.owner_id).first();
      info.ownerName=owner?.label;
    }
    info.review= row.kind==='licence' && row.owner_id!==actor.id && !row.decision && await fmLicenceReviewer(env,actor,row.owner_id);
    documents.push(info);
  }
  {
    const rows=a?await db.prepare('SELECT * FROM field_expenses WHERE shift_id=? ORDER BY created_at DESC').bind(shiftId).all():
      await db.prepare('SELECT * FROM field_expenses WHERE owner_id=? ORDER BY created_at DESC').bind(actor.id).all();
    for(const c of rows.results) {
      const rights=await fmExpenseRights(env,actor,c,a);
      if(rights.owner || rights.approve || rights.pay){
        const {payee_person,profile_ref,last_event,...summary}=c;
        expenses.push({...summary,rights,canReadPayee:!!profile_ref && rights.pay && ['approved','paid'].includes(c.status)});
      }
    }
  }
  const canUpload={};
  for(const kind of shiftId?['receipt','walkaround','outreach']:['licence'])
    canUpload[kind]=await fmAccess(env,actor,{kind,owner_id:actor.id,shift_id:shiftId,consent:kind==='outreach'?'team':null},'write',a);
  return json({documents,expenses,canUpload,storageAvailable:!!env.BUCKET});
}
export async function fieldMediaRequest(req,env,member) {
  const url=new URL(req.url);
  if(req.method!=='GET' && req.method!=='HEAD' && crossOrigin(req))return json({error:'origin_mismatch'},403);
  if(!env.DB)return json({error:'field_store_unavailable'},503);
  const actor=member||await currentAccount(req,env);
  if(!actor||actor.status!=='active')return json({error:'active_membership_required'},actor?403:401);
  const parts=url.pathname.slice('/api/field/media'.length).split('/').filter(Boolean);
  if(!parts.length && req.method==='GET')return fmList(env,actor,url.searchParams.get('shiftId'));
  if(parts.length===1 && parts[0]==='expenses' && req.method==='POST')return fmClaimRequest(env,actor,(await accountBody(req))||{});
  if(parts.length===1 && parts[0]==='profile' && ['GET','PUT'].includes(req.method)){
    const mapping=await rbMember(req,env);if(!mapping?.personId || !positionAllows(actor,'repayment',req.method==='GET'?'read':'write',{ownerId:actor.id,assignedIds:[actor.id],tankScoped:false}))return req.method==='GET'?json({mode:'unavailable'}):fmDenied();
    const endpoint=new URL('/api/reimbursement-profile',req.url);endpoint.searchParams.set('person',mapping.personId);
    let payload;
    if(req.method==='PUT'){const body=await accountBody(req);if(!body)return fmBad();payload=JSON.stringify(body);}
    return reimbursementProfileRequest(new Request(endpoint,{method:req.method,headers:req.headers,body:payload}),env);
  }
  if(parts.length===3 && parts[0]==='expenses' && parts[2]==='payee' && req.method==='GET') {
    const c=await fmExpense(env.DB,parts[1]),viewer=await rbMember(req,env);
    if(!c?.profile_ref || !viewer?.personId || !['approved','paid'].includes(c.status))return fmDenied();
    const rights=await fmExpenseRights(env,actor,c);
    if(!rights.pay || !viewer.finance)return fmDenied();
    if(c.payee_person!==viewer.personId){const needsCheck=await authCheckGate(req,env);if(needsCheck)return needsCheck;}
    const endpoint=new URL('/api/reimbursement-profile',req.url);
    endpoint.searchParams.set('person',c.payee_person);endpoint.searchParams.set('viewer',viewer.personId);endpoint.searchParams.set('ref',c.profile_ref);
    return reimbursementProfileRequest(new Request(endpoint,{headers:req.headers}),env);
  }
  if(parts.length===2 && parts[0]==='expenses' && fieldMediaId.test(parts[1]) && req.method==='POST'){
    const claim=await fmExpense(env.DB,parts[1]);
    return claim?fmApplyDecision(env,actor,claim,(await accountBody(req))||{},true,req):fmDenied();
  }
  if(!parts.length && req.method==='POST'){
    if(!env.BUCKET)return json({error:'original_storage_unavailable'},503);
    return fmStart(env,actor,(await accountBody(req))||{});
  }
  if(!fieldMediaId.test(parts[0]||''))return fmDenied();
  const row=await fmGet(env.DB,parts[0]);if(!row)return fmDenied();
  if(parts.length===2 && parts[1]==='archive' && req.method==='POST')return fieldArchiveAction(env,actor,row);
  if(parts.length===2 && parts[1]==='decision' && req.method==='POST')return fmApplyDecision(env,actor,row,(await accountBody(req))||{},false,req);
  if(parts.length===2 && parts[1]==='original' && ['GET','HEAD'].includes(req.method)) {
    if(!await fmAccess(env,actor,row))return fmDenied();
    if(row.kind==='licence'&&row.owner_id!==actor.id){const needsCheck=await authCheckGate(req,env);if(needsCheck)return needsCheck;}
    if(!env.BUCKET)return json({error:'original_storage_unavailable'},503);
    return fmOriginal(req,env,row);
  }
  if(row.owner_id!==actor.id || !await fmAccess(env,actor,row,'write'))return fmDenied();
  if(!env.BUCKET)return json({error:'original_storage_unavailable'},503);
  if(parts.length===3 && parts[1]==='parts' && /^\d{1,2}$/.test(parts[2]) && req.method==='PUT')return fmPart(req,env,row,Number(parts[2]));
  if(parts.length===2 && parts[1]==='complete' && req.method==='POST')return fmFinish(env,row);
  return json({error:'not_found'},404);
}

// Protect the pre-existing reimbursement endpoint as well as field claim links.
// The static identity mapping grants access to a private namespace, while the
// current position determines whether the member may still use it.
async function fieldReimbursementRequest(req,env,member) {
  const linked=await rbMember(req,env),url=new URL(req.url),person=url.searchParams.get('person'),ref=url.searchParams.get('ref');
  if(!linked || (!ref && req.method==='GET' && person!==linked.personId))
    return reimbursementProfileRequest(req,env); // existing unlinked GET returns a redacted practice mode
  if(person===linked.personId) {
    if(!positionAllows(member,'repayment',req.method==='GET'?'read':'write',{tankScoped:false,ownerId:member.id,assignedIds:[member.id]}))return fmDenied();
    return reimbursementProfileRequest(req,env);
  }
  if(req.method!=='GET'||!ref||!linked.finance||!fmManager(member))return fmDenied();
  const needsCheck=await authCheckGate(req,env);
  if(needsCheck)return needsCheck;
  if(!member.tank && positionAllows(member,'markPaid','write',{assignedIds:[]}))return reimbursementProfileRequest(req,env);
  const claims=await env.DB.prepare("SELECT * FROM field_expenses WHERE payee_person=? AND profile_ref=? AND status IN ('approved','paid')").bind(person,ref).all();
  for(const c of claims.results)if((await fmExpenseRights(env,member,c)).pay)return reimbursementProfileRequest(req,env);
  return fmDenied();
}
