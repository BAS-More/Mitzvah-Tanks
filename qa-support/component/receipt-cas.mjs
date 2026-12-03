import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {seedMember,memberCookie} from '../session-fixture.mjs';
const root=process.env.MT_APP_ROOT || process.cwd();
const sources=await Promise.all(['worker/auth.mjs','worker/members.mjs','worker/reimbursement-profile.mjs','worker/api.mjs'].map(filename=>readFile(resolve(root,filename),'utf8')));
const {handleApi}=await import('data:text/javascript;base64,'+Buffer.from(sources.join('\n')).toString('base64'));
// Identity is a real session in a real database; only the demo workspace behind it is scripted below.
const accounts=new DatabaseSync(':memory:');accounts.exec('PRAGMA foreign_keys=ON');
for(const name of (await import('node:fs')).readdirSync(resolve(root,'drizzle')).filter(n=>n.endsWith('.sql')).sort())accounts.exec(await readFile(resolve(root,'drizzle',name),'utf8'));
for(const id of ['d','a','b'])seedMember(accounts,{id,subject:id,name:id,email:id+'@example.invalid',role:id==='a'?'admin':'driver'});
const realStatement=sql=>{const q=accounts.prepare(sql);return {bind(...args){return {async first(){return q.get(...args)||null},async all(){return {results:q.all(...args)}},async run(){return q.run(...args)}}}}};
const sessionHeaders=async(actor,extra={})=>({cookie:await memberCookie(accounts,actor),...extra});
let state={people:[{id:'d1'}],shifts:[],tanks:[],expenses:[]}, version=1, dbFault='', failPutAt=0, writes=0;
const objects=new Map(),members={d:{personId:'d1'},a:{personId:'a1',finance:true},b:{personId:'b1'}};
const env={REIMBURSEMENT_MEMBERS:JSON.stringify(members),DB:{prepare(sql){if(/account_/.test(sql))return realStatement(sql);let args;return {bind(...values){args=values;return this},async first(){
  if(sql.startsWith('SELECT'))return {version,payload:JSON.stringify(state)};
  if(dbFault==='before')throw Error('D1 unavailable');
  if(dbFault==='conflict')return null;
  if(args[1]!==version)return null;
  state=JSON.parse(args[0]);version++;
  if(dbFault==='after')throw Error('Lost D1 response');
  return {version};
}}}},BUCKET:{
  async put(key,body,options){if(++writes===failPutAt)throw Error('R2 unavailable');objects.set(key,{body,size:body.byteLength,customMetadata:options.customMetadata});},
  async get(k){return objects.get(k);},async head(k){return objects.get(k);},async delete(k){objects.delete(k);}
}};
const jpeg=new Uint8Array([0xff,0xd8,0xff,0xe0,0,0,0,0xff,0xd9]);
const receipt={merchant:'Fictional shop',amount:12,date:'2026-12-02',reference:'sample'};
const claim={id:'test-claim',who:'d1',amount:12,status:'Receipt submitted',receipt};
async function upload({images=[jpeg,jpeg],actor='d',v=version,existing=false,attempt=crypto.randomUUID(),c=claim}={}){
  const data=new FormData();
  for(const image of images)data.append('photo',new File([image],'receipt.jpg',{type:'image/jpeg'}));
  data.set('claim',JSON.stringify(c));data.set('attempt',attempt);data.set('version',String(v));data.set('existing',existing?'yes':'no');
  return handleApi(new Request('https://private.example/api/expense-receipt',{method:'POST',headers:await sessionHeaders(actor),body:data}),env);
}
async function get(id,actor='d',method='GET'){return handleApi(new Request('https://private.example/api/expense-receipt?claim=test-claim&id='+id,{method,headers:await sessionHeaders(actor)}),env);}
const token=crypto.randomUUID();
assert.equal((await upload({images:[jpeg,new Uint8Array([1,2,3,4])]})).status,415);
assert.equal(objects.size,0);
failPutAt=2;
assert.equal((await upload()).status,503);
assert.equal(objects.size,0);assert.equal(state.expenses.length,0);failPutAt=0;
dbFault='conflict';assert.equal((await upload()).status,409);assert.equal(objects.size,0);
dbFault='before';assert.equal((await upload()).status,409);assert.equal(objects.size,0);
dbFault='after';assert.equal((await upload({attempt:token})).status,200);dbFault='';
let saved=state.expenses[0];
assert.equal(saved.receipt.photos.length,2);assert.equal(objects.size,2);
assert.equal((await upload({attempt:token,v:1})).status,200);assert.equal(objects.size,2);assert.equal(state.expenses.length,1);
for(const p of saved.receipt.photos){
 const res=await get(p.id,'a');assert.equal(res.status,200);assert.deepEqual(new Uint8Array(await res.arrayBuffer()),jpeg);
 assert.equal((await get(p.id,'d','HEAD')).status,200);assert.equal((await get(p.id,'b')).status,404);
}
assert.equal((await upload({existing:true,images:[jpeg],c:{...saved,amount:42,receipt:{...saved.receipt,amount:42}}})).status,409);assert.equal(objects.size,2);
const id0=saved.receipt.photo.id;
assert.equal((await upload({existing:true,images:[jpeg],c:saved})).status,200);saved=state.expenses[0];
assert.equal(saved.receipt.photo.id,id0);assert.equal(saved.receipt.photos.length,3);assert.equal(objects.size,3);
assert.equal((await upload({existing:true,images:Array(6).fill(jpeg),c:saved})).status,400);
assert.equal((await upload({actor:'b',existing:true,images:[jpeg],c:saved})).status,403);
// No session, or only a platform identity header, is not an identity.
for(const headers of [{},{'oai-authenticated-user-id':'a'},{'oai-authenticated-user-id':'d','oai-authenticated-user-email':'d@example.invalid'},{cookie:'__Host-mt_session='+'A'.repeat(43),'oai-authenticated-user-id':'a'}]){
  assert.equal((await handleApi(new Request('https://private.example/api/expense-receipt?claim=test-claim&id='+saved.receipt.photos[0].id,{headers}),env)).status,401);
  assert.equal((await handleApi(new Request('https://private.example/api/expense-receipt',{method:'POST',headers}),env)).status,401);
}
// The owner and the finance reviewer are told apart by the session's member, not by anything the request claims.
assert.equal((await handleApi(new Request('https://private.example/api/expense-receipt?claim=test-claim&id='+saved.receipt.photos[0].id,{headers:await sessionHeaders('b',{'oai-authenticated-user-id':'a'})}),env)).status,404);
saved.status='Approved';assert.equal((await upload({existing:true,images:[jpeg],c:{...saved,status:'Receipt submitted'}})).status,409);
console.log('PASS multi-image creation, append without changing amounts, body signatures, eight-image cap, owner and finance retrieval, denied unrelated identity, retries after lost responses, CAS conflict, R2 rollback, D1 failure recovery, approved claims closed.');
