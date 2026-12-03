import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {memberCookie} from '../session-fixture.mjs';
const root=process.env.MT_APP_ROOT||process.cwd();
const {default:worker}=await import(pathToFileURL(resolve(root,'dist/server/index.js')));
const read=f=>readFile(resolve(root,f),'utf8');
const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
for(const {tag} of JSON.parse(await read('drizzle/meta/_journal.json')).entries)sqlite.exec(await read('drizzle/'+tag+'.sql'));
function stmt(sql,values=[]){
  const exec=()=>{const before=sqlite.prepare('SELECT total_changes() AS n').get().n;const results=sqlite.prepare(sql).all(...values);
    return {results,meta:{changes:sqlite.prepare('SELECT total_changes() AS n').get().n-before}};};
  return {bind:(...v)=>stmt(sql,v),first:async()=>sqlite.prepare(sql).get(...values)||null,all:async()=>exec(),run:async()=>exec(),exec};
}
const DB={prepare:stmt,async batch(xs){sqlite.exec('BEGIN');try{const r=xs.map(s=>s.exec());sqlite.exec('COMMIT');return r;}catch(err){sqlite.exec('ROLLBACK');throw err;}}};
const objects=new Map();
const BUCKET={async put(k,v,options={}){if(options.onlyIf?.etagDoesNotMatch==='*'&&objects.has(k))return null;
  const value=Buffer.from(v);const obj={size:value.length,etag:createHash('sha256').update(value).digest('hex'),customMetadata:options.customMetadata,
    arrayBuffer:async()=>new Uint8Array(value).buffer,json:async()=>JSON.parse(value.toString())};objects.set(k,obj);return obj;},
  async get(k){return objects.get(k)||null;},async head(k){return objects.get(k)||null;},async delete(k){objects.delete(k);}};
