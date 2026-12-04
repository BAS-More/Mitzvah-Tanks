import {openChallenge} from '../challenge-cookie.mjs';
import {readFileSync as read,readdirSync} from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';

const migrations=readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
const applyFile=(db,f)=>db.exec(read('drizzle/'+f,'utf8'));
const ctx=vm.createContext({crypto:webcrypto,TextEncoder,TextDecoder,Date,btoa,atob,Uint8Array,ArrayBuffer,Error});
vm.runInContext(read('worker/auth.mjs','utf8').replace(/^export /gm,''),ctx);
const {authSecretReady,authMac,authSeal,authOpen}=ctx;
const authContact=(v)=>{const r=ctx.authContact(v);return r&&{kind:r.kind,value:r.value}}; // plain object: vm results have another realm's prototype
const env={FIELD_AUTH_SECRET:'unit-test-only-'+'k'.repeat(30)};
let checks=0;const ok=(fn)=>{fn();checks++};

// Contacts: phones
for(const v of ['0412 345 678','+61 412 345 678','61412345678','0412-345-678','(04) 1234 5678','+61412345678'])ok(()=>assert.deepEqual(authContact(v),{kind:'phone',value:'61412345678'},v));
ok(()=>assert.deepEqual(authContact('+1 (415) 555-0132'),{kind:'phone',value:'14155550132'}));
ok(()=>assert.deepEqual(authContact('+44 7911 123456'),{kind:'phone',value:'447911123456'}));
ok(()=>assert.deepEqual(authContact('+12345678'),{kind:'phone',value:'12345678'}));
ok(()=>assert.deepEqual(authContact('+61 0412 345 678'),{kind:'phone',value:'61412345678'}));
ok(()=>assert.deepEqual(authContact('+123456789012345'),{kind:'phone',value:'123456789012345'}));
// Contacts: bare digits without "+" only in the Australian 04.. and 61.. forms; every other country needs "+"
ok(()=>assert.deepEqual(authContact('+14155550132'),{kind:'phone',value:'14155550132'}));
for(const v of ['4155550132','14155550132','415 555 0132','447911123456','6141234567','612345678901234','61 0412 345 6789','0061412345678','+0412345678'])ok(()=>assert.equal(authContact(v),null,v));
ok(()=>assert.deepEqual(authContact('610412345678'),{kind:'phone',value:'61412345678'}));
// Contacts: emails
ok(()=>assert.deepEqual(authContact(' Name@Example.com '),{kind:'email',value:'name@example.com'}));
ok(()=>assert.deepEqual(authContact('NAME@example.com'),authContact('name@EXAMPLE.COM')));
// Contacts: refused
for(const v of ['','12345','0312','a@b','a b@c.com','x'.repeat(250)+'@c.com',null,undefined,{},[],42,true,'+',' ','0412 345 67','+61 412 345 678 9999 99999','abc','0312345678','00 61 412 345 678','a@b@c.com','<x>@c.com','a@c..com','a@.com','a@c.com.','a\u0000@c.com','x'.repeat(65)+'@c.com','+1234567','+1234567890123456'])ok(()=>assert.equal(authContact(v),null,JSON.stringify(v)));
ok(()=>assert.equal(authContact('x'.repeat(64)+'@c.com')?.kind,'email'));
// Secret readiness
ok(()=>assert.equal(authSecretReady({FIELD_AUTH_SECRET:'short'}),false));
ok(()=>assert.equal(authSecretReady({FIELD_AUTH_SECRET:'x'.repeat(31)}),false));
ok(()=>assert.equal(authSecretReady({FIELD_AUTH_SECRET:'x'.repeat(32)}),true));
ok(()=>assert.equal(authSecretReady({}),false));
ok(()=>assert.equal(authSecretReady(null),false));
ok(()=>assert.equal(authSecretReady({FIELD_AUTH_SECRET:12345678901234567890123456789012}),false));
// MAC
const m1=await authMac(env,'code','1');
assert.match(m1,/^[0-9a-f]{64}$/);checks++;
assert.notEqual(m1,await authMac(env,'session','1'));checks++;
assert.equal(m1,await authMac(env,'code','1'));checks++;
assert.notEqual(m1,await authMac(env,'code','2'));checks++;
assert.notEqual(m1,await authMac({FIELD_AUTH_SECRET:'another-secret-another-secret-another-secret'},'code','1'));checks++;
// purpose/value boundary cannot be shifted: ('a','b:c') differs from ('a:b','c')
assert.notEqual(await authMac(env,'ab','c'),await authMac(env,'a','bc'));checks++;
await assert.rejects(()=>authMac({FIELD_AUTH_SECRET:'short'},'code','1'));checks++;
await assert.rejects(()=>authMac(env,'bad purpose','1'));checks++;
await assert.rejects(()=>authMac(env,'code',123));checks++;
// Known answer: HMAC-SHA-256(secret, 'code\n1') computed independently
const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(env.FIELD_AUTH_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
const kat=Buffer.from(await webcrypto.subtle.sign('HMAC',key,new TextEncoder().encode('code\n1'))).toString('hex');
assert.equal(m1,kat);checks++;
// Seal / open
const s1=await authSeal(env,'123456'),s2=await authSeal(env,'123456');
assert.equal(await authOpen(env,s1),'123456');checks++;
assert.equal(await authOpen(env,s2),'123456');checks++;
assert.notEqual(s1,s2,'fresh random IV per call');checks++;
assert.ok(!s1.includes('123456'));checks++;
const ivOf=s=>s.split('.')[1];
const ivs=new Set();for(let i=0;i<50;i++)ivs.add(ivOf(await authSeal(env,'x')));
assert.equal(ivs.size,50);checks++;
assert.equal(await authOpen(env,await authSeal(env,'61412345678')),'61412345678');checks++;
assert.equal(await authOpen(env,await authSeal(env,'')),'');checks++;
// tamper: flip one character in each section, truncate, swap IV, wrong key, garbage
const parts=s1.split('.');
const flip=(t)=>t.slice(0,-2)+(t.at(-2)==='A'?'B':'A')+t.at(-1);
for(const bad of [parts[0]+'.'+parts[1]+'.'+flip(parts[2]),parts[0]+'.'+flip(parts[1])+'.'+parts[2],parts[0]+'.'+parts[1]+'.'+parts[2].slice(0,-4),parts[0]+'.'+ivOf(s2)+'.'+parts[2],'v2.'+parts[1]+'.'+parts[2],'',s1+'x','garbage','a.b.c',null,123])
  await assert.rejects(()=>authOpen(env,bad),`tampered: ${String(bad).slice(0,30)}`),checks++;
await assert.rejects(()=>authOpen({FIELD_AUTH_SECRET:'another-secret-another-secret-another-secret'},s1));checks++;
await assert.rejects(()=>authOpen({FIELD_AUTH_SECRET:'short'},s1));checks++;
await assert.rejects(()=>authSeal({FIELD_AUTH_SECRET:'short'},'x'));checks++;
await assert.rejects(()=>authSeal(env,123456));checks++;

// Build wiring: auth is concatenated before members and collides with no existing top-level name
const buildSrc=read('scripts/build.mjs','utf8');
assert.ok(buildSrc.indexOf("'auth','members'")>0);checks++;
const top=new Map();
for(const f of readdirSync('worker').filter(x=>x.endsWith('.mjs')&&x!=='auth.mjs')){
  for(const m of read('worker/'+f,'utf8').matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm))top.set(m[1],f);
}
for(const m of read('worker/auth.mjs','utf8').matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)){
  assert.ok(m[1].startsWith('auth'),'auth.mjs top-level name must start with auth: '+m[1]);
  assert.ok(!top.has(m[1]),m[1]+' collides with '+top.get(m[1]));checks++;
}

