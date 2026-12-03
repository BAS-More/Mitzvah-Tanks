import {readFileSync as read,readdirSync} from 'node:fs';
import vm from 'node:vm';import {DatabaseSync} from 'node:sqlite';import assert from 'node:assert/strict';import {webcrypto,randomUUID} from 'node:crypto';
import {seedMember,sessionCookie} from '../session-fixture.mjs';
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys = ON;');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(read('drizzle/'+f,'utf8'));
const ctx=vm.createContext({crypto:webcrypto,File,ArrayBuffer,Request,Response,URL,TextDecoder,TextEncoder,Date,btoa,atob});
for(const p of ['auth','api','positions','members','member-invites'])vm.runInContext(read('worker/'+p+'.mjs','utf8').replace(/^export /gm,''),ctx);
const env={DB:{prepare(sql){const q=db.prepare(sql);return {bind(...args){return{first:()=>q.get(...args)||null,run:()=>q.run(...args),all:()=>({results:q.all(...args)})}}}},batch(stmts){db.exec('BEGIN');try{const res=stmts.map(s=>s.all());db.exec('COMMIT');return res;}catch(e){db.exec('ROLLBACK');console.error(e);throw e}}}};
// People are real rows with real sessions; a key with no row has no session and so no identity.
const ids={},cookies={};
async function person(key,role='driver',email=key+'@example.invalid'){ids[key]=randomUUID();seedMember(db,{id:ids[key],subject:'subject-'+key,name:key,email,role});cookies[key]=await sessionCookie(db,ids[key]);return ids[key]}
const owner='owner', admin='owner';await person('owner','admin');await person('driver');await person('mismatch');await person('wrong-person');
const call=async(key='',path='/api/invites',body,method=(body?'POST':'GET'),headers={})=>{
 let req=new Request('https://example.invalid'+path,{method,headers:{...(cookies[key]?{cookie:cookies[key]}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 let r=await (path.startsWith('/api/account/')?ctx.accountRequest:ctx.memberInviteRequest)(req,env);return {code:r.status,...await r.json()}};
const get=(key)=>call(key);
const create=(email,params={role:'driver'})=>call(owner,'/api/invites',{email,...params});const redeem=(key,token,name='Recipient')=>call(key,'/api/invites/redeem',{token,name});
let checks=0;function ck(b,s){assert.equal(b.code,s,JSON.stringify(b));checks++;return b;}
function err(b,s,e){ck(b,s);assert.equal(b.error,e);checks++;}const m=await call(owner,'/api/account/session');ck(m,200);
err(await get(''),401,'unauthenticated');err(await get('driver'),403,'forbidden');
err(await call(owner,'/api/invites',{role:'driver',email:'crew@example.invalid'},'POST',{Origin:'https://wrong.invalid'}),403,'origin_mismatch');
err(await create('no-at'),400,'invalid_email');
err(await create('wrong@example.invalid',{role:'No such role'}),400,'invalid_position');
const a=ck(await create(' SAMPLE@EXAMPLE.INVALID ',{role:'bochur',name:'Suggested'}),201);
assert.equal(a.invite.name,'Suggested');assert.equal(a.invite.email,'sample@example.invalid');assert.match(a.token,/^[\w-]{43}$/);
const row=db.prepare('SELECT * FROM crew_invites where id=?').get(a.invite.id);assert.match(row.token_hash,/^[0-9a-f]{64}$/);assert.ok(!JSON.stringify(row).includes(a.token));
err(await create('sample@example.invalid'),409,'pending_invite_exists');err(await redeem('mismatch',a.token),403,'wrong_account');
// Redeeming by a person with no session answers 401 until the invite-redemption task rebuilds it.
err(await redeem('',a.token),401,'unauthenticated');err(await call('','/api/invites/preview',{token:a.token}),401,'unauthenticated');
// An existing member whose address matches cannot take a second membership.
await person('sample','driver','sample@example.invalid');err(await redeem('sample',a.token),409,'already_active');err(await call('sample','/api/invites/preview',{token:a.token}),409,'already_active');
err(await create('sample@example.invalid'),409,'already_active');const a2=ck(await create('revoked@example.invalid'),201);ck(await call(admin,'/api/invites/'+a2.invite.id+'/revoke',{}),200);
const a3=ck(await create('expired@example.invalid'),201);db.prepare("UPDATE crew_invites SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(a3.invite.id);ck(await create('expired@example.invalid'),201);
db.prepare("INSERT INTO account_positions(id,name,name_key,base_role,builtin) VALUES ('custom-driver','Coordinator','coordinator','driver',0)").run();
const p=ck(await create('custom@example.invalid',{positionId:'custom-driver',role:'driver'}),201);assert.equal(p.invite.positionId,'custom-driver');
const doubles=await Promise.all([create('race@example.invalid'),create('race@example.invalid')]);assert.deepEqual(doubles.map(x=>x.code).sort(),[201,409]);const list=ck(await get(owner),200);assert.ok(list.invites.every(i=>!('token' in i)&&!('accepted_by' in i)));
assert.deepEqual([...new Set(list.invites.map(i=>i.status))].sort(),['expired','pending','revoked']);
console.log('Passed',checks,'status/error checks plus privacy, hash-only tokens, active-member protection, CAS duplicate creation, revoke, expiry listing and custom position.');
const previews=ck(await create('preview@example.invalid',{role:'driver',name:'Eli Preview'}),201);
const preview=(who,token)=>call(who,'/api/invites/preview',{token});
err(await preview('',previews.token),401,'unauthenticated');
const wrong=await preview('wrong-person',previews.token);
err(wrong,403,'wrong_account');assert.ok(!JSON.stringify(wrong).includes('Eli Preview'));
assert.equal(db.prepare("select status from crew_invites where id=?").get(previews.invite.id).status,'pending');
assert.equal(db.prepare("select count(*) AS c from account_members where lower(email)=?").get('preview@example.invalid').c,0);
console.log('Preview passed. No identity without a session, no leak on mismatch, nothing created.');
