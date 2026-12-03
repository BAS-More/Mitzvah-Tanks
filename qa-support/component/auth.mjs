import {readFileSync as read,readdirSync} from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';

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

console.log('auth component: passed',checks,'assertions');