// Schema: whole chain migrates, FKs on
const open=()=>{const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys = ON;');return db};
const db=open();for(const f of migrations)applyFile(db,f);
const cols=t=>db.prepare(`PRAGMA table_info(${t})`).all().map(c=>c.name);
for(const t of ['account_contacts','account_challenges','account_send_counts','account_sessions','account_code_jobs'])assert.ok(cols(t).length>3,t);
checks++;
const now=1_800_000_000_000;
db.prepare("INSERT INTO account_members(id,subject,name,email,status,role) VALUES ('m1','member:m1','A','', 'active','driver'),('m2','member:m2','B','','active','driver')").run();
const addContact=(m,k,v)=>db.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES (?,?,?,?,?)').run(m,k,v,now,now);
addContact('m1','phone','61412345678');
assert.throws(()=>addContact('m2','phone','61412345678'),/UNIQUE|constraint/i);checks++;
assert.throws(()=>addContact('m1','phone','61400000000'),/UNIQUE|constraint/i);checks++; // one per kind per member
addContact('m1','email','a@example.com');
assert.throws(()=>addContact('m2','email','a@example.com'),/UNIQUE|constraint/i);checks++;
addContact('m2','email','61412345678'); // same value under another kind is a different contact
assert.throws(()=>addContact('m2','fax','1'),/constraint/i);checks++;
assert.throws(()=>addContact('nobody','phone','61411111111'),/FOREIGN KEY|constraint/i);checks++;
// challenges, sessions, counters, jobs accept a sensible row and refuse junk
const ins=(sql,...a)=>db.prepare(sql).run(...a);
ins("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES ('c1','signin','email','x','m1','b','c',?,?)",now,now+600000);
assert.throws(()=>ins("UPDATE account_challenges SET attempts=6 WHERE id='c1'"),/constraint/i);checks++;
assert.throws(()=>ins("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,browser_mac,code_mac,created_at,expires_at) VALUES ('c2','bogus','email','x','b','c',1,2)"),/constraint/i);checks++;
ins("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES ('c3','signin','phone','y',NULL,'b','c',?,?)",now,now+600000); // unknown contact: no member
ins("INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES ('s1','h1','m1',?,?,?)",now,now,now+1);
assert.throws(()=>ins("INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES ('s2','h1','m1',1,1,1)"),/UNIQUE|constraint/i);checks++;
ins("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES ('c:x','hour',1,1,1,2)");
assert.throws(()=>ins("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES ('c:x','hour',1,1,1,2)"),/UNIQUE|constraint/i);checks++;
ins("INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,created_at,expires_at) VALUES ('j1','c3','p','c',?,?)",now,now+600000);
assert.throws(()=>ins("INSERT INTO account_code_jobs(id,challenge_id,created_at,expires_at) VALUES ('j2','c3',1,2)"),/UNIQUE|constraint/i);checks++;
assert.throws(()=>ins("UPDATE account_code_jobs SET status='claimed' WHERE id='j1'"),/constraint/i);checks++; // claimed jobs must be erased
ins("UPDATE account_code_jobs SET status='claimed',sealed_phone=NULL,sealed_code=NULL,claimed_at=? WHERE id='j1'",now);
checks++;

// A challenge's code job goes with it (cleanup deletes challenges), and a challenge records whether a delivery was reserved
assert.ok(cols('account_challenges').includes('deliver'));checks++;
assert.equal(db.prepare("SELECT dflt_value d FROM pragma_table_info('account_challenges') WHERE name='deliver'").get().d,'0');checks++;
assert.throws(()=>ins("UPDATE account_challenges SET deliver=2 WHERE id='c1'"),/constraint/i);checks++;
assert.equal(db.prepare("SELECT count(*) n FROM account_code_jobs WHERE challenge_id='c3'").get().n,1);
ins("DELETE FROM account_challenges WHERE id='c3'");
assert.equal(db.prepare("SELECT count(*) n FROM account_code_jobs WHERE challenge_id='c3'").get().n,0);checks++;
assert.match(read('db/schema.ts','utf8'),/challengeId: text\("challenge_id"\)\.notNull\(\)\.references\(\(\) => accountChallenges\.id, \{ ?onDelete: "cascade" ?\}\)/);checks++;
assert.match(read('db/schema.ts','utf8'),/deliver: integer\("deliver"\)\.notNull\(\)\.default\(0\)/);checks++;

// crew_invites: rebuild keeps rows, columns, indexes and triggers
const oldDb=open();for(const f of migrations.filter(f=>f<'0012'))applyFile(oldDb,f);
const invitesSql="INSERT INTO crew_invites(id,token_hash,email,name,role,position_id,status,created_by,created_at,expires_at,accepted_by,acceptance_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)";
const seed=[
 ['i1','h1','one@example.com','One','driver','driver','pending','admin','2026-12-01T00:00:00.000Z','2026-12-08T00:00:00.000Z',null,null],
 ['i2','h2','two@example.com','','bochur','bochur','accepted','admin','2026-11-01T00:00:00.000Z','2026-11-08T00:00:00.000Z','m9','acc-1'],
 ['i3','h3','three@example.com','Three','organiser','organiser','revoked','admin','2026-11-02T00:00:00.000Z','2026-11-09T00:00:00.000Z',null,null],
 ['i4','h4','one@example.com','One again','driver','driver','expired','admin','2026-10-01T00:00:00.000Z','2026-10-08T00:00:00.000Z',null,null],
];
for(const r of seed)oldDb.prepare(invitesSql).run(...r);
const colsBefore=oldDb.prepare('PRAGMA table_info(crew_invites)').all().map(c=>c.name);
const objects=d=>d.prepare("SELECT type,name,tbl_name FROM sqlite_master WHERE type IN ('index','trigger') AND name NOT LIKE 'sqlite_autoindex%' ORDER BY type,name").all().map(o=>JSON.stringify(o));
const before=objects(oldDb);
const rowsBefore=oldDb.prepare('SELECT '+colsBefore.join(',')+' FROM crew_invites ORDER BY id').all();
applyFile(oldDb,'0012_account_auth.sql');
const rowsAfter=oldDb.prepare('SELECT '+colsBefore.join(',')+' FROM crew_invites ORDER BY id').all();
assert.deepEqual(rowsAfter,rowsBefore);checks++;
assert.equal(rowsAfter.length,4);checks++;
const colsAfter=oldDb.prepare('PRAGMA table_info(crew_invites)').all();
assert.deepEqual(colsAfter.map(c=>c.name).filter(n=>n!=='phone'),colsBefore);checks++;
assert.equal(colsAfter.find(c=>c.name==='email').notnull,0);checks++;
assert.equal(colsAfter.find(c=>c.name==='phone').notnull,0);checks++;
assert.equal(colsAfter.find(c=>c.name==='name').dflt_value,"''");checks++;
assert.equal(colsAfter.find(c=>c.name==='status').dflt_value,"'pending'");checks++;
assert.equal(oldDb.prepare("SELECT phone FROM crew_invites WHERE phone IS NOT NULL").all().length,0);checks++;
const afterObjs=objects(oldDb);
for(const o of before.filter(o=>JSON.parse(o).tbl_name==='crew_invites'))assert.ok(afterObjs.includes(o),'kept '+o);
assert.ok(afterObjs.includes(JSON.stringify({type:'index',name:'crew_invites_pending_phone_idx',tbl_name:'crew_invites'})));checks++;
for(const o of before.filter(o=>JSON.parse(o).type==='trigger'))assert.ok(afterObjs.includes(o),'trigger kept '+o);
assert.equal(oldDb.prepare("SELECT count(*) c FROM sqlite_master WHERE name='crew_invites_new'").get().c,0);checks++;
assert.equal(oldDb.prepare('PRAGMA foreign_key_check').all().length,0);checks++;
assert.equal(oldDb.prepare('PRAGMA integrity_check').get().integrity_check,'ok');checks++;
// existing email-only code path still works, with the same index behaviour
const legacy=(id,email,status='pending')=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,email,name,role,position_id,created_by,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM crew_invites WHERE email=? AND status='pending') RETURNING id").all(id,'t'+id,email,'','driver','driver','admin','2026-12-02','2026-12-09',email);
assert.equal(legacy('n1','new@example.com').length,1);checks++;
assert.equal(legacy('n2','new@example.com').length,0);checks++;
assert.throws(()=>oldDb.prepare(invitesSql).run('n3','tn3','new@example.com','','driver','driver','pending','admin','a','b',null,null),/UNIQUE/i);checks++; // one pending per email
assert.throws(()=>oldDb.prepare(invitesSql).run('n4','h1','x@example.com','','driver','driver','pending','admin','a','b',null,null),/UNIQUE/i);checks++; // token unique
oldDb.prepare(invitesSql).run('n5','tn5','new@example.com','','driver','driver','accepted','admin','a','b','m1','z');checks++; // non-pending duplicates allowed
// phone-only invites
const phoneInvite=(id,phone,status='pending',email=null)=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,email,phone,name,role,position_id,status,created_by,created_at,expires_at) VALUES (?,?,?,?,'','driver','driver',?,'admin','a','b')").run(id,'t'+id,email,phone,status);
phoneInvite('p1','61411111111');phoneInvite('p2','61422222222');checks++; // two pending, NULL email, different phones
assert.throws(()=>phoneInvite('p3','61411111111'),/UNIQUE/i);checks++;
phoneInvite('p4','61411111111','revoked');checks++;
phoneInvite('p5','61433333333','pending','both@example.com');
assert.throws(()=>phoneInvite('p6','61444444444','pending','both@example.com'),/UNIQUE/i);checks++;
assert.throws(()=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,role,position_id,created_by,created_at,expires_at) VALUES ('x1','tx1','driver','driver','a','b','c')").run(),/constraint/i);checks++; // neither contact
assert.throws(()=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,email,phone,role,position_id,created_by,created_at,expires_at) VALUES ('x2','tx2',NULL,NULL,'driver','driver','a','b','c')").run(),/constraint/i);checks++;
assert.throws(()=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,email,phone,role,position_id,created_by,created_at,expires_at) VALUES ('x3','tx3','','','driver','driver','a','b','c')").run(),/constraint/i);checks++;
assert.throws(()=>oldDb.prepare("INSERT INTO crew_invites(id,token_hash,email,role,position_id,created_by,created_at,expires_at,status) VALUES ('x4','tx4','q@example.com','driver','driver','a','b','c','bogus')").run(),/constraint/i);checks++;


