import {readFileSync as read,readdirSync} from 'node:fs';
import vm from 'node:vm';import {DatabaseSync} from 'node:sqlite';import assert from 'node:assert/strict';import {webcrypto,randomUUID,randomBytes} from 'node:crypto';
import {seedMember,sessionCookie} from '../session-fixture.mjs';
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys = ON;');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(read('drizzle/'+f,'utf8'));
const ctx=vm.createContext({crypto:webcrypto,File,ArrayBuffer,Request,Response,URL,TextDecoder,TextEncoder,Date,btoa,atob});
for(const p of ['auth','api','positions','members','member-invites'])vm.runInContext(read('worker/'+p+'.mjs','utf8').replace(/^export /gm,''),ctx);
const env={FIELD_AUTH_SECRET:'unit-test-only-'+'k'.repeat(30),DB:{prepare(sql){const q=db.prepare(sql);return {bind(...args){return{first:()=>q.get(...args)||null,run:()=>q.run(...args),all:()=>({results:q.all(...args)})}}}},batch(stmts){db.exec('BEGIN');try{const res=stmts.map(s=>s.all());db.exec('COMMIT');return res;}catch(e){db.exec('ROLLBACK');console.error(e);throw e}}}};
// People are real rows with real sessions; a key with no row has no session and so no identity.
const ids={},cookies={};
async function person(key,role='driver',email=key+'@example.invalid'){ids[key]=randomUUID();seedMember(db,{id:ids[key],subject:'subject-'+key,name:key,email,role});cookies[key]=await sessionCookie(db,ids[key]);return ids[key]}
const owner='owner', admin='owner';await person('owner','admin');await person('driver');await person('mismatch');await person('wrong-person');
const call=async(key='',path='/api/invites',body,method=(body?'POST':'GET'),headers={})=>{
 let req=new Request('https://example.invalid'+path,{method,headers:{...(cookies[key]?{cookie:cookies[key]}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 let r=await (path.startsWith('/api/account/')?ctx.accountRequest:ctx.memberInviteRequest)(req,env);return {code:r.status,...await r.json()}};
// Holds the verified invite challenge for `contact`, as POST /api/auth/verify leaves it (auth-invites.mjs covers the code itself).
async function prove(key,token,contact){
 const inv=db.prepare('SELECT id FROM crew_invites WHERE token_hash=?').get(await ctx.inviteTokenHash(token)),id=randomUUID(),secret=randomBytes(32).toString('base64url'),now=Date.now();
 db.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,invite_id,browser_mac,code_mac,created_at,expires_at,verified_at) VALUES(?,'invite','email',?,?,?,'x',?,?,?)")
  .run(id,await ctx.authMac(env,'contact','email:'+contact),inv.id,await ctx.authMac(env,'browser',secret),now,now+600000,now);
 cookies[key]='__Host-mt_challenge='+id+'.'+secret;
}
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
err(await create('sample@example.invalid'),409,'pending_invite_exists');err(await redeem('mismatch',a.token),401,'unauthenticated');
const decoy=ck(await create('decoy@example.invalid'),201);await prove('mismatch',decoy.token,'decoy@example.invalid');err(await redeem('mismatch',a.token),403,'wrong_account');
err(await redeem('',a.token),401,'unauthenticated');err(await call('','/api/invites/preview',{token:a.token}),401,'unauthenticated');
// An existing member whose address matches cannot take a second membership.
await person('sample','driver','sample@example.invalid');await prove('sample',a.token,'sample@example.invalid');err(await redeem('sample',a.token),409,'already_active');err(await call('sample','/api/invites/preview',{token:a.token}),409,'already_active');
err(await create('sample@example.invalid'),409,'already_active');
const n=ck(await create('sample2@example.invalid',{role:'bochur'}),201);await prove('new',n.token,'sample2@example.invalid');
const redeemed=async(key,token,name)=>{const r=await ctx.memberInviteRequest(new Request('https://example.invalid/api/invites/redeem',{method:'POST',headers:{cookie:cookies[key],'Content-Type':'application/json'},body:JSON.stringify({token,name})}),env);const set=r.headers.getSetCookie().find(c=>c.startsWith('__Host-mt_session='));if(set)cookies[key]=set.split(';')[0];return{code:r.status,...await r.json()}};
const nb=ck(await redeemed('new',n.token,'Recipient'),200);assert.equal(nb.account.name,'Recipient');assert.equal(nb.account.role,'bochur');assert.equal(nb.account.positionId,'bochur');
ck(await redeem('new',n.token,'Altered'),200);assert.equal((await call('new','/api/account/session')).account.name,'Recipient');
err(await create('sample2@example.invalid'),409,'already_active');const a2=ck(await create('revoked@example.invalid'),201);ck(await call(admin,'/api/invites/'+a2.invite.id+'/revoke',{}),200);await prove('revoked',a2.token,'revoked@example.invalid');err(await redeem('revoked',a2.token),410,'invite_revoked');
const a3=ck(await create('expired@example.invalid'),201);db.prepare("UPDATE crew_invites SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(a3.invite.id);await prove('expired',a3.token,'expired@example.invalid');err(await redeem('expired',a3.token),410,'invite_expired');ck(await create('expired@example.invalid'),201);
db.prepare("INSERT INTO account_positions(id,name,name_key,base_role,builtin) VALUES ('custom-driver','Coordinator','coordinator','driver',0)").run();
const p=ck(await create('custom@example.invalid',{positionId:'custom-driver',role:'driver'}),201);assert.equal(p.invite.positionId,'custom-driver');
await prove('custom',p.token,'custom@example.invalid');cookies.custom2=cookies.custom;const both=await Promise.all([redeemed('custom',p.token,'Custom Person'),redeemed('custom2',p.token,'Custom Person')]);
assert.equal(both.filter(z=>z.code===200).length,1);const z=both.find(x=>x.code===200);assert.equal(z.account.positionName,'Coordinator');assert.equal(z.account.name,'Custom Person');
const joinedKey=both[0].code===200?'custom':'custom2';err(both.find(x=>x.code!==200),409,'invite_used');
ck(await call(admin,'/api/account/members',{id:z.account.id,status:'revoked',version:z.account.version},'PATCH'),200);err(await redeem(joinedKey,p.token),401,'unauthenticated');
err(await create('custom@example.invalid'),409,'access_revoked');
const doubles=await Promise.all([create('race@example.invalid'),create('race@example.invalid')]);assert.deepEqual(doubles.map(x=>x.code).sort(),[201,409]);const list=ck(await get(owner),200);assert.ok(list.invites.every(i=>!('token' in i)&&!('accepted_by' in i)));
assert.deepEqual([...new Set(list.invites.map(i=>i.status))].sort(),['accepted','expired','pending','revoked']);
console.log('Passed',checks,'status/error checks plus privacy, hash-only tokens, active-member protection, CAS duplicate creation, revoke, expiry listing and custom position.');
const previews=ck(await create('preview@example.invalid',{role:'driver',name:'Eli Preview'}),201);
const preview=(who,token)=>call(who,'/api/invites/preview',{token});
err(await preview('',previews.token),401,'unauthenticated');
err(await preview('wrong-person',previews.token),401,'unauthenticated');await prove('wrong-person',decoy.token,'decoy@example.invalid');
const wrong=await preview('wrong-person',previews.token);
err(wrong,403,'wrong_account');assert.ok(!JSON.stringify(wrong).includes('Eli Preview'));
assert.equal(db.prepare("select status from crew_invites where id=?").get(previews.invite.id).status,'pending');
assert.equal(db.prepare("select count(*) AS c from account_members where lower(email)=?").get('preview@example.invalid').c,0);
await prove('preview',previews.token,'preview@example.invalid');const firstPreview=ck(await preview('preview',previews.token),200);
assert.deepEqual(firstPreview.invite,{name:'Eli Preview',email:'preview@example.invalid',phone:null,role:'driver',positionId:'driver',positionName:'Driver'});
assert.equal(db.prepare("select status from crew_invites where id=?").get(previews.invite.id).status,'pending');
assert.equal(db.prepare("select count(*) AS c from account_members where lower(email)=?").get('preview@example.invalid').c,0);
ck(await redeemed('preview',previews.token,'Eli Renamed'),200);assert.equal(ck(await preview('preview',previews.token),200).account.name,'Eli Renamed');
const v=ck(await create('veto@example.invalid'),201);ck(await call(owner,'/api/invites/'+v.invite.id+'/revoke',{}),200);await prove('veto',v.token,'veto@example.invalid');err(await preview('veto',v.token),410,'invite_revoked');
const e=ck(await create('timedout@example.invalid'),201);db.prepare("update crew_invites set expires_at='2000-01-01' where id=?").run(e.invite.id);await prove('timedout',e.token,'timedout@example.invalid');err(await preview('timedout',e.token),410,'invite_expired');
console.log('Preview passed. No identity without a session or proved challenge, no leak on mismatch, suggested name, consumed, revoked and expired.');