const env={DB,BUCKET,REIMBURSEMENT_MEMBERS:JSON.stringify({driver:{personId:'private-driver'},organiser:{personId:'private-finance',finance:true}})};
const host='https://test.invalid',base='/api/field/media',uid=()=>crypto.randomUUID(),hash=b=>createHash('sha256').update(b).digest('hex');
async function http(role,method,path,body,headers={}){
  return worker.fetch(new Request(host+path,{method,headers:{origin:host,cookie:await memberCookie(sqlite,role),
    ...(body && !Buffer.isBuffer(body)?{'Content-Type':'application/json'}:{}),...headers},body:body==null?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)}),env);
}
async function json(role,method,path,body,status=200){const r=await http(role,method,path,body);const v=await r.json();assert.equal(r.status,status,method+' '+path+' '+JSON.stringify(v));return v;}
for(const role of ['admin','organiser','driver','bochur','outsider']){
  const effective=role==='outsider'?'driver':role;
  sqlite.prepare("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)").run(role,role,role,role+'@example.invalid',effective);
}
sqlite.prepare("INSERT INTO field_tanks(id,name,seats,capacity,organiser_id) VALUES('tank','Caulfield',5,8,'organiser')").run();
sqlite.prepare("INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to,version) VALUES('shift','tank','driver','accepted','2026-12-03','09:00','14:00','Park','CBD','Park',1)").run();
sqlite.prepare("INSERT INTO field_crew(shift_id,member_id,travel,status) VALUES('shift','bochur','ride','accepted')").run();
const chunk=1024*1024;
async function upload(role,kind,bytes,extra={}){
  if(kind==='walkaround'){bytes.writeUInt32BE(24,0);bytes.write('ftypisom',4);}else{bytes[0]=255;bytes[1]=216;bytes[2]=255;}
  const id=uid(),input={id,kind,bytes:bytes.length,sha256:hash(bytes),mime:kind==='walkaround'?'video/mp4':'image/jpeg',shiftId:kind==='licence'?null:'shift',...extra};
  let {received}=await json(role,'POST',base,input);assert.deepEqual(received,[]);
  for(let part=0,start=0;start<bytes.length;part++,start+=chunk){
    const slice=bytes.subarray(start,start+chunk),opts={'X-Chunk-SHA256':hash(slice)};
    assert.equal((await http(role,'PUT',base+'/'+id+'/parts/'+part,slice,opts)).status,200);
    if(!part){
      assert.deepEqual((await json(role,'POST',base,input)).received,[0]);
      assert.equal((await http(role,'PUT',base+'/'+id+'/parts/0',slice,opts)).status,200);
      const different=Buffer.from(slice);different[different.length-1]^=0x57;
      assert.equal((await http(role,'PUT',base+'/'+id+'/parts/0',different,{'X-Chunk-SHA256':hash(different)})).status,409);
    }
  }
  const r=await json(role,'POST',base+'/'+id+'/complete',{}),repeat=await json(role,'POST',base+'/'+id+'/complete',{});
  assert.equal(r.media.sha256,hash(bytes));assert.equal(r.media.uploadedAt,repeat.media.uploadedAt);
  assert.deepEqual(Buffer.from(await (await http(role,'GET',base+'/'+id+'/original')).arrayBuffer()),bytes);
  assert.equal((await http('outsider','GET',base+'/'+id+'/original')).status,404);
  return id;
}
const bad=Buffer.from('Not an image'),badId=uid();await json('driver','POST',base,{id:badId,kind:'licence',mime:'image/jpeg',bytes:bad.length,sha256:hash(bad)});
assert.equal((await http('driver','PUT',base+'/'+badId+'/parts/0',bad,{'X-Chunk-SHA256':hash(bad)})).status,415);
const original=Buffer.alloc(5*chunk+733,0x22),walk=await upload('driver','walkaround',original);
const range=await http('driver','GET',base+'/'+walk+'/original',null,{Range:'bytes=1048573-1048578'});assert.equal(range.status,206);
assert.deepEqual(Buffer.from(await range.arrayBuffer()),original.subarray(1048573,1048579));
assert.equal((await http('driver','HEAD',base+'/'+walk+'/original',null,{Range:'bytes=-3'})).headers.get('Content-Length'),'3');
assert.equal((await http('driver','GET',base+'/'+walk+'/original',null,{Range:'bytes=999999999999-'})).status,416);
const photo=await upload('bochur','outreach',Buffer.alloc(47,5),{consent:'team',consentNote:'Synthetic participant verbally agreed to the team photo.'});
await json('bochur','POST',base+'/'+photo+'/decision',{id:uid(),action:'withdraw'});
assert.equal((await http('admin','GET',base+'/'+photo+'/original')).status,404);
const licence=await upload('driver','licence',Buffer.alloc(402,7));
await json('organiser','POST',base+'/'+licence+'/decision',{id:uid(),action:'approved',expiresOn:'2090-01-01'},404);
const approval={id:uid(),action:'approved',expiresOn:'2090-01-01'};
await json('admin','POST',base+'/'+licence+'/decision',approval);await json('admin','POST',base+'/'+licence+'/decision',approval);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM field_document_events WHERE media_id=?').get(licence).n,1);
await (await import('./field-hire-fixture.mjs')).verifyAgencyEligibility(json,licence);
await json('driver','PUT',base+'/profile',{method:'other',instructions:'Synthetic payment instructions',expectedRef:''});
const claim=uid();await json('driver','POST',base+'/expenses',{id:claim,shiftId:'shift',purpose:'Fuel',requestedCents:3500});
const claimPath=base+'/expenses/'+claim;
await json('organiser','POST',claimPath,{id:uid(),action:'preapprove',version:1});
const receipt=await upload('driver','receipt',Buffer.alloc(107,8),{expenseId:claim});
await json('driver','POST',claimPath,{id:uid(),action:'submit',version:2,receiptId:receipt,actualCents:3475});
await json('driver','POST',claimPath,{id:uid(),action:'approve',version:3},404);
await json('organiser','POST',claimPath,{id:uid(),action:'approve',version:3});
assert.equal((await json('organiser','GET',claimPath+'/payee')).details.instructions,'Synthetic payment instructions');
assert.equal((await http('bochur','GET',claimPath+'/payee')).status,404);
const paid={id:uid(),action:'paid',version:4};await json('organiser','POST',claimPath,paid);await json('organiser','POST',claimPath,paid);
assert.equal((await json('driver','GET',base+'?shiftId=shift')).expenses[0].status,'paid');
const newClaims=[uid(),uid()];for(const id of newClaims)await json('driver','POST',base+'/expenses',{id,shiftId:'shift',purpose:'Second fuel',requestedCents:111});
const conflictId=uid();
const concurrent=await Promise.all([http('admin','POST',base+'/expenses/'+newClaims[0],{action:'preapprove',id:conflictId,version:1}),
  http('organiser','POST',base+'/expenses/'+newClaims[0],{action:'decline',id:uid(),version:1})]);
assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
const collision=sqlite.prepare('SELECT id,actor_id AS actor FROM field_document_events WHERE expense_id=?').get(newClaims[0]);
await json(collision.actor,'POST',base+'/expenses/'+newClaims[1],{id:collision.id,action:'preapprove',version:1},409);
assert.equal(sqlite.prepare('SELECT status FROM field_expenses WHERE id=?').get(newClaims[1]).status,'requested');
const ref=sqlite.prepare('SELECT profile_ref FROM field_expenses WHERE id=?').get(claim).profile_ref;
const oldPayee='/api/reimbursement-profile?person=private-driver&viewer=private-finance&ref='+ref;
await json('organiser','GET',oldPayee);
// Another person's bank details and licence file need a code entered in the last 15 minutes; a person's own records do not.
sqlite.prepare('UPDATE account_sessions SET checked_at=?').run(Date.now()-15*60*1000);
for(const [role,method,path] of [['organiser','GET',oldPayee],['organiser','GET',claimPath+'/payee'],['admin','GET',base+'/'+licence+'/original'],['admin','HEAD',base+'/'+licence+'/original']]){
  const r=await http(role,method,path);assert.equal(r.status,403,path);if(method==='GET')assert.deepEqual(await r.json(),{error:'check_required'});}
assert.equal((await http('bochur','GET',claimPath+'/payee')).status,404);assert.equal((await http('outsider','GET',base+'/'+licence+'/original')).status,404);
for(const path of [base+'/'+licence+'/original',base+'/'+receipt+'/original',base+'/'+walk+'/original',base+'/profile',base])assert.equal((await http('driver','GET',path)).status,200,path);
await json('driver','GET','/api/reimbursement-profile?person=private-driver');assert.equal((await http('admin','GET',base+'/'+walk+'/original')).status,200);
sqlite.prepare('UPDATE account_sessions SET checked_at=?').run(Date.now());
await json('organiser','GET',claimPath+'/payee');assert.equal((await http('admin','GET',base+'/'+licence+'/original')).status,200);
sqlite.prepare("UPDATE account_members SET role='bochur',position_id='bochur',version=version+1 WHERE id='organiser'").run();
assert.equal((await http('organiser','GET',oldPayee)).status,404);assert.equal((await http('organiser','GET',claimPath+'/payee')).status,404);
sqlite.prepare("UPDATE account_members SET role='organiser',position_id='organiser',version=version+1 WHERE id='organiser'").run();
sqlite.prepare("UPDATE field_shifts SET driver_id='outsider',version=version+1 WHERE id='shift'").run();
assert.equal((await http('driver','GET',base+'/'+walk+'/original')).status,404);
assert.equal((await http('driver','GET',base+'/'+receipt+'/original')).status,200);
assert.ok((await json('driver','GET',base)).expenses.some(c=>c.id===claim));
sqlite.prepare("UPDATE field_shifts SET driver_id='driver',version=version+1 WHERE id='shift'").run();
sqlite.prepare("UPDATE account_members SET status='revoked',role=NULL,version=version+1 WHERE id='driver'").run();
assert.equal((await http('driver','GET',base+'/'+licence+'/original')).status,401);// a revoked member's session stops working at once (was 403 under platform identity)
sqlite.prepare("UPDATE account_members SET status='active',role='driver',version=version+1 WHERE id='driver'").run();
await json('driver','POST',base+'/'+walk+'/archive',{},503);
console.log('PASS private media: resume, retry, conflicting bytes, checksum, access, consent withdrawal, reviewed licence and receipt/finance states.');