// ===== Code challenges and sessions, through the built Worker (run `npm run build` first) =====
const W=await import('../../dist/server/index.js');
const DAY=864e5,HOUR=36e5,T0=1_799_971_200_000; // a UTC midnight, so hour and day buckets start here
let clock=T0;const realNow=Date.now,realFetch=globalThis.fetch,realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout;
const als=new AsyncLocalStorage(); // lets concurrent requests carry their own time
Date.now=()=>als.getStore()??clock; // the Worker reads Date.now(); no production clock hook exists
const seen=[];const realConsole={};for(const m of ['log','info','warn','error','debug']){realConsole[m]=console[m];console[m]=(...a)=>seen.push(a.map(String).join(' '))}
const sent=[];
const fakeResend=async(url,init)=>{sent.push({url:String(url),init,body:JSON.parse(init.body)});return new Response('{"id":"fake"}',{status:200})};
globalThis.fetch=fakeResend; // the only delivery sink: a fake Resend
const codeOf=m=>/(?<![0-9])([0-9]{6})(?![0-9])/.exec(m.body.text)[1];
const wrongOf=c=>String((Number(c)+1)%1000000).padStart(6,'0');
const sha=async text=>Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('hex');
function wHost(extra={}){
  const host={yield:false};
  const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');for(const f of migrations)applyFile(sql,f);
  const log=[];
  const stmt=(q,v=[])=>{
    const run=()=>{log.push(q);const b=sql.prepare('SELECT total_changes() n').get().n;const results=sql.prepare(q).all(...v);return{results,success:true,meta:{changes:sql.prepare('SELECT total_changes() n').get().n-b}}};
    const tick=()=>host.yield?new Promise(r=>setImmediate(r)):undefined;
    return{bind:(...a)=>stmt(q,a),first:async()=>{await tick();log.push(q);return sql.prepare(q).get(...v)??null},all:async()=>{await tick();return run()},run:async()=>{await tick();return run()},execute:run};
  };
  const DB={prepare:q=>stmt(q),async batch(items){if(host.yield)await new Promise(r=>setImmediate(r));sql.exec('BEGIN');try{const r=items.map(i=>i.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
  // Phone entry needs WhatsApp on: switch, code token, and a fresh paired heartbeat that reports codes.
  sql.exec("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes) VALUES(1,'paired','GOWS',99999999999,1)");
  const env={DB,FIELD_AUTH_ENABLE_WHATSAPP:'true',FIELD_AUTH_RELAY_TOKEN:['relay','code','token'].join('-')+'-'.padEnd(40,'q'),FIELD_AUTH_SECRET:['test','secret'].join('-')+'-'.padEnd(40,'s'),FIELD_EMAIL_API_KEY:['re','fake'].join('_')+'-'.padEnd(24,'k'),FIELD_EMAIL_FROM:'Mitzvah Tank <signin@example.invalid>',...extra};
  const member=(id,status='active',role='driver')=>sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run(id,'member:'+id,id,'',status,status==='active'?role:null);
  const contact=(id,kind,value,verified=true)=>sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run(id,kind,value,verified?T0:null,T0);
  member('m1');contact('m1','email','alice@example.com');contact('m1','phone','61412345678');
  member('m2');contact('m2','email','bob@example.com');
  member('m3');contact('m3','email','carol@example.com',false);
  member('m4','revoked');contact('m4','email','rev@example.com');
  member('m5');contact('m5','email','dan@example.com');
  host.sql=sql;host.env=env;host.log=log;host.n=(q,...a)=>sql.prepare(q).get(...a).n;
  return host;
}
const wPending=()=>{const pending=[];return{pending,waitUntil:p=>pending.push(p),settle:async()=>{await Promise.all(pending.splice(0))}}};
const cookieString=jar=>[...jar].map(([k,v])=>k+'='+v).join('; ');
class WBrowser{
  constructor(h){this.h=h;this.jar=new Map();this.ctx=wPending()}
  async post(path,body,headers={},method='POST'){
    const cookie=cookieString(this.jar),mark=this.h.log.length;
    const req=new Request('https://mitzvah.test/api/auth/'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},body:body===undefined||method==='GET'?undefined:JSON.stringify(body)});
    const res=await (this.at===undefined?W.default.fetch(req,this.h.env,this.ctx):als.run(this.at,()=>W.default.fetch(req,this.h.env,this.ctx)));
    const work=this.h.log.slice(mark); // database work done by the time the reply exists (before waitUntil work settles)
    const text=await res.text(),setCookies=res.headers.getSetCookie();
    for(const c of setCookies){const [pair,...attrs]=c.split('; ');const i=pair.indexOf('=');const name=pair.slice(0,i),val=pair.slice(i+1);if(attrs.includes('Max-Age=0')||val==='')this.jar.delete(name);else this.jar.set(name,val)}
    await this.ctx.settle();
    let json=null;try{json=JSON.parse(text)}catch{}
    return{status:res.status,json,text,names:[...res.headers.keys()].sort(),setCookies,work,res};
  }
  start(contact,more={}){return this.post('start',{contact,...more})}
  verify(code){return this.post('verify',{code})}
  request(){return new Request('https://mitzvah.test/x',{headers:{Cookie:cookieString(this.jar)}})}
}
const shape=r=>JSON.stringify([r.status,r.text,r.names,r.setCookies.map(c=>c.replace(/=[^;]+/,'=*')),r.work]);
const tokenOf=setCookie=>/^__Host-mt_session=([A-Za-z0-9_-]{43});/.exec(setCookie)[1];
async function t(name,fn){try{await fn();checks++}catch(e){e.message='['+name+'] '+e.message;throw e}}
const signIn=async(h,contactText='alice@example.com')=>{const b=new WBrowser(h);await b.start(contactText);const code=codeOf(sent.at(-1));const v=await b.verify(code);assert.equal(v.status,200);return{b,code,v}};
const SESSION_RE=/^__Host-mt_session=[A-Za-z0-9_-]{43}; Max-Age=7776000; Path=\/; Secure; HttpOnly; SameSite=Lax$/;
const CHALLENGE_RE=/^__Host-mt_challenge=v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{128}; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/;
const challengeId=(h,text)=>openChallenge(/__Host-mt_challenge=([^;]*)/.exec(text)?.[1],h.env.FIELD_AUTH_SECRET).split('.')[0];
const realCookie=(h,r)=>{const id=challengeId(h,r.setCookies[0]||'');return id?h.n('SELECT count(*) n FROM account_challenges WHERE id=?',id):0};
const sessionRequest=jar=>new Request('https://x.test/',{headers:{Cookie:cookieString(jar)}});

await t('correct code signs in; cookies are Secure/HttpOnly/Lax; the email goes through Resend',async()=>{
  clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);
  const s=await b.start(' Alice@Example.com ');
  assert.equal(s.status,202);assert.deepEqual(s.json,{sent:true});assert.equal(s.setCookies.length,1);assert.match(s.setCookies[0],CHALLENGE_RE);
  assert.match(s.res.headers.get('cache-control'),/no-store/);
  assert.equal(sent.length,1);const m=sent[0];
  assert.equal(m.url,'https://api.resend.com/emails');assert.equal(m.init.method,'POST');assert.equal(m.init.headers.Authorization,'Bearer '+h.env.FIELD_EMAIL_API_KEY);
  assert.deepEqual(m.body.to,['alice@example.com']);assert.equal(m.body.from,h.env.FIELD_EMAIL_FROM);assert.ok(m.init.signal instanceof AbortSignal);
  const v=await b.verify(codeOf(m));
  assert.equal(v.status,200);assert.deepEqual(v.json,{signedIn:true});
  assert.equal(v.setCookies.length,2);assert.ok(v.setCookies.some(c=>SESSION_RE.test(c)));assert.ok(v.setCookies.some(c=>/^__Host-mt_challenge=; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Lax$/.test(c)));
  const session=await W.authSession(b.request(),h.env);
  assert.equal(session.memberId,'m1');assert.equal(session.checkedAt,null);assert.ok(session.sessionId);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);
  assert.equal(await W.authSession(new Request('https://x.test/'),h.env),null);
  assert.equal(await W.authSession(new Request('https://x.test/',{headers:{Cookie:'__Host-mt_session='+'A'.repeat(43)}}),h.env),null);
});
await t('"123 456" and other whitespace in the code sign in',async()=>{
  for(const fmt of [c=>c.slice(0,3)+' '+c.slice(3),c=>' '+c+' ',c=>c.slice(0,2)+'\t'+c.slice(2,4)+' '+c.slice(4)]){
    clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');
    const v=await b.verify(fmt(codeOf(sent[0])));assert.equal(v.status,200,v.text);
  }
});
await t('wrong code five times blocks the sixth even if correct; four wrong then correct still works',async()=>{
  clock=T0;sent.length=0;let h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');const code=codeOf(sent[0]);
  for(let i=0;i<5;i++){const r=await b.verify(wrongOf(code));assert.equal(r.status,401);assert.deepEqual(r.json,{error:'wrong_or_expired_code'})}
  const sixth=await b.verify(code);assert.equal(sixth.status,401);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);assert.equal(h.n('SELECT attempts n FROM account_challenges'),5);
  sent.length=0;h=wHost();b=new WBrowser(h);await b.start('alice@example.com');const c2=codeOf(sent[0]);
  for(let i=0;i<4;i++)assert.equal((await b.verify(wrongOf(c2))).status,401);
  assert.equal((await b.verify(c2)).status,200);
  const c=new WBrowser(h);await c.start('bob@example.com');
  for(const bad of ['','12345','1234567','abcdef','12 34','٠١٢٣٤٥'])assert.equal((await c.verify(bad)).status,401,bad);
  for(const bad of [null,undefined,123456,[],{}])assert.equal((await c.post('verify',{code:bad})).status,400);
  assert.equal((await c.post('verify',undefined)).status,400);
});
await t('code expires at 600 s (599.999 s works, 600 s does not)',async()=>{
  for(const [dt,want] of [[599_999,200],[600_000,401],[3_600_000,401]]){
    clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');clock=T0+dt;
    assert.equal((await b.verify(codeOf(sent[0]))).status,want,String(dt));
  }
});
await t('a used code cannot be reused (replaying the challenge cookie as well)',async()=>{
  clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');const code=codeOf(sent.at(-1));
  const saved=new Map(b.jar);assert.equal((await b.verify(code)).status,200);
  b.jar=new Map(saved);assert.equal((await b.verify(code)).status,401);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE used_at IS NOT NULL'),1);
});
await t('a code from another browser or contact is refused, and a forged cookie cannot burn attempts',async()=>{
  clock=T0;sent.length=0;const h=wHost(),a=new WBrowser(h),b=new WBrowser(h);
  await a.start('alice@example.com');const codeA=codeOf(sent.at(-1));await b.start('bob@example.com');const codeB=codeOf(sent.at(-1));
  assert.equal((await b.verify(codeA)).status,401);assert.equal((await new WBrowser(h).verify(codeA)).status,401); // another challenge's code; no cookie at all
  const idA=challengeId(h,cookieString(a.jar));
  const forged=new WBrowser(h);forged.jar.set('__Host-mt_challenge',idA+'.'+'A'.repeat(43));
  for(let i=0;i<8;i++)assert.equal((await forged.verify(wrongOf(codeA))).status,401);
  assert.equal(h.n('SELECT attempts n FROM account_challenges WHERE id=?',idA),0);
  assert.equal((await forged.verify(codeA)).status,401);
  assert.equal((await a.verify(codeA)).status,200);assert.equal((await b.verify(codeB)).status,200);
  for(const odd of ['x','a.b','../..',idA,idA+'.short','.'.repeat(80)]){const o=new WBrowser(h);o.jar.set('__Host-mt_challenge',odd);assert.equal((await o.verify('123456')).status,401)}
});
await t('two tabs submitting the same correct code create exactly one session',async()=>{
  for(let round=0;round<5;round++){
    clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');const code=codeOf(sent[0]);
    const rs=await Promise.all([b.verify(code),b.verify(code),b.verify(code)]);
    assert.deepEqual(rs.map(r=>r.status).sort(),[200,401,401]);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);
    assert.equal(rs.filter(r=>r.setCookies.some(c=>SESSION_RE.test(c))).length,1);
  }
});
await t('known and unknown contacts get equal status, body, header names, cookies and database work',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  const probes={known:'alice@example.com',unknown:'nobody@example.com',unverified:'carol@example.com',revoked:'rev@example.com'};
  const shapes={};
  for(const [k,c] of Object.entries(probes))shapes[k]=shape(await new WBrowser(h).start(c));
  for(const k of Object.keys(probes))assert.equal(shapes[k],shapes.known,k);
  assert.equal(sent.length,1);assert.deepEqual(sent[0].body.to,['alice@example.com']); // only the active member got mail
  const ph={known:'0412 345 678',unknown:'0400 000 000',plus:'+61 400 111 222'};const ps={};
  for(const [k,c] of Object.entries(ph))ps[k]=shape(await new WBrowser(h).start(c));
  for(const k of Object.keys(ph))assert.equal(ps[k],ps.known,k);assert.equal(sent.length,1); // phone delivery arrives in Task 7: nothing is sent for phone yet
  // a wrong code looks the same for a real challenge and an unknown one
  const k=new WBrowser(h),u=new WBrowser(h);await k.start('dan@example.com');await u.start('ghost@example.com');
  assert.equal(shape(await k.verify('000000')),shape(await u.verify('000000')));
  // even a correct guess at an unknown contact's code signs nobody in
  const g=new WBrowser(h);await g.start('ghost2@example.com');
  const id=challengeId(h,cookieString(g.jar));
  h.sql.prepare('UPDATE account_challenges SET code_mac=? WHERE id=?').run(await W.authMac(h.env,'code',id+':123456'),id);
  const gv=await g.verify('123456');assert.equal(gv.status,401);assert.deepEqual(gv.json,{error:'wrong_or_expired_code'});assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  assert.deepEqual({...h.sql.prepare('SELECT used_at,verified_at,attempts FROM account_challenges WHERE id=?').get(id)},{used_at:null,verified_at:null,attempts:1},'an unknown challenge is never claimed');
});
await t('second send inside 60 s (rolling) delivers nothing: 59.999 s blocked, 60 s allowed, known and unknown alike',async()=>{
  for(const [dt,delivered] of [[59_999,false],[60_000,true],[1,false]]){
    clock=T0+7_777;sent.length=0;const h=wHost();const k=new WBrowser(h),u=new WBrowser(h);
    await k.start('alice@example.com');await u.start('nobody@example.com');
    clock+=dt;const k2=await k.start('alice@example.com'),u2=await u.start('nobody@example.com');
    assert.equal(sent.length,delivered?2:1,String(dt));assert.equal(k2.status,202);assert.deepEqual(k2.json,{sent:true});
    assert.equal(shape(k2),shape(u2));assert.equal(k2.setCookies.length,1);
  }
  // rolling: 0:59.5 then 1:00.4 is 0.9 s apart, so it is blocked although a fixed minute bucket would have rolled over
  clock=T0+59_500;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');clock=T0+60_400;await b.start('alice@example.com');assert.equal(sent.length,1);
  // the refused send did not restart the window: 60 s after the FIRST send it works again
  clock=T0+59_500+60_000;await b.start('alice@example.com');assert.equal(sent.length,2);
});
await t('sixth send in an hour and eleventh in a day deliver nothing but still answer 202',async()=>{
  for(const contact of ['alice@example.com','nobody@example.com']){
    clock=T0;sent.length=0;const h=wHost(),pattern=[];
    const go=async min=>{clock=T0+min*60_000;const r=await new WBrowser(h).start(contact);assert.equal(r.status,202);assert.deepEqual(r.json,{sent:true});pattern.push(realCookie(h,r))};
    for(const m of [0,11,22,33,44,55])await go(m);                 // hour 0: five, then the sixth is refused
    for(const m of [60,71,82,93,104])await go(m);                  // hour 1: five more (ten in the day)
    await go(121);                                                 // hour 2: day limit reached
    assert.deepEqual(pattern,[1,1,1,1,1,0,1,1,1,1,1,0],contact);
    assert.equal(sent.length,contact==='alice@example.com'?10:0);
    assert.equal(h.n("SELECT max(count) n FROM account_send_counts WHERE scope LIKE 'contact:%' AND window='hour'"),5);
    assert.equal(h.n("SELECT max(count) n FROM account_send_counts WHERE scope LIKE 'contact:%' AND window='day'"),10);
    await go(24*60+1);assert.equal(pattern.at(-1),1,'the next day sends again');
  }
});
await t('three live challenges per contact; used and expired ones do not count',async()=>{
  clock=T0;sent.length=0;const h=wHost(),pattern=[];
  const go=async sec=>{clock=T0+sec*1000;const b=new WBrowser(h);const r=await b.start('alice@example.com');pattern.push(realCookie(h,r));return b};
  const first=await go(0);await go(61);await go(122);await go(183);
  assert.deepEqual(pattern,[1,1,1,0]);assert.equal(sent.length,3);
  assert.equal((await first.verify(codeOf(sent[0]))).status,200);          // a used challenge is no longer live
  await go(250);assert.deepEqual(pattern,[1,1,1,0,1]);
  await go(311);assert.equal(pattern.at(-1),0);                              // three live again (second, third, fifth)
  await go(661);assert.equal(pattern.at(-1),1);                              // the second expired at exactly 661 s
  assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE expires_at>? AND used_at IS NULL',clock),3);
});
await t('site counters count real sends only; caps never change the reply',async()=>{
  clock=T0;sent.length=0;let h=wHost();
  for(let i=0;i<25;i++)await new WBrowser(h).start('random'+i+'@example.org');
  assert.equal(sent.length,0);assert.equal(h.n("SELECT count(*) n FROM account_send_counts WHERE scope LIKE 'site:%'"),0);assert.equal(h.n('SELECT count(*) n FROM account_challenges'),25);
  await new WBrowser(h).start('alice@example.com');
  const site=Object.fromEntries(h.sql.prepare("SELECT scope||'/'||window k,count c FROM account_send_counts WHERE scope LIKE 'site:%'").all().map(r=>[r.k,r.c]));
  assert.deepEqual(site,{'site:all/hour':1,'site:all/day':1,'site:email/day':1});
  for(const [scope,win,limit] of [['site:all','hour',60],['site:all','day',300],['site:email','day',90]]){
    clock=T0;sent.length=0;h=wHost();
    h.sql.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,?,?,?,?,?)').run(scope,win,T0,limit,T0,T0+DAY*2);
    const known=shape(await new WBrowser(h).start('alice@example.com')),unknown=shape(await new WBrowser(h).start('nobody@example.com'));
    assert.equal(known,unknown,scope);assert.equal(sent.length,0,scope+' cap reached: nothing sent');
    assert.equal(h.n('SELECT count n FROM account_send_counts WHERE scope=? AND window=?',scope,win),limit,'a refused send does not count');
    assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE deliver=1'),0);
    clock=T0+DAY*2; // a new window
    await new WBrowser(h).start('alice@example.com');assert.equal(sent.length,1);
  }
});
await t('cross-origin POSTs are refused with 403 and change nothing',async()=>{
  clock=T0;sent.length=0;const h=wHost();await signIn(h);const before=h.n('SELECT count(*) n FROM account_challenges');
  for(const path of ['start','verify','sign-out','sign-out-everywhere'])for(const hdr of [{Origin:'https://evil.test'},{'Sec-Fetch-Site':'cross-site'},{Origin:'null'}]){
    const r=await new WBrowser(h).post(path,{contact:'alice@example.com',code:'123456'},hdr);assert.equal(r.status,403,path+JSON.stringify(hdr));assert.deepEqual(r.json,{error:'origin_mismatch'});
  }
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),before);assert.equal(sent.length,1);
  const same=await new WBrowser(h).post('start',{contact:'bob@example.com'},{Origin:'https://mitzvah.test','Sec-Fetch-Site':'same-origin'});assert.equal(same.status,202);
});
await t('request shape: method, content type, contact format, unknown action',async()=>{
  clock=T0;const h=wHost(),b=new WBrowser(h);
  assert.equal((await b.post('start',undefined,{},'GET')).status,405);assert.equal((await b.post('verify',undefined,{},'PUT')).status,405);
  assert.equal((await b.post('nope',{})).status,404);
  assert.equal((await b.post('start',{contact:'x'},{'Content-Type':'text/plain'})).status,415);
  for(const bad of ['','nonsense','4155550132',123,null,['a@b.co']]){const r=await b.post('start',{contact:bad});assert.equal(r.status,400);assert.deepEqual(r.json,{error:'invalid_contact'})}
  assert.equal((await b.post('start',{contact:'a@example.com',inviteToken:5})).status,400);
  const raw=await W.default.fetch(new Request('https://mitzvah.test/api/auth/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{oops'}),h.env,wPending());assert.equal(raw.status,400);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),0);
  const nocx=new Request('https://mitzvah.test/api/auth/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contact:'alice@example.com'})});
  sent.length=0;assert.equal((await W.default.fetch(nocx,h.env)).status,202);assert.equal(sent.length,1,'without ctx the delivery is awaited');
});
await t('sessions: 30 idle days and 90 total days, just inside and just outside',async()=>{
  clock=T0;const h=wHost();
  const make=async()=>{const c=await W.authCreateSession(h.env,'m1');assert.match(c,SESSION_RE);return new Request('https://x.test/',{headers:{Cookie:c.split(';')[0]}})};
  for(const [dt,alive] of [[30*DAY-1,true],[30*DAY,false],[30*DAY+1,false],[HOUR,true]]){clock=T0;const r=await make();clock=T0+dt;assert.equal((await W.authSession(r,h.env))!==null,alive,'idle '+dt)}
  for(const [dt,alive] of [[90*DAY-1,true],[90*DAY,false],[90*DAY+1,false]]){
    clock=T0;const r=await make();h.sql.prepare('UPDATE account_sessions SET last_used_at=?').run(T0+dt-1000); // used a second ago, so only the 90-day limit can end it
    clock=T0+dt;assert.equal((await W.authSession(r,h.env))!==null,alive,'total '+dt)}
  // use keeps it alive past 30 days, up to the 90-day end
  clock=T0;const r=await make();for(const d of [29,58,87]){clock=T0+d*DAY;assert.ok(await W.authSession(r,h.env),'day '+d)}
  clock=T0+89*DAY;assert.ok(await W.authSession(r,h.env));clock=T0+90*DAY;assert.equal(await W.authSession(r,h.env),null);
  // last_used_at refreshes at most hourly
  clock=T0;const q=await make();const lu=()=>h.n('SELECT last_used_at n FROM account_sessions ORDER BY rowid DESC LIMIT 1');
  clock=T0+HOUR-1;await W.authSession(q,h.env);assert.equal(lu(),T0);clock=T0+HOUR;await W.authSession(q,h.env);assert.equal(lu(),T0+HOUR);
  clock=T0+HOUR+HOUR/2;await W.authSession(q,h.env);assert.equal(lu(),T0+HOUR);
  // the cookie holds a random value; only its SHA-256 is stored
  const c=await W.authCreateSession(h.env,'m1');const tok=tokenOf(c);assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE token_hash=?',await sha(tok)),1);assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE token_hash=?',tok),0);
  await assert.rejects(()=>W.authCreateSession(h.env,'m4'),/auth_member_inactive/);await assert.rejects(()=>W.authCreateSession(h.env,'nobody'),/auth_member_inactive/);
});
await t('sign-in sets checkedAt only when the member has exactly one verified contact',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  const one=await signIn(h,'bob@example.com');assert.equal((await W.authSession(one.b.request(),h.env)).checkedAt,T0);
  const two=await signIn(h,'alice@example.com');assert.equal((await W.authSession(two.b.request(),h.env)).checkedAt,null);
});
await t('a revoked member is refused at once, and cannot finish a started sign-in',async()=>{
  clock=T0;sent.length=0;const h=wHost();const {b}=await signIn(h);assert.ok(await W.authSession(b.request(),h.env));
  h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m1'").run();assert.equal(await W.authSession(b.request(),h.env),null);
  const c=new WBrowser(h);await c.start('dan@example.com');h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m5'").run();
  assert.equal((await c.verify(codeOf(sent.at(-1)))).status,401);assert.equal(h.n("SELECT count(*) n FROM account_sessions WHERE member_id='m5'"),0);
  clock+=61_000;const before=sent.length;const again=await new WBrowser(h).start('dan@example.com');assert.equal(again.status,202);assert.equal(sent.length,before,'a revoked member is treated as unknown');
});
await t('sign-out deletes one session; sign-out-everywhere deletes all of the member\'s and no one else\'s',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  const a=await signIn(h);clock+=61_000;const a2=await signIn(h);clock+=61_000;const a3=await signIn(h);const o=await signIn(h,'bob@example.com');
  const jars=[a,a2,a3,o].map(x=>new Map(x.b.jar));assert.equal(h.n('SELECT count(*) n FROM account_sessions'),4);
  const out=await a.b.post('sign-out',{});assert.equal(out.status,200);assert.deepEqual(out.json,{signedOut:true});assert.ok(out.setCookies.some(c=>/^__Host-mt_session=; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Lax$/.test(c)));
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'),3);assert.equal(await W.authSession(sessionRequest(jars[0]),h.env),null);assert.ok(await W.authSession(sessionRequest(jars[1]),h.env));
  assert.equal((await a.b.post('sign-out',{})).status,200,'signing out twice is harmless');
  const all=await a2.b.post('sign-out-everywhere',{});assert.equal(all.status,200);assert.ok(all.setCookies.some(c=>/Max-Age=0/.test(c)));
  assert.equal(h.n("SELECT count(*) n FROM account_sessions WHERE member_id='m1'"),0);assert.equal(h.n("SELECT count(*) n FROM account_sessions WHERE member_id='m2'"),1);
  assert.equal(await W.authSession(sessionRequest(jars[2]),h.env),null);assert.ok(await W.authSession(sessionRequest(jars[3]),h.env));
  assert.equal((await new WBrowser(h).post('sign-out-everywhere',{})).status,401);
});
await t('missing or short secret gives 503 before any database work',async()=>{
  clock=T0;sent.length=0;
  for(const secret of [undefined,'','short','x'.repeat(31),12345678901234567890123456789012]){
    const h=wHost({FIELD_AUTH_SECRET:secret});const b=new WBrowser(h);
    for(const [path,body] of [['start',{contact:'alice@example.com'}],['verify',{code:'123456'}]]){const r=await b.post(path,body);assert.equal(r.status,503);assert.deepEqual(r.json,{error:'sign_in_unavailable'})}
    assert.equal(h.log.length,0);assert.equal(sent.length,0);
  }
  const h=wHost({DB:undefined});assert.equal((await new WBrowser(h).start('alice@example.com')).status,503);
  const bad=wHost();bad.env.DB={prepare(){throw new Error('D1 down')},batch(){throw new Error('D1 down')}};const r=await new WBrowser(bad).start('alice@example.com');assert.equal(r.status,503);assert.ok(!r.text.includes('D1'));
});
await t('oai-authenticated-* headers are ignored by /api/auth/*',async()=>{
  clock=T0;sent.length=0;const h=wHost();const oai={'oai-authenticated-user-id':'member:m1','oai-authenticated-user-email':'alice@example.com'};
  assert.equal((await new WBrowser(h).post('sign-out-everywhere',{},oai)).status,401);
  const b=new WBrowser(h);assert.equal((await b.post('start',{contact:'nobody@example.com'},oai)).status,202);assert.equal(sent.length,0,'the header did not make anyone known');
  assert.equal((await b.post('verify',{code:'123456'},oai)).status,401);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  // a real session plus a header naming someone else: the session decides
  // Alice signs in first, so a sign-out that deleted every session instead of Bob's would be seen.
  const alice=await signIn(h,'alice@example.com');
  const s=await signIn(h,'bob@example.com');assert.equal((await s.b.post('sign-out-everywhere',{},oai)).status,200);
  assert.equal(h.n("SELECT count(*) n FROM account_sessions WHERE member_id='m2'"),0);assert.equal(await W.authSession(s.b.request(),h.env),null,'Bob is signed out');
  assert.equal(h.n("SELECT count(*) n FROM account_sessions WHERE member_id='m1'"),1,'Alice keeps her session');assert.equal((await W.authSession(alice.b.request(),h.env))?.memberId,'m1','and it still works');
});
await t('email settings missing: every email entry says try later (503) alike, phone entry is unaffected, nothing is stored',async()=>{
  clock=T0;sent.length=0;seen.length=0;for(const extra of [{FIELD_EMAIL_API_KEY:undefined},{FIELD_EMAIL_FROM:undefined},{FIELD_EMAIL_API_KEY:'',FIELD_EMAIL_FROM:''}]){
    const h=wHost(extra);const known=await new WBrowser(h).start('alice@example.com'),unknown=await new WBrowser(h).start('nobody@example.com'),initial=await new WBrowser(wHost({...extra,FIELD_INITIAL_ADMIN_EMAIL:'owner@example.com'})).start('owner@example.com');
    assert.equal(known.status,503);assert.deepEqual(known.json,{error:'email_unavailable'});assert.equal(shape(known),shape(unknown));assert.equal(shape(known),shape(initial));
    assert.deepEqual(known.work,[],'decided before any database work');assert.equal(known.setCookies.length,0);
    assert.equal(h.n('SELECT count(*) n FROM account_challenges'),0);assert.equal(h.n('SELECT count(*) n FROM account_send_counts'),0);assert.equal(sent.length,0);
    assert.equal((await new WBrowser(h).start('0412 345 678')).status,202);
    assert.equal((await new WBrowser(h).start('alice@example.com',{inviteToken:'I'.repeat(43)})).status,503);
  }
  assert.ok(!seen.join('\n').includes('alice'),'nothing logged');
});
await t('invite challenge: verify returns {verified:true} with no session; wrong token, wrong contact and expiry look the same',async()=>{
  clock=T0;sent.length=0;const h=wHost();const token='I'.repeat(43),token2='M'.repeat(43),token3='N'.repeat(43);
  const addInvite=async(id,tok,email,phone,expires)=>h.sql.prepare("INSERT INTO crew_invites(id,token_hash,email,phone,name,role,position_id,status,created_by,created_at,expires_at) VALUES(?,?,?,?,'N','driver','driver','pending','m1',?,?)").run(id,await sha(tok),email,phone,new Date(T0).toISOString(),expires);
  await addInvite('inv1',token,'newbie@example.com','61499999999',new Date(T0+7*DAY).toISOString());
  await addInvite('inv2',token2,'second@example.com',null,new Date(T0+7*DAY).toISOString());
  await addInvite('inv3',token3,'third@example.com',null,new Date(T0+HOUR).toISOString());
  const ok1=new WBrowser(h),r=await ok1.start('newbie@example.com',{inviteToken:token});
  assert.equal(r.status,202);assert.deepEqual(r.json,{sent:true});assert.equal(sent.length,1);assert.deepEqual(sent[0].body.to,['newbie@example.com']);
  const row=h.sql.prepare('SELECT purpose,invite_id,member_id,deliver FROM account_challenges').get();assert.deepEqual({...row},{purpose:'invite',invite_id:'inv1',member_id:null,deliver:1});
  const code=codeOf(sent[0]);assert.equal((await ok1.verify(wrongOf(code))).status,401);
  const v=await ok1.verify(code);assert.equal(v.status,200);assert.deepEqual(v.json,{verified:true});assert.equal(v.setCookies.length,0);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);const done=h.sql.prepare('SELECT used_at,verified_at FROM account_challenges').get();assert.equal(done.verified_at,T0);assert.equal(done.used_at,null);
  assert.equal((await ok1.verify(code)).status,401,'a verified invite code cannot be verified twice');
  // right token + right contact, wrong contact, wrong token: one shape; only the first sends
  const mine=shape(await new WBrowser(h).start('second@example.com',{inviteToken:token2}));
  assert.equal(sent.length,2);
  assert.equal(shape(await new WBrowser(h).start('stranger@example.com',{inviteToken:token2})),mine);
  assert.equal(shape(await new WBrowser(h).start('other@example.com',{inviteToken:'K'.repeat(43)})),mine);
  assert.equal(sent.length,2);
  // a phone invite matches by phone; its code is queued for the relay, not emailed
  const ph=await new WBrowser(h).start('0499 999 999',{inviteToken:token});assert.equal(ph.status,202);assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE invite_id='inv1' AND contact_kind='phone'"),1);assert.equal(sent.length,2);
  // expired invite: same reply, nothing sent
  clock=T0+2*HOUR;assert.equal(shape(await new WBrowser(h).start('third@example.com',{inviteToken:token3})),mine);assert.equal(sent.length,2);
  // a known member's contact with an invite token never becomes a sign-in challenge
  clock=T0+DAY;await new WBrowser(h).start('alice@example.com',{inviteToken:'L'.repeat(43)});assert.equal(sent.length,2);assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE purpose='signin' AND member_id IS NOT NULL"),0);
});
await t('email delivery has a 10 s timeout and a failure never changes or leaks into the reply',async()=>{
  clock=T0;sent.length=0;seen.length=0;const delays=[];
  globalThis.setTimeout=(fn,ms,...a)=>{delays.push(ms);fn(...a);return 0};globalThis.clearTimeout=()=>{};
  globalThis.fetch=async(url,init)=>{if(init.signal.aborted)throw new DOMException('aborted','AbortError');sent.push({})};
  try{const r=await new WBrowser(wHost()).start('alice@example.com');assert.equal(r.status,202);assert.deepEqual(r.json,{sent:true});assert.ok(delays.includes(10_000));assert.equal(sent.length,0)}
  finally{globalThis.setTimeout=realSetTimeout;globalThis.clearTimeout=realClearTimeout;globalThis.fetch=fakeResend}
  globalThis.fetch=async()=>{throw new Error('network down with secret-looking-text')};
  const r2=await new WBrowser(wHost()).start('alice@example.com');assert.equal(r2.status,202);assert.ok(!r2.text.includes('secret-looking'));
  globalThis.fetch=async()=>new Response('{}',{status:500});assert.equal((await new WBrowser(wHost()).start('alice@example.com')).status,202);
  globalThis.fetch=fakeResend;assert.ok(!seen.join('\n').includes('secret-looking'),'errors are not logged');
});
await t('no code, session value, challenge secret or provider key is stored or logged in plain text',async()=>{
  clock=T0;sent.length=0;seen.length=0;const h=wHost(),b=new WBrowser(h);
  const s=await b.start('alice@example.com');const secret=openChallenge(/=([^;]*)/.exec(s.setCookies[0])[1],h.env.FIELD_AUTH_SECRET).split('.')[1];assert.match(secret,/^[A-Za-z0-9_-]{43}$/);const code=codeOf(sent.at(-1));
  const v=await b.verify(code);assert.equal(v.status,200);const session=tokenOf(v.setCookies.find(c=>SESSION_RE.test(c)));
  const dump=['account_members','account_contacts','account_challenges','account_send_counts','account_sessions','account_code_jobs','crew_invites'].map(tb=>JSON.stringify(h.sql.prepare('SELECT * FROM '+tb).all())).join('\n');
  assert.ok(!new RegExp('(?<![0-9])'+code+'(?![0-9])').test(dump),'code stored');
  for(const [what,value] of [['session',session],['challenge secret',secret],['provider key',h.env.FIELD_EMAIL_API_KEY],['auth secret',h.env.FIELD_AUTH_SECRET]])assert.ok(!dump.includes(value),what+' stored');
  assert.ok(!JSON.stringify(h.sql.prepare('SELECT * FROM account_challenges').all()).includes('alice'),'the contact is stored only as a MAC on challenges');
  const logs=seen.join('\n');for(const value of [code,session,secret,h.env.FIELD_EMAIL_API_KEY,h.env.FIELD_AUTH_SECRET])assert.ok(!logs.includes(value),'logged');
  assert.ok(!/console\./.test(read('worker/auth.mjs','utf8')),'auth.mjs never logs');
  assert.equal(h.n('SELECT count(*) n FROM account_code_jobs'),0);
});

// ===== Fix round 1 =====

await t('a code is bound to the verified contact it was sent to when it is claimed',async()=>{
  const changes={
    'contact deleted and an unverified one added':h=>{h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m2'").run();h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES('m2','email','bob@example.com',NULL,?)").run(T0)},
    'contact deleted':h=>h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m2'").run(),
    'contact no longer verified':h=>h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE member_id='m2'").run(),
    'replaced by another email that was verified before the start':h=>{h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m2'").run();h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES('m2','email','bob-new@example.com',?,?)").run(T0-1000,T0-1000)},
    're-verified after the challenge was created':h=>h.sql.prepare("UPDATE account_contacts SET verified_at=? WHERE member_id='m2'").run(T0+5001),
    'member revoked':h=>h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m2'").run()
  };
  for(const [name,change] of Object.entries(changes)){
    clock=T0+5000;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('bob@example.com');const code=codeOf(sent[0]);
    h.sql.prepare("DELETE FROM account_sessions").run();change(h);
    const v=await b.verify(code);assert.equal(v.status,401,name);assert.deepEqual(v.json,{error:'wrong_or_expired_code'});assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0,name);
  }
  clock=T0+5000;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('bob@example.com');
  assert.equal((await b.verify(codeOf(sent[0]))).status,200,'control: untouched contact still signs in');
});
await t('delivery begins only after the reply is ready',async()=>{
  clock=T0;sent.length=0;const order=[];globalThis.fetch=async(u,i)=>{order.push('fetch');return fakeResend(u,i)};
  // Sealing the cookie can be slow: a delivery timed from before it would overtake the reply.
  const encrypt=crypto.subtle.encrypt;crypto.subtle.encrypt=async(...a)=>{await new Promise(r=>realSetTimeout(r,30));return encrypt.apply(crypto.subtle,a)};
  try{
    const h=wHost(),pend=wPending();
    const res=await W.default.fetch(new Request('https://mitzvah.test/api/auth/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contact:'alice@example.com'})}),h.env,pend);
    order.push('reply');await res.text();await pend.settle();
    assert.deepEqual(order,['reply','fetch']);
  }finally{globalThis.fetch=fakeResend;delete crypto.subtle.encrypt}
});
await t('a refused start looks like an accepted one, and keeps the code only for the same contact',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  for(const contact of ['alice@example.com','nobody@example.com']){
    const first=new WBrowser(h);await first.start(contact);
    const live=cookieString(first.jar);
    const again=await first.start(contact);assert.equal(again.status,202);assert.equal(again.setCookies.length,1);assert.match(again.setCookies[0],CHALLENGE_RE);assert.notEqual(cookieString(first.jar),live,'sealed afresh');assert.equal(challengeId(h,cookieString(first.jar)),challengeId(h,live),'the live challenge is kept');
    const known=new WBrowser(h);await known.start('dan@example.com');const other=await known.start(contact);assert.equal(shape(other),shape(again),'a browser holding another contact code gets the same reply');assert.equal(realCookie(h,other),0,'and loses that code, as it would if the send were accepted');
    const fresh=new WBrowser(h),refused=await fresh.start(contact);
    assert.equal(refused.status,202);assert.deepEqual(refused.json,{sent:true});assert.equal(refused.setCookies.length,1);assert.match(refused.setCookies[0],CHALLENGE_RE);
    assert.equal(realCookie(h,refused),0,'the decoy is not a stored challenge');
    const v=await fresh.verify('123456');assert.equal(v.status,401);assert.deepEqual(v.json,{error:'wrong_or_expired_code'});
    assert.equal(shape(refused),shape(await new WBrowser(h).start(contact)));
  }
  // the live browser still signs in with its own code after being refused
  const k=new WBrowser(h);await k.start('bob@example.com');const code=codeOf(sent.at(-1));await k.start('bob@example.com');assert.equal((await k.verify(code)).status,200);
});
await t('limits hold under concurrent starts and concurrent wrong guesses (database interleaves requests)',async()=>{
  const at=(h,contact,when,headers={})=>{const b=new WBrowser(h);b.at=when;return b.post('start',{contact},headers)};
  // same instant: exactly one challenge and one mail (rolling 60 s)
  clock=T0;sent.length=0;let h=wHost();h.yield=true;
  await Promise.all(Array.from({length:8},()=>at(h,'alice@example.com',T0)));
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),1);assert.equal(sent.length,1);
  // Starts at different times run in time order: committed out of order, an earlier start would meet a
  // challenge from its own future and be refused by the 60 s test, which is not what these cases are about.
  // hour: six starts 11 minutes apart inside one hour: exactly five
  sent.length=0;h=wHost();h.yield=true;
  for(const m of [0,11,22,33,44,55])await at(h,'alice@example.com',T0+m*60_000);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),5);assert.equal(sent.length,5);assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope LIKE 'contact:%' AND window='hour'"),5);
  // live: six starts 61 s apart: exactly three live challenges
  sent.length=0;h=wHost();h.yield=true;
  for(const i of [0,1,2,3,4,5])await at(h,'alice@example.com',T0+i*61_000);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),3);assert.equal(sent.length,3);
  // The same two caps under concurrency: eight starts at one instant, one below the cap. The trigger ages each
  // new challenge by 61 s, so the 60 s test (proved above) cannot be what refuses the other seven.
  const aged=()=>{sent.length=0;const x=wHost();x.yield=true;x.sql.exec('CREATE TRIGGER aged AFTER INSERT ON account_challenges BEGIN UPDATE account_challenges SET created_at=created_at-61000 WHERE id=NEW.id; END');return x};
  const mac=x=>W.authMac(x.env,'contact','email:alice@example.com'),eight=x=>Promise.all(Array.from({length:8},()=>at(x,'alice@example.com',T0)));
  h=aged();h.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,'hour',?,4,?,?)").run('contact:'+await mac(h),T0,T0,T0+2*HOUR);
  await eight(h);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),1,'concurrent starts cannot exceed the hour cap');assert.equal(sent.length,1);assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope LIKE 'contact:%' AND window='hour'"),5);
  h=aged();for(let i=0;i<2;i++)await at(h,'alice@example.com',T0);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),2);
  await eight(h);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),3,'concurrent starts cannot exceed the live cap');assert.equal(sent.length,3);
  // address: forty different contacts from one address at one instant: exactly thirty
  sent.length=0;h=wHost();h.yield=true;
  await Promise.all(Array.from({length:40},(_,i)=>at(h,'u'+i+'@example.org',T0,{'cf-connecting-ip':'203.0.113.9'})));
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);
  // wrong guesses: twelve at once use at most five attempts, and then even the right code is refused
  clock=T0;sent.length=0;h=wHost();h.yield=true;const b=new WBrowser(h);await b.start('alice@example.com');const code=codeOf(sent[0]);
  await Promise.all(Array.from({length:12},()=>b.verify(wrongOf(code))));
  assert.equal(h.n('SELECT attempts n FROM account_challenges'),5);assert.equal((await b.verify(code)).status,401);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  // right code racing wrong guesses: never more than five tries in total
  clock=T0;sent.length=0;h=wHost();h.yield=true;const c=new WBrowser(h);await c.start('alice@example.com');const code2=codeOf(sent[0]);
  const raced=await Promise.all([...Array.from({length:9},()=>c.verify(wrongOf(code2))),c.verify(code2),c.verify(code2)]);
  assert.ok(h.n('SELECT attempts n FROM account_challenges')<=5);assert.ok(raced.filter(r=>r.status===200).length<=1);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),raced.filter(r=>r.status===200).length);
});
await t('per-address limit: 30 starts an hour per cf-connecting-ip, IPv6 as /64, other headers ignored, raw address never stored',async()=>{
  const go=(h,contact,ip,extra={})=>{const b=new WBrowser(h);return b.post('start',{contact},{...(ip?{'cf-connecting-ip':ip}:{}),...extra}).then(r=>({r,b}))};
  clock=T0;sent.length=0;let h=wHost();
  for(let i=0;i<30;i++)await go(h,'u'+i+'@example.org','203.0.113.9');
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);
  const rowsBefore=h.n('SELECT count(*) n FROM account_send_counts'),sentBefore=sent.length;
  const over=(await go(h,'alice@example.com','203.0.113.9')).r;
  assert.equal(over.status,202);assert.deepEqual(over.json,{sent:true});assert.equal(sent.length,sentBefore,'the 31st delivers nothing');
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);assert.equal(h.n('SELECT count(*) n FROM account_send_counts'),rowsBefore,'no challenge row and no counter rows');
  const unknownOver=(await go(h,'zz@example.org','203.0.113.9')).r;assert.equal(shape(over),shape(unknownOver));
  // another address still works; so does no header at all (no per-address limit then)
  assert.equal(realCookie(h,(await go(h,'alice@example.com','203.0.113.10')).r),1);assert.equal(sent.length,sentBefore+1);
  const noip=await go(h,'bob@example.com',null);assert.equal(realCookie(h,noip.r),1);
  // forwarded headers are not an address source
  h=wHost();for(let i=0;i<35;i++)await go(h,'v'+i+'@example.org',null,{'x-forwarded-for':'198.51.100.1','x-real-ip':'198.51.100.1'});
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),35);
  assert.equal(h.n("SELECT count(*) n FROM account_send_counts WHERE scope LIKE 'addr:%'"),0);
  // IPv6 is cut to its /64 and equivalent spellings match; IPv4-mapped equals IPv4
  h=wHost();const spellings=['2001:db8:0:0:1:2:3:4','2001:DB8::ffff','2001:0db8:0000:0000:aaaa:bbbb:cccc:dddd','2001:db8::','[2001:db8::1]'];
  for(let i=0;i<30;i++)await go(h,'w'+i+'@example.org',spellings[i%spellings.length].replace(/^\[|\]$/g,''));
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);
  await go(h,'w99@example.org','2001:db8:0:0:f:f:f:f');assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);
  await go(h,'w98@example.org','2001:db8:0:1::1');assert.equal(h.n('SELECT count(*) n FROM account_challenges'),31,'a different /64 is a different address');
  h=wHost();for(let i=0;i<30;i++)await go(h,'m'+i+'@example.org',i%2?'::ffff:203.0.113.9':'203.0.113.9');
  await go(h,'m99@example.org','203.0.113.9');assert.equal(h.n('SELECT count(*) n FROM account_challenges'),30);
  // next hour is a new window; the raw address is never stored
  clock=T0+HOUR;await go(h,'m100@example.org','203.0.113.9');assert.equal(h.n('SELECT count(*) n FROM account_challenges'),31);
  const dump=['account_challenges','account_send_counts'].map(tb=>JSON.stringify(h.sql.prepare('SELECT * FROM '+tb).all())).join('');
  assert.ok(!dump.includes('203.0.113'));
});
await t('a FIELD_AUTH_SECRET equal to any other configured token or secret closes sign-in with 503',async()=>{
  clock=T0;sent.length=0;
  for(const name of ['FIELD_EMAIL_API_KEY','FIELD_JOBS_TOKEN','FIELD_WA_RELAY_TOKEN','FIELD_AUTH_RELAY_TOKEN','FIELD_ARCHIVE_SECRET','FIELD_ARCHIVE_SESSION_KEY','SITES_TOKEN']){
    const base=wHost();const h=wHost({[name]:base.env.FIELD_AUTH_SECRET});
    for(const [path,body] of [['start',{contact:'0412 345 678'}],['verify',{code:'123456'}]]){const r=await new WBrowser(h).post(path,body);assert.equal(r.status,503,name);assert.deepEqual(r.json,{error:'sign_in_unavailable'})}
    assert.equal(h.log.length,0);
  }
  const h=wHost({FIELD_JOBS_TOKEN:'a-different-token-'+'j'.repeat(30),FIELD_AUTH_RELAY_TOKEN:'another-token-'+'r'.repeat(30)});assert.equal((await new WBrowser(h).start('0412 345 678')).status,202);
});