Object.assign(env,{FIELD_ARCHIVE_TENANT:uid(),FIELD_ARCHIVE_CLIENT:uid(),FIELD_ARCHIVE_SECRET:'offline-fixture',FIELD_ARCHIVE_DRIVE:'sandbox-drive',FIELD_ARCHIVE_FOLDER:'sandbox-folder',
  FIELD_ARCHIVE_SESSION_KEY:'synthetic-test-encryption-key-never-used-online',FIELD_ARCHIVE_TRANSFER_HOSTS:'transfer.example.invalid'});
const saved=globalThis.fetch,session='https://transfer.example.invalid/session/opaque-capability',download='https://transfer.example.invalid/content/opaque-download';
const item={id:'remote-item',name:'field-'+walk+'.mp4',size:original.length,eTag:'synthetic-version',file:{},parentReference:{id:env.FIELD_ARCHIVE_FOLDER,driveId:env.FIELD_ARCHIVE_DRIVE}};
let done=false,receivedBytes=0,sessions=0,emulateLostFinal=true,corrupt=true,moved=false;
const target=Buffer.alloc(original.length);
globalThis.fetch=async(raw,init={})=>{
  const url=new URL(raw),method=init.method||'GET',headers=new Headers(init.headers);
  if(url.hostname==='login.microsoftonline.com')return Response.json({access_token:'synthetic-access'});
  if(url.hostname==='graph.microsoft.com'){
    assert.equal(headers.get('Authorization'),'Bearer synthetic-access');
    if(url.pathname.endsWith(':/createUploadSession')){sessions++;return Response.json({uploadUrl:session});}
    if(url.pathname.endsWith('/remote-item/content'))return new Response(null,{status:302,headers:{Location:download}});
    return done?Response.json(url.pathname.endsWith('/remote-item') && moved?{...item,eTag:'replacement'}:item):new Response(null,{status:404});
  }
  assert.equal(headers.get('Authorization'),null);
  if(url.href===download)return new Response(corrupt?Buffer.alloc(target.length,7):target);
  assert.equal(url.href,session,'unexpected network destination');
  if(method==='GET')return Response.json({nextExpectedRanges:[receivedBytes+'-']});
  const data=Buffer.from(init.body),start=receivedBytes;
  assert.equal(headers.get('Content-Range'),'bytes '+start+'-'+(start+data.length-1)+'/'+original.length);
  data.copy(target,start);receivedBytes+=data.length;done=receivedBytes===original.length;
  if(done&&emulateLostFinal){emulateLostFinal=false;throw new Error('mocked lost final reply');}
  return Response.json(done?item:{nextExpectedRanges:[receivedBytes+'-']},{status:done?201:202});
};
try{
  const route=base+'/'+walk+'/archive';
  await json('outsider','POST',route,{},404);
  assert.equal((await json('driver','POST',route,{})).archive.state,'uploading');
  const savedSession=sqlite.prepare('SELECT session FROM field_archive_jobs WHERE media_id=?').get(walk).session;
  assert.ok(savedSession && !savedSession.includes('transfer.example.invalid'));
  assert.equal((await json('driver','POST',route,{})).archive.error,'archive_temporarily_unavailable');
  sqlite.prepare('UPDATE field_archive_jobs SET next_attempt=0 WHERE media_id=?').run(walk);
  const mismatch=await json('driver','POST',route,{});assert.equal(mismatch.archive.error,'archive_checksum_mismatch');
  corrupt=false;moved=true;sqlite.prepare('UPDATE field_archive_jobs SET next_attempt=0 WHERE media_id=?').run(walk);
  assert.equal((await json('driver','POST',route,{})).archive.error,'archive_changed_during_verification');
  moved=false;sqlite.prepare('UPDATE field_archive_jobs SET next_attempt=0 WHERE media_id=?').run(walk);
  const verified=await json('driver','POST',route,{});assert.equal(verified.archive.state,'verified');
  assert.equal(hash(target),hash(original));assert.equal(sessions,1);
}finally{globalThis.fetch=saved;sqlite.close();}
console.log('PASS OneDrive adapter: synthetic resumable ranges, encrypted session, lost final reply, exact parent, unchanged ETag and verified SHA-256.');