// ===== Task 4: email delivery, first Admin, cleanup, jobs =====

const OWNER={FIELD_INITIAL_ADMIN_EMAIL:' Owner@Example.COM '};
const claimOwner=async(h,contact='owner@example.com')=>{const b=new WBrowser(h);await b.start(contact);return{b,code:sent.length?codeOf(sent.at(-1)):null}};
const admins=h=>h.n("SELECT count(*) n FROM account_members WHERE role='admin' AND status='active'");

await t('authSendEmail: one POST to Resend with the bearer key and sender; false (never a throw) on any failure or missing setting',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  assert.equal(await W.authSendEmail(h.env,'a@example.com','123456','cid'),true);
  assert.equal(sent.length,1);assert.equal(sent[0].url,'https://api.resend.com/emails');assert.equal(sent[0].init.method,'POST');
  assert.equal(sent[0].init.headers.Authorization,'Bearer '+h.env.FIELD_EMAIL_API_KEY);assert.equal(sent[0].body.from,h.env.FIELD_EMAIL_FROM);assert.deepEqual(sent[0].body.to,['a@example.com']);
  assert.match(sent[0].body.text,/123456/);
  sent.length=0;for(const bad of [{FIELD_EMAIL_API_KEY:undefined},{FIELD_EMAIL_API_KEY:''},{FIELD_EMAIL_FROM:undefined}])assert.equal(await W.authSendEmail({...h.env,...bad},'a@example.com','123456','cid'),false);
  assert.equal(sent.length,0,'no key, no request');
  globalThis.fetch=async()=>{throw new Error('boom')};assert.equal(await W.authSendEmail(h.env,'a@example.com','123456','cid'),false);
  globalThis.fetch=async()=>new Response('{}',{status:422});assert.equal(await W.authSendEmail(h.env,'a@example.com','123456','cid'),false);
  globalThis.fetch=fakeResend;
});
await t('provider failure, throw and timeout answer 202; the code, the key and the address appear in no log or reply',async()=>{
  clock=T0;
  const cases={
    status:()=>async(url,init)=>{grab(init);return new Response('{"message":"alice@example.com"}',{status:500})},
    throw:()=>async(url,init)=>{grab(init);throw new Error('smtp to alice@example.com with '+JSON.parse(init.body).text+' failed')},
    timeout:()=>async(url,init)=>{grab(init);if(init.signal.aborted)throw new DOMException('aborted alice@example.com','AbortError');return new Response('{}',{status:200})}
  };
  let code=null;const grab=init=>{code=/(?<![0-9])([0-9]{6})(?![0-9])/.exec(JSON.parse(init.body).text)[1]};
  for(const [name,make] of Object.entries(cases)){
    sent.length=0;seen.length=0;code=null;globalThis.fetch=make();
    if(name==='timeout'){globalThis.setTimeout=(fn,ms,...a)=>{fn(...a);return 0};globalThis.clearTimeout=()=>{}}
    try{
      const h=wHost(),b=new WBrowser(h);const r=await b.start('alice@example.com');
      assert.equal(r.status,202,name);assert.deepEqual(r.json,{sent:true});assert.ok(code,name+': the provider was called');
      const everything=[...seen,r.text,JSON.stringify(r.setCookies.map(c=>c.split('=')[0]))].join(' ');
      for(const [what,value] of [['address','alice@example.com'],['code',code],['key',h.env.FIELD_EMAIL_API_KEY]])assert.ok(!everything.includes(value),name+': '+what+' leaked');
      assert.ok(!JSON.stringify(h.sql.prepare('SELECT * FROM account_challenges').all()).includes(code),name+': code stored');
    }finally{globalThis.setTimeout=realSetTimeout;globalThis.clearTimeout=realClearTimeout;globalThis.fetch=fakeResend}
  }
});
await t('the 91st email of a day is not sent, still answers 202, and looks like any other start',async()=>{
  clock=T0;sent.length=0;const h=wHost();
  for(let i=0;i<95;i++){const id='bulk'+i;h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run(id,'member:'+id,id,'','active','driver');h.sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run(id,'email',id+'@example.org',T0,T0)}
  let last;
  for(let i=0;i<91;i++){
    clock=T0+Math.floor(i/45)*HOUR+(i%45)*61_000; // 45 an hour keeps under the hourly site cap of 60
    last=await new WBrowser(h).start('bulk'+i+'@example.org');assert.equal(last.status,202);assert.deepEqual(last.json,{sent:true});
    if(i===89)assert.equal(sent.length,90);
  }
  assert.equal(sent.length,90,'the 91st was not sent');assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope='site:email'"),90);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE deliver=1'),90);
  assert.equal(shape(last),shape(await new WBrowser(h).start('nobody@example.org')));
  clock=T0+DAY+HOUR;await new WBrowser(h).start('bulk92@example.org');assert.equal(sent.length,91,'next day sends again');
});
await t('first Admin: the initial email, with its code, becomes Admin once: member, verified contact and session together',async()=>{
  clock=T0;sent.length=0;const h=wHost(OWNER),b=new WBrowser(h);
  const s=await b.start('owner@example.com'),other=await new WBrowser(h).start('nobody@example.com');
  assert.equal(shape(s),shape(other),'the initial email looks like any other start');
  assert.equal(sent.length,1);assert.deepEqual(sent[0].body.to,['owner@example.com']);
  assert.equal((await b.verify(wrongOf(codeOf(sent[0])))).status,401);assert.equal(admins(h),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  const v=await b.verify(codeOf(sent[0]));assert.equal(v.status,200);assert.deepEqual(v.json,{signedIn:true});assert.ok(v.setCookies.some(c=>SESSION_RE.test(c)));
  const m=h.sql.prepare("SELECT * FROM account_members WHERE owner_bootstrap=1").all();assert.equal(m.length,1);
  assert.equal(m[0].role,'admin');assert.equal(m[0].status,'active');assert.equal(m[0].subject,'member:'+m[0].id);assert.equal(m[0].email,'owner@example.com');assert.equal(m[0].version,1);
  const c=h.sql.prepare('SELECT * FROM account_contacts WHERE member_id=?').all(m[0].id);assert.equal(c.length,1);assert.equal(c[0].kind,'email');assert.equal(c[0].value,'owner@example.com');assert.equal(c[0].verified_at,T0);
  const session=await W.authSession(b.request(),h.env);assert.equal(session.memberId,m[0].id);assert.equal(session.checkedAt,T0);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);assert.equal(admins(h),1);
  const me=await W.default.fetch(new Request('https://mitzvah.test/api/account/session',{headers:{Cookie:cookieString(b.jar)}}),h.env,wPending());
  assert.equal(me.status,200);const account=(await me.json()).account;assert.equal(account.role,'admin');assert.equal(account.status,'active');
  // the next sign-in is an ordinary one for a known member, and cannot create a second Admin
  clock=T0+HOUR;sent.length=0;const again=new WBrowser(h);await again.start('owner@example.com');assert.equal((await again.verify(codeOf(sent[0]))).status,200);assert.equal(admins(h),1);assert.equal(h.n('SELECT count(*) n FROM account_members WHERE owner_bootstrap=1'),1);
});
await t('first Admin works while ordinary members already exist, and still needs that exact email and its code',async()=>{
  clock=T0;sent.length=0;const h=wHost(OWNER);assert.ok(h.n('SELECT count(*) n FROM account_members')>=5);
  // every other address, known or not, stays what it was
  const a=await signIn(h,'alice@example.com');assert.equal(admins(h),0);assert.equal(h.n("SELECT count(*) n FROM account_members WHERE owner_bootstrap=1"),0);
  const stranger=new WBrowser(h);await stranger.start('stranger@example.com');
  const id=challengeId(h,cookieString(stranger.jar));
  // even with delivery forced on and a code that matches, a challenge for another address makes nobody Admin
  h.sql.prepare("UPDATE account_challenges SET deliver=1,code_mac=? WHERE id=?").run(await W.authMac(h.env,'code',id+':123456'),id);
  assert.equal((await stranger.verify('123456')).status,401);assert.equal(admins(h),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);
  // a code sent to the owner cannot be used from another browser
  sent.length=0;const own=new WBrowser(h);await own.start('owner@example.com');const code=codeOf(sent[0]);
  assert.equal((await new WBrowser(h).verify(code)).status,401);assert.equal(admins(h),0);
  assert.equal((await own.verify(code)).status,200);assert.equal(admins(h),1);
  // the setting is checked again at claim time: an operator who removed it blocks a claim already in flight
  clock=T0+DAY;sent.length=0;const h2=wHost(OWNER),b2=new WBrowser(h2);await b2.start('owner@example.com');const c2=codeOf(sent[0]);
  delete h2.env.FIELD_INITIAL_ADMIN_EMAIL;assert.equal((await b2.verify(c2)).status,401);assert.equal(admins(h2),0);
  h2.env.FIELD_INITIAL_ADMIN_EMAIL='someone.else@example.com';assert.equal((await b2.verify(c2)).status,401);assert.equal(admins(h2),0);
  h2.env.FIELD_INITIAL_ADMIN_EMAIL=' Owner@Example.COM ';assert.equal((await b2.verify(c2)).status,200);assert.equal(admins(h2),1);
});
await t('first Admin: no setting, a malformed setting, or a phone-looking setting makes no one Admin',async()=>{
  for(const extra of [{},{FIELD_INITIAL_ADMIN_EMAIL:''},{FIELD_INITIAL_ADMIN_EMAIL:'not an email'},{FIELD_INITIAL_ADMIN_EMAIL:'0412 345 678'},{FIELD_INITIAL_ADMIN_EMAIL:'x'}]){
    clock=T0;sent.length=0;const h=wHost(extra);await new WBrowser(h).start('owner@example.com');await new WBrowser(h).start('0412 345 678');
    assert.equal(sent.length,0,JSON.stringify(extra));assert.equal(admins(h),0);
  }
});
await t('first Admin: only while no Admin has ever existed (active, demoted, revoked or bootstrapped)',async()=>{
  const seedAdmin=(h,id,status='active',role='admin')=>{h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run(id,'member:'+id,id,'',status,status==='active'?role:null)};
  // an active Admin exists
  clock=T0;sent.length=0;let h=wHost(OWNER);seedAdmin(h,'adm');
  const known=shape(await new WBrowser(h).start('owner@example.com')),unknown=shape(await new WBrowser(h).start('nobody@example.com'));
  assert.equal(known,unknown);assert.equal(sent.length,0,'not known any more: nothing sent');assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE deliver=1'),0);
  // a code already sent to the initial email is dead the moment an Admin exists (checked again at claim time)
  clock=T0;sent.length=0;h=wHost(OWNER);{const late=new WBrowser(h);await late.start('owner@example.com');const lateCode=codeOf(sent[0]);seedAdmin(h,'late-adm');
    assert.equal((await late.verify(lateCode)).status,401);assert.equal(admins(h),1);assert.equal(h.n('SELECT count(*) n FROM account_members WHERE owner_bootstrap=1'),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='owner@example.com'"),0)}
  // a bootstrapped owner who was later revoked still counts, and cannot come back by the same door
  sent.length=0;h=wHost(OWNER);let o=await claimOwner(h);assert.equal((await o.b.verify(o.code)).status,200);
  const ownerId=h.sql.prepare('SELECT id FROM account_members WHERE owner_bootstrap=1').get().id;
  h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id=?").run(ownerId);h.sql.prepare('DELETE FROM account_sessions').run();
  clock=T0+DAY;sent.length=0;const back=new WBrowser(h);await back.start('owner@example.com');assert.equal(sent.length,0);
  const forced=await back.verify('123456');assert.equal(forced.status,401);assert.equal(admins(h),0);assert.equal(h.n('SELECT count(*) n FROM account_members WHERE owner_bootstrap=1'),1);
  assert.equal(h.n("SELECT count(*) n FROM account_members WHERE id=? AND status='revoked'",ownerId),1);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  // a demoted bootstrapped owner keeps the marker too
  clock=T0;sent.length=0;h=wHost(OWNER);o=await claimOwner(h);await o.b.verify(o.code);
  h.sql.prepare("UPDATE account_members SET role='driver' WHERE owner_bootstrap=1").run();clock=T0+DAY;sent.length=0;await new WBrowser(h).start('owner@example.com');assert.equal(admins(h),0);
  // the initial email already held by a member (even an unverified or revoked one): refused, no Admin, no second contact
  clock=T0;for(const [status,verified] of [['active',false],['revoked',true],['pending',true]]){
    sent.length=0;h=wHost(OWNER);h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run('holder','member:holder','H','',status,status==='active'?'driver':null);
    h.sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run('holder','email','owner@example.com',verified?T0:null,T0);
    const b=new WBrowser(h);await b.start('owner@example.com');
    if(status==='active'&&!verified||status!=='active')assert.equal(sent.length,0,status);
    assert.equal(admins(h),0);assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='owner@example.com'"),1);
    assert.equal((await b.verify('123456')).status,401);assert.equal(admins(h),0);
  }
  // an active member whose verified email is the initial email signs in as that member, never as a new Admin
  sent.length=0;h=wHost(OWNER);h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run('holder','member:holder','H','','active','driver');
  h.sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run('holder','email','owner@example.com',T0,T0);
  const same=await signIn(h,'owner@example.com');assert.equal(admins(h),0);assert.equal((await W.authSession(same.b.request(),h.env)).memberId,'holder');
});
await t('a revoked or demoted Admin (not only the bootstrapped owner) counts as an Admin that existed',async()=>{
  clock=T0;sent.length=0;const h=wHost({...OWNER,FIELD_AUTH_ENABLE_WHATSAPP:undefined}); // these Admins hold one contact each, which the WhatsApp switch would not allow
  const mk=(id,email)=>{h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run(id,'member:'+id,id,'','active','admin');h.sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run(id,'email',email,T0,T0)};
  mk('00000000-0000-4000-8000-000000000001','adm1@example.org');mk('00000000-0000-4000-8000-000000000002','adm2@example.org');
  const s=await signIn(h,'adm2@example.org');
  const patch=(id,body)=>W.default.fetch(new Request('https://mitzvah.test/api/account/members/'+id,{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:cookieString(s.b.jar),Origin:'https://mitzvah.test'},body:JSON.stringify(body)}),h.env,wPending());
  const r=await patch('00000000-0000-4000-8000-000000000001',{version:1,status:'revoked'});assert.equal(r.status,200,await r.clone().text());
  assert.equal(h.n("SELECT owner_bootstrap n FROM account_members WHERE id='00000000-0000-4000-8000-000000000001'"),1,'a revoked Admin leaves the marker');
  assert.equal(h.n("SELECT owner_bootstrap n FROM account_members WHERE id='00000000-0000-4000-8000-000000000002'"),0);
  // demoting the remaining one is blocked (last Admin) but a second Admin demotion leaves the marker too
  h.sql.prepare("UPDATE account_members SET role='admin',status='active' WHERE id='00000000-0000-4000-8000-000000000002'").run();
  mk('00000000-0000-4000-8000-000000000003','adm3@example.org');const r2=await patch('00000000-0000-4000-8000-000000000003',{version:1,status:'active',role:'driver'});assert.equal(r2.status,200,await r2.clone().text());
  assert.equal(h.n("SELECT owner_bootstrap n FROM account_members WHERE id='00000000-0000-4000-8000-000000000003'"),1);
  // and an ordinary member's change leaves no marker
  assert.equal(h.n("SELECT count(*) n FROM account_members WHERE owner_bootstrap=1"),2);
  h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='00000000-0000-4000-8000-000000000002'").run(); // no Admin is active now; two rows carry the marker
  h.sql.prepare("UPDATE account_members SET owner_bootstrap=0 WHERE id='00000000-0000-4000-8000-000000000003'").run(); // the revoked adm1 alone still closes the door
  clock=T0+DAY;sent.length=0;await new WBrowser(h).start('owner@example.com');assert.equal(sent.length,0);assert.equal(admins(h),0);
});
await t('two concurrent claims of the first Admin make exactly one Admin',async()=>{
  for(let round=0;round<3;round++){
    clock=T0;sent.length=0;const h=wHost(OWNER),b1=new WBrowser(h),b2=new WBrowser(h);
    await b1.start('owner@example.com');const c1=codeOf(sent.at(-1));clock=T0+61_000;await b2.start('owner@example.com');const c2=codeOf(sent.at(-1));
    clock=T0+62_000;h.yield=true;
    const rs=await Promise.all([b1.verify(c1),b2.verify(c2)]);h.yield=false;
    assert.deepEqual(rs.map(r=>r.status).sort(),[200,401]);assert.equal(admins(h),1);assert.equal(h.n('SELECT count(*) n FROM account_members WHERE owner_bootstrap=1'),1);
    assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='owner@example.com'"),1);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),1);
    // the same code in two tabs
    clock=T0+DAY;sent.length=0;const h2=wHost(OWNER),b3=new WBrowser(h2);await b3.start('owner@example.com');const c3=codeOf(sent[0]);
    h2.yield=true;const ts=await Promise.all([b3.verify(c3),b3.verify(c3),b3.verify(c3)]);h2.yield=false;
    assert.deepEqual(ts.map(r=>r.status).sort(),[200,401,401]);assert.equal(admins(h2),1);assert.equal(h2.n('SELECT count(*) n FROM account_sessions'),1);
  }
});
await t('first Admin is all or nothing: a failure after the member insert leaves no member, contact or used code',async()=>{
  clock=T0;sent.length=0;const h=wHost(OWNER),b=new WBrowser(h);await b.start('owner@example.com');const code=codeOf(sent[0]);
  h.sql.exec("CREATE TRIGGER t4_fail BEFORE INSERT ON account_sessions BEGIN SELECT RAISE(ABORT,'forced'); END");
  const r=await b.verify(code);assert.equal(r.status,503);
  assert.equal(admins(h),0);assert.equal(h.n('SELECT count(*) n FROM account_members WHERE owner_bootstrap=1'),0);assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='owner@example.com'"),0);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE used_at IS NOT NULL'),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
  h.sql.exec('DROP TRIGGER t4_fail');assert.equal((await b.verify(code)).status,200);assert.equal(admins(h),1);
});
await t('forged oai-authenticated-* headers naming the initial email give no session and no Admin',async()=>{
  clock=T0;const h=wHost(OWNER);
  const oai={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.com','oai-authenticated-user-full-name':'Owner'};
  const r=await W.default.fetch(new Request('https://mitzvah.test/api/account/session',{headers:oai}),h.env,wPending());assert.equal(r.status,401);
  const b=new WBrowser(h);assert.equal((await b.post('start',{contact:'owner@example.com'},oai)).status,202);assert.equal((await b.post('verify',{code:'123456'},oai)).status,401);
  assert.equal(admins(h),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
});
await t('cleanup removes only expired challenges, sessions, jobs and old counters, jobs first',async()=>{
  clock=T0+10*DAY;const h=wHost();const now=clock;
  const ch=(id,expires,extra={})=>h.sql.prepare('INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at,used_at,verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,'signin','email','x','m1','b','c',expires-600000,expires,extra.used??null,extra.verified??null);
  ch('c-old',now-1);ch('c-edge',now);ch('c-live',now+1);ch('c-used-live',now+300000,{used:now-5});ch('c-old-used',now-HOUR,{used:now-HOUR-1});ch('c-old-verified',now-2*HOUR,{verified:now-2*HOUR});
  const job=(id,cid,status,expires)=>h.sql.prepare('INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,status,created_at,expires_at,claimed_at) VALUES(?,?,?,?,?,?,?,?)').run(id,cid,status==='queued'?'p':null,status==='queued'?'k':null,status,now-1000,expires,status==='claimed'?now-500:null);
  job('j-old',"c-old",'queued',now-1);job('j-old-claimed','c-old-used','claimed',now-HOUR);job('j-edge','c-edge','queued',now);job('j-live','c-live','queued',now+1);job('j-live-claimed','c-used-live','claimed',now+300000);
  // an expired job whose challenge is still live goes too; a live job of an expired challenge cannot be delivered and goes with it
  job('j-expired-on-live','c-old-verified','expired',now-1);
  h.sql.exec("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES('c-live2','signin','phone','x',NULL,'b','c',1,"+(now+HOUR)+")");job('j-expired-live-ch','c-live2','expired',now-1);
  const ses=(id,created,last,expires)=>h.sql.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES(?,?,?,?,?,?)').run(id,'h-'+id,'m1',created,last,expires);
  ses('s-live',now-DAY,now-DAY,now+DAY);ses('s-total-over',now-91*DAY,now-DAY,now-1);ses('s-total-edge',now-90*DAY,now-DAY,now);ses('s-idle-over',now-40*DAY,now-30*DAY,now+50*DAY);ses('s-idle-just-live',now-40*DAY,now-30*DAY+1,now+50*DAY);
  const cnt=(scope,bucket,expires)=>h.sql.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,?,?,?,?,?)').run(scope,'hour',bucket,3,bucket,expires);
  cnt('old-1',now-5*DAY,now-4*DAY);cnt('old-edge',now-DAY,now);cnt('cur-1',now-HOUR,now+HOUR);cnt('cur-2',now,now+DAY);
  const before={members:h.n('SELECT count(*) n FROM account_members'),contacts:h.n('SELECT count(*) n FROM account_contacts'),invites:h.n('SELECT count(*) n FROM crew_invites')};
  h.log.length=0;await W.authCleanup(h.env);
  const ids=(table)=>h.sql.prepare('SELECT id FROM '+table+' ORDER BY id').all().map(r=>r.id);
  assert.deepEqual(ids('account_challenges'),['c-live','c-live2','c-used-live'].sort());
  assert.deepEqual(ids('account_code_jobs'),['j-live','j-live-claimed']);
  assert.deepEqual(ids('account_sessions'),['s-idle-just-live','s-live']);
  assert.deepEqual(h.sql.prepare('SELECT scope FROM account_send_counts ORDER BY scope').all().map(r=>r.scope),['cur-1','cur-2']);
  assert.deepEqual({members:h.n('SELECT count(*) n FROM account_members'),contacts:h.n('SELECT count(*) n FROM account_contacts'),invites:h.n('SELECT count(*) n FROM crew_invites')},before);
  const order=h.log.map(q=>/DELETE FROM (\w+)/.exec(q)?.[1]).filter(Boolean);
  assert.ok(order.indexOf('account_code_jobs')>=0&&order.indexOf('account_code_jobs')<order.indexOf('account_challenges'),'jobs deleted before challenges: '+order);
  // idempotent, and a second run on a clean store changes nothing
  await W.authCleanup(h.env);assert.deepEqual(ids('account_challenges'),['c-live','c-live2','c-used-live'].sort());
  await assert.rejects(()=>W.authCleanup({}));
});
await t('cleanup never removes a challenge that can still be verified, a session that still works, or a counter that still limits',async()=>{
  clock=T0;sent.length=0;const h=wHost(),b=new WBrowser(h);await b.start('alice@example.com');const code=codeOf(sent[0]);
  const live=await signIn(h,'bob@example.com');
  clock=T0+599_999;await W.authCleanup(h.env);assert.equal((await b.verify(code)).status,200);assert.equal((await W.authSession(live.b.request(),h.env)).memberId,'m2');
  assert.ok(h.n('SELECT count(*) n FROM account_send_counts')>0);
  // a counter for the current hour keeps limiting after cleanup
  clock=T0;const h2=wHost();for(let i=0;i<5;i++){clock=T0+i*61_000;await new WBrowser(h2).start('alice@example.com')}
  await W.authCleanup(h2.env);clock=T0+5*61_000;sent.length=0;await new WBrowser(h2).start('alice@example.com');assert.equal(sent.length,0,'sixth in the hour still refused after cleanup');
});
await t('the jobs endpoint runs cleanup as the "signin" job',async()=>{
  clock=T0;const h=wHost({FIELD_JOBS_TOKEN:'jobs-token-'+'j'.repeat(30)});
  h.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES('gone','signin','email','x','m1','b','c',1,2)").run();
  const r=await W.default.fetch(new Request('https://mitzvah.test/api/v1/jobs/tick',{method:'POST',headers:{Authorization:'Bearer '+h.env.FIELD_JOBS_TOKEN}}),h.env,wPending());
  const body=await r.json();assert.equal(body.jobs.signin,'ok',JSON.stringify(body));assert.deepEqual(Object.keys(body.jobs).sort(),['archive','messaging','recovery','reminders','signin']);
  assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE id='gone'"),0);
});

await t('cleanup is capped per statement: a backlog drains over several runs, live rows are never touched, one table failing does not stop the others',async()=>{
  clock=T0+10*DAY;const h=wHost(),now=clock;
  h.sql.exec('BEGIN');
  const insC=h.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES(?,'signin','email','x','m1','b','c',?,?)");
  const insJ=h.sql.prepare("INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,status,created_at,expires_at) VALUES(?,?,'p','k','queued',?,?)");
  const insS=h.sql.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES(?,?,?,?,?,?)');
  const insN=h.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,'hour',?,1,?,?)");
  for(let i=0;i<2500;i++){insC.run('old'+i,now-HOUR-i,now-1000-i);if(i%2===0)insJ.run('oj'+i,'old'+i,now-HOUR,now+HOUR);insS.run('os'+i,'oh'+i,'m1',now-100*DAY,now-DAY,now-1-i);insN.run('on'+i,now-5*DAY-i*HOUR,now-5*DAY,now-4*DAY)}
  for(let i=0;i<3;i++){insC.run('live'+i,now,now+HOUR);insJ.run('lj'+i,'live'+i,now,now+HOUR);insS.run('ls'+i,'lh'+i,'m1',now-DAY,now-DAY,now+DAY);insN.run('ln'+i,now,now,now+DAY)}
  h.sql.exec('COMMIT');
  const count=t=>h.n('SELECT count(*) n FROM '+t);
  const live=()=>({c:h.n("SELECT count(*) n FROM account_challenges WHERE id LIKE 'live%'"),j:h.n("SELECT count(*) n FROM account_code_jobs WHERE id LIKE 'lj%'"),s:h.n("SELECT count(*) n FROM account_sessions WHERE id LIKE 'ls%'"),n:h.n("SELECT count(*) n FROM account_send_counts WHERE scope LIKE 'ln%'")});
  const sizes=[];
  for(let run=0;run<6&&(count('account_challenges')>3||count('account_sessions')>3||count('account_send_counts')>3);run++){
    const b={c:count('account_challenges'),s:count('account_sessions'),n:count('account_send_counts'),j:count('account_code_jobs')};
    await W.authCleanup(h.env);
    const a={c:count('account_challenges'),s:count('account_sessions'),n:count('account_send_counts'),j:count('account_code_jobs')};
    for(const k of ['c','s','n'])assert.ok(b[k]-a[k]<=1000,k+' deleted '+(b[k]-a[k])+' in one run');
    sizes.push(b.c-a.c);assert.deepEqual(live(),{c:3,j:3,s:3,n:3},'live rows untouched in run '+run);
  }
  assert.deepEqual(sizes,[1000,1000,500],'drains in three runs');
  assert.equal(count('account_challenges'),3);assert.equal(count('account_sessions'),3);assert.equal(count('account_send_counts'),3);assert.equal(count('account_code_jobs'),3);
  // no job ever outlives its challenge: in every run the jobs went with the same capped set
  assert.equal(h.n('SELECT count(*) n FROM account_code_jobs j WHERE NOT EXISTS (SELECT 1 FROM account_challenges c WHERE c.id=j.challenge_id)'),0);
  // one table failing does not stop the others, and the run still reports failure
  const f=wHost();clock=T0+10*DAY;
  for(let i=0;i<5;i++){f.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES(?,'signin','email','x','m1','b','c',1,2)").run('fc'+i);f.sql.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES(?,?,?,?,?,?)').run('fs'+i,'fh'+i,'m1',1,1,2);f.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,'hour',1,1,1,2)").run('fn'+i)}
  f.sql.exec("CREATE TRIGGER t4_nodel BEFORE DELETE ON account_sessions BEGIN SELECT RAISE(ABORT,'forced'); END");
  await assert.rejects(()=>W.authCleanup(f.env));
  assert.equal(f.n('SELECT count(*) n FROM account_challenges'),0);assert.equal(f.n('SELECT count(*) n FROM account_send_counts'),0);assert.equal(f.n('SELECT count(*) n FROM account_sessions'),5);
  f.sql.exec('DROP TRIGGER t4_nodel');await W.authCleanup(f.env);assert.equal(f.n('SELECT count(*) n FROM account_sessions'),0);
});
await t('the initial email is held by any member row whose email matches it, with no contact row: not known at start, not claimable',async()=>{
  for(const status of ['active','pending','revoked']){
    for(const stored of ['owner@example.com','Owner@Example.COM']){
      clock=T0;sent.length=0;const h=wHost(OWNER);
      h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run('legacy','member:legacy','L',stored,status,status==='active'?'driver':null);
      const b=new WBrowser(h);const known=shape(await new WBrowser(h).start('nobody@example.com'));
      assert.equal(shape(await b.start('owner@example.com')),known,status);assert.equal(sent.length,0,status+' '+stored+': nothing sent');
      assert.equal(h.n('SELECT count(*) n FROM account_challenges WHERE deliver=1'),0);assert.equal(admins(h),0);
      assert.equal((await b.verify('123456')).status,401);assert.equal(h.n("SELECT count(*) n FROM account_members WHERE owner_bootstrap=1"),0);assert.equal(h.n('SELECT count(*) n FROM account_sessions'),0);
    }
  }
  // a row that gets that email after the code was sent also closes the claim
  clock=T0;sent.length=0;const h=wHost(OWNER),b=new WBrowser(h);await b.start('owner@example.com');const code=codeOf(sent[0]);
  h.sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run('late','member:late','L','OWNER@example.com','pending',null);
  assert.equal((await b.verify(code)).status,401);assert.equal(admins(h),0);assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='owner@example.com'"),0);
});

Date.now=realNow;globalThis.fetch=realFetch;for(const m of Object.keys(realConsole))console[m]=realConsole[m];

console.log('auth component: passed',checks,'assertions');
