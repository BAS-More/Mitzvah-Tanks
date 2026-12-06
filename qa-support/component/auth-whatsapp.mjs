// Task 7, Worker half: sign-in codes queued for the WhatsApp relay. Run `npm run build` first.
import {readFileSync as read,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const migrations=readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
const W=await import('../../dist/server/index.js');
const vmCtx=vm.createContext({crypto:webcrypto,TextEncoder,TextDecoder,Date,btoa,atob,Uint8Array,ArrayBuffer,Error});
vm.runInContext(read('worker/auth.mjs','utf8').replace(/^export /gm,''),vmCtx);
const authOpen=vmCtx.authOpen;

const T0=1_799_971_200_000,MIN=60_000,HOUR=36e5,DAY=864e5;
let clock=T0;const realNow=Date.now,realFetch=globalThis.fetch;
Date.now=()=>clock;
let fetchCalls=0;globalThis.fetch=async()=>{fetchCalls++;return new Response('{}',{status:200})};
const logs=[];for(const m of ['log','info','warn','error','debug']){console[m]=(...a)=>logs.push(a.map(String).join(' '))}
let checks=0;
async function t(name,fn){try{await fn();checks++;process.stdout.write('ok '+name+'\n')}catch(e){e.message='['+name+'] '+e.message;throw e}}

const SECRET=['test','secret'].join('-')+'-'.padEnd(40,'s');
const CODE_TOKEN=['code','relay','token'].join('-')+'-'.padEnd(40,'c');
const REMINDER_TOKEN=['reminder','relay','token'].join('-')+'-'.padEnd(40,'r');
function host(extra={}){
  const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');for(const f of migrations)sql.exec(read('drizzle/'+f,'utf8'));
  const log=[];
  const stmt=(q,v=[])=>{
    const run=()=>{log.push(q);if(h.beforeClaim&&q.startsWith("UPDATE account_code_jobs SET status='claimed'")){const f=h.beforeClaim;h.beforeClaim=null;f()}const b=sql.prepare('SELECT total_changes() n').get().n;const results=sql.prepare(q).all(...v);return{results,success:true,meta:{changes:sql.prepare('SELECT total_changes() n').get().n-b}}};
    return{bind:(...a)=>stmt(q,a),first:async()=>{log.push(q);return sql.prepare(q).get(...v)??null},all:async()=>run(),run:async()=>run(),execute:run};
  };
  const DB={prepare:q=>stmt(q),async batch(items){sql.exec('BEGIN');try{const r=items.map(i=>i.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
  const env={DB,FIELD_AUTH_SECRET:SECRET,FIELD_AUTH_RELAY_TOKEN:CODE_TOKEN,FIELD_AUTH_ENABLE_WHATSAPP:'true',FIELD_WA_RELAY_TOKEN:REMINDER_TOKEN,
    FIELD_EMAIL_API_KEY:'k'.repeat(30),FIELD_EMAIL_FROM:'x <a@example.invalid>',...extra};
  for(const [k,v] of Object.entries(extra))if(v===undefined)delete env[k];
  const member=(id,status='active')=>sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)').run(id,'member:'+id,id,'',status,status==='active'?'driver':null);
  const contact=(id,kind,value,at=T0)=>sql.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)').run(id,kind,value,at,T0);
  member('m1');contact('m1','phone','61412345678');contact('m1','email','alice@example.com');
  member('m2');contact('m2','phone','61422222222');
  member('m3');contact('m3','phone','61433333333');
  const h={sql,env,log,beforeClaim:null,member,contact,n:(q,...a)=>sql.prepare(q).get(...a).n};
  h.heartbeat=(state='paired',codes=1,seenAt=Math.floor(clock/1000),engine='GOWS')=>sql.prepare('INSERT OR REPLACE INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes) VALUES(1,?,?,?,?)').run(state,state==='paired'?engine:null,seenAt,codes);
  return h;
}
const pending=()=>{const list=[];return{list,waitUntil:p=>list.push(p)}};
async function post(h,path,body,cookie){
  const mark=h.log.length;
  const cx=pending();
  const res=await W.default.fetch(new Request('https://mitzvah.test/api/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)}),h.env,cx);
  const work=h.log.slice(mark);await Promise.all(cx.list);
  const text=await res.text();let json=null;try{json=JSON.parse(text)}catch{}
  return{status:res.status,text,json,setCookies:res.headers.getSetCookie(),work,names:[...res.headers.keys()].sort()};
}
const start=(h,contact,more={})=>post(h,'start',{contact,...more});
const relay=async(h,token,body)=>{
  const res=await W.default.fetch(new Request('https://mitzvah.test/api/linked-device/relay',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)}),h.env,pending());
  const text=await res.text();let json=null;try{json=JSON.parse(text)}catch{}
  return{status:res.status,json,text};
};
const claim=(h,token=CODE_TOKEN)=>relay(h,token,{action:'claim-code'});
const shape=r=>JSON.stringify([r.status,r.text,r.names,r.setCookies.map(c=>c.replace(/=[^;]+/,'=*')),r.work.map(w=>w.replace(/\s+/g,' '))]);
const jobs=h=>h.sql.prepare('SELECT * FROM account_code_jobs ORDER BY created_at,id').all();
const sitebuckets=h=>h.sql.prepare("SELECT scope,window,count FROM account_send_counts WHERE scope LIKE 'site:%' ORDER BY scope,window").all();
const startOk=async(h,phone,more)=>{const r=await start(h,phone,more);assert.equal(r.status,202,r.text);return r};
const nextMinute=()=>{clock+=2*MIN};

// ---------------------------------------------------------------- availability
await t('phone start is unavailable (same reply, nothing written) unless flag, tokens and a fresh paired codes:true heartbeat are all present',async()=>{
  const cases=[
    ['flag unset',{FIELD_AUTH_ENABLE_WHATSAPP:undefined},()=>{}],
    ['flag not exactly true',{FIELD_AUTH_ENABLE_WHATSAPP:'1'},()=>{}],
    ['no heartbeat',{},()=>{}],
    ['unpaired',{},h=>h.heartbeat('unpaired',1)],
    ['unavailable state',{},h=>h.heartbeat('unavailable',1)],
    ['codes false',{},h=>h.heartbeat('paired',0)],
    ['stale 60 s',{},h=>h.heartbeat('paired',1,Math.floor(clock/1000)-60)],
    ['stale 1 h',{},h=>h.heartbeat('paired',1,Math.floor(clock/1000)-3600)],
    ['relay token missing',{FIELD_AUTH_RELAY_TOKEN:undefined},h=>h.heartbeat()],
    ['relay token short',{FIELD_AUTH_RELAY_TOKEN:'s'.repeat(31)},h=>h.heartbeat()],
    ['relay token longer than the relay can send (513)',{FIELD_AUTH_RELAY_TOKEN:'s'.repeat(513)},h=>h.heartbeat()],
    ['relay token with a non-ASCII character',{FIELD_AUTH_RELAY_TOKEN:'s'.repeat(20)+'é'+'s'.repeat(20)},h=>h.heartbeat()],
    ['relay token with a control character',{FIELD_AUTH_RELAY_TOKEN:'s'.repeat(20)+''+'s'.repeat(20)},h=>h.heartbeat()],
    ['relay token with a space',{FIELD_AUTH_RELAY_TOKEN:'s'.repeat(20)+' '+'s'.repeat(20)},h=>h.heartbeat()],
    ['relay token equals auth secret',{FIELD_AUTH_RELAY_TOKEN:SECRET},h=>h.heartbeat()],
    ['relay token equals reminder token',{FIELD_AUTH_RELAY_TOKEN:REMINDER_TOKEN},h=>h.heartbeat()],
    ['relay token equals another token',{FIELD_AUTH_RELAY_TOKEN:CODE_TOKEN,FIELD_JOBS_TOKEN:CODE_TOKEN},h=>h.heartbeat()],
  ];
  for(const [name,extra,setup] of cases){
    clock=T0;const h=host(extra);setup(h);
    const known=await start(h,'0412 345 678'),unknown=await start(h,'0499 999 999');
    assert.equal(known.status,503,name);assert.deepEqual(known.json,{error:name.includes('auth secret')?'sign_in_unavailable':'whatsapp_unavailable'},name); // a reused secret already disables all sign-in
    assert.equal(shape(known),shape(unknown),name+': known and unknown phone answer identically');
    assert.equal(h.n('SELECT count(*) n FROM account_challenges'),0,name);assert.equal(h.n('SELECT count(*) n FROM account_code_jobs'),0,name);
    assert.equal(h.n('SELECT count(*) n FROM account_send_counts'),0,name);
    assert.equal(known.setCookies.length,0,name);
  }
  assert.equal(fetchCalls,0);
});
await t('the token that makes WhatsApp available is exactly one the relay can present: 32 to 512 printable ASCII characters, no space',async()=>{
  for(const length of [32,512]){
    clock=T0;const token='s'.repeat(length),h=host({FIELD_AUTH_RELAY_TOKEN:token});h.heartbeat();
    assert.equal((await start(h,'0412 345 678')).status,202,String(length));
    assert.ok((await claim(h,token)).json.job,'claimable with a '+length+' character token');
  }
});
await t('phone start is available with the flag, valid tokens and a paired codes:true heartbeat under 60 s old',async()=>{
  clock=T0;const h=host();h.heartbeat('paired',1,Math.floor(clock/1000)-59);
  const r=await start(h,'0412 345 678');assert.equal(r.status,202);assert.deepEqual(r.json,{sent:true});
});
await t('availability route POST /api/auth/options answers {whatsapp:boolean} and nothing else',async()=>{
  clock=T0;const h=host();
  let r=await post(h,'options',{});assert.equal(r.status,200);assert.deepEqual(r.json,{whatsapp:false});
  h.heartbeat();r=await post(h,'options',{});assert.deepEqual(r.json,{whatsapp:true});
  h.heartbeat('paired',0);assert.deepEqual((await post(h,'options',{})).json,{whatsapp:false});
  h.heartbeat();h.env.FIELD_AUTH_ENABLE_WHATSAPP='false';assert.deepEqual((await post(h,'options',{})).json,{whatsapp:false});
  h.env.FIELD_AUTH_ENABLE_WHATSAPP='true';clock+=61_000;assert.deepEqual((await post(h,'options',{})).json,{whatsapp:false});
  const g=await W.default.fetch(new Request('https://mitzvah.test/api/auth/options'),h.env,pending());assert.equal(g.status,405);
  assert.equal(h.n('SELECT count(*) n FROM account_challenges'),0);
});

// ---------------------------------------------------------------- queueing
await t('a known phone queues exactly one sealed job; an unknown phone queues none and looks identical',async()=>{
  clock=T0;const a=host(),b=host();a.heartbeat();b.heartbeat();
  const known=await startOk(a,'+61 412 345 678'),unknown=await startOk(b,'0499 999 999');
  assert.equal(shape(known),shape(unknown),'same reply, headers and database statements');
  assert.equal(jobs(a).length,1);assert.equal(jobs(b).length,0);
  const j=jobs(a)[0];
  assert.equal(j.status,'queued');assert.equal(j.claimed_at,null);assert.equal(j.expires_at,j.created_at+10*MIN);
  const challenge=a.sql.prepare('SELECT * FROM account_challenges').get();
  assert.equal(j.challenge_id,challenge.id);assert.equal(challenge.deliver,1);assert.equal(j.expires_at,challenge.expires_at);
  assert.match(j.sealed_phone,/^v1\./);assert.match(j.sealed_code,/^v1\./);
  assert.ok(!j.sealed_phone.includes('61412345678'));
  const dump=JSON.stringify(a.sql.prepare('SELECT * FROM account_challenges').all())+JSON.stringify(jobs(a).map(x=>({...x,sealed_phone:'',sealed_code:''})));
  assert.ok(!dump.includes('61412345678'),'no plain phone beside the sealed columns');
  const opened=await authOpen(a.env,j.sealed_code);assert.match(opened,new RegExp('^'+j.id+':[0-9]{6}$'),'sealed code is bound to the job id');
  assert.ok(!logs.some(l=>l.includes(opened.slice(-6))||l.includes('61412345678')),'nothing logged');
  assert.equal(fetchCalls,0,'no outbound email or fetch for a phone');
});
await t('site counters move only when a job is queued',async()=>{
  clock=T0;const a=host(),b=host(),c=host();[a,b,c].forEach(x=>x.heartbeat());
  await startOk(b,'0499 999 999');
  assert.deepEqual(sitebuckets(b),[],'unknown phone: no site counters');
  assert.equal(b.n("SELECT count(*) n FROM account_send_counts WHERE scope LIKE 'contact:%'"),2,'per-contact counters still move, as for a known contact');
  await startOk(a,'0412 345 678');
  assert.deepEqual(sitebuckets(a).map(x=>[x.scope,x.window,x.count]),[['site:all','day',1],['site:all','hour',1]]);
  // site hourly cap reached: still answers the same, queues nothing, moves nothing
  const bucket=Math.floor(clock/HOUR)*HOUR;
  c.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES('site:all','hour',?,60,?,?)").run(bucket,clock,bucket+2*HOUR);
  const refused=await startOk(c,'0412 345 678');assert.deepEqual(refused.json,{sent:true});
  assert.equal(jobs(c).length,0);assert.equal(c.n("SELECT count AS n FROM account_send_counts WHERE scope='site:all' AND window='hour'"),60);
  assert.equal(c.n("SELECT count(*) n FROM account_send_counts WHERE scope='site:all' AND window='day'"),0);
});
await t('an email start queues no job and still sends by email',async()=>{
  clock=T0;const h=host();h.heartbeat();const before=fetchCalls;
  await startOk(h,'alice@example.com');assert.equal(jobs(h).length,0);assert.equal(fetchCalls,before+1);
});

// ---------------------------------------------------------------- relay tokens
await t('claim-code needs FIELD_AUTH_RELAY_TOKEN: the reminder token is refused on claim-code and the reverse',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  const wrong=await claim(h,REMINDER_TOKEN);assert.equal(wrong.status,403);assert.equal(wrong.json.job,undefined);
  assert.equal(jobs(h)[0].status,'queued','a refused call claims nothing');
  for(const action of ['claim','heartbeat','events','result','validate']){
    const r=await relay(h,CODE_TOKEN,{action,state:'paired',engine:'GOWS',events:[]});assert.equal(r.status,403,action+' with the code token');
  }
  assert.equal((await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS'})).status,200,'reminder token still drives the reminder actions');
  assert.equal((await relay(h,'x'.repeat(40),{action:'claim-code'})).status,403);
  assert.equal((await relay(h,'',{action:'claim-code'})).status,403);
  assert.equal((await claim(h)).status,200);
});
await t('claim-code fails closed when the code token is short, reused or missing',async()=>{
  for(const extra of [{FIELD_AUTH_RELAY_TOKEN:'z'.repeat(31)},{FIELD_AUTH_RELAY_TOKEN:SECRET},{FIELD_AUTH_RELAY_TOKEN:REMINDER_TOKEN},{FIELD_AUTH_RELAY_TOKEN:CODE_TOKEN,FIELD_JOBS_TOKEN:CODE_TOKEN},{FIELD_AUTH_RELAY_TOKEN:undefined}]){
    clock=T0;const h=host(extra);h.heartbeat();
    h.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at,deliver) VALUES('c1','signin','phone','x','m1','b','c',?,?,1)").run(clock,clock+10*MIN);
    const tok=extra.FIELD_AUTH_RELAY_TOKEN??CODE_TOKEN;
    const r=await claim(h,tok);assert.equal(r.status,403,JSON.stringify(Object.keys(extra))+r.text);assert.equal(r.json.job,undefined);
    const reminderOnClaim=await claim(h,REMINDER_TOKEN);assert.equal(reminderOnClaim.status,403);
  }
});
await t('claim-code with the flag off returns no job',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');h.env.FIELD_AUTH_ENABLE_WHATSAPP=undefined;
  const r=await claim(h);assert.equal(r.status,200);assert.deepEqual(r.json,{job:null});assert.equal(jobs(h)[0].status,'queued');
});

// ---------------------------------------------------------------- claim
await t('claim returns {id,phone,code} once, erases the sealed values, and the code signs in',async()=>{
  clock=T0;const h=host();h.heartbeat();const s=await startOk(h,'0412 345 678');
  const cookie=s.setCookies[0].split(';')[0];
  const before=jobs(h)[0];
  const r=await claim(h);assert.equal(r.status,200);
  assert.deepEqual(Object.keys(r.json.job).sort(),['code','id','phone']);
  assert.equal(r.json.job.id,before.id);assert.equal(r.json.job.phone,'61412345678');assert.match(r.json.job.code,/^[0-9]{6}$/);
  const after=jobs(h)[0];
  assert.equal(after.status,'claimed');assert.equal(after.sealed_phone,null);assert.equal(after.sealed_code,null);assert.equal(after.claimed_at,clock);
  // The payload fields themselves, not the whole serialised row: the retained claim time can contain the six digits by chance.
  const stored=h.sql.prepare('SELECT * FROM account_code_jobs').get();for(const col of ['sealed_phone','sealed_code'])assert.equal(stored[col],null,col+' erased');
  assert.ok(!stored.status.includes(r.json.job.code)&&!(stored.sealed_phone??'').includes(r.json.job.code)&&!(stored.sealed_code??'').includes(r.json.job.code));
  assert.deepEqual((await claim(h)).json,{job:null},'second claim finds nothing');
  const v=await post(h,'verify',{code:r.json.job.code},cookie);assert.equal(v.status,200);assert.deepEqual(v.json,{signedIn:true});
});
await t('two simultaneous claims: exactly one gets the job',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  const [x,y]=await Promise.all([claim(h),claim(h)]);
  assert.equal([x,y].filter(r=>r.json.job).length,1);
});
await t('jobs are claimed oldest first, one per call',async()=>{
  clock=T0;const h=host();h.heartbeat();
  await startOk(h,'0412 345 678');clock+=1000;await startOk(h,'0422 222 222');clock+=1000;await startOk(h,'0433 333 333');
  const seen=[];for(let i=0;i<4;i++)seen.push((await claim(h)).json.job?.phone??null);
  assert.deepEqual(seen,['61412345678','61422222222','61433333333',null]);
});
await t('an expired challenge is never returned, even by a relay that was down; its job is erased',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  clock=T0+10*MIN;assert.deepEqual((await claim(h)).json,{job:null});
  const j=jobs(h)[0];assert.equal(j.status,'expired');assert.equal(j.sealed_phone,null);assert.equal(j.sealed_code,null);
  clock=T0;const g=host();g.heartbeat();await startOk(g,'0412 345 678');clock=T0+10*MIN-1;
  assert.ok((await claim(g)).json.job,'one millisecond before expiry it is still returned');
});
await t('a used, verified or exhausted challenge is never returned',async()=>{
  for(const [name,change] of [['used',"used_at=1"],['verified',"verified_at=1"],['exhausted',"attempts=5"]]){
    clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
    h.sql.prepare('UPDATE account_challenges SET '+change).run();
    assert.deepEqual((await claim(h)).json,{job:null},name);
    const j=jobs(h)[0];assert.equal(j.status,'expired',name);assert.equal(j.sealed_code,null,name);
  }
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');h.sql.prepare('UPDATE account_challenges SET attempts=4').run();
  assert.ok((await claim(h)).json.job,'four attempts used is still live');
});
await t('a challenge whose contact is no longer a verified contact of the member is never returned',async()=>{
  const cases=[
    ['contact removed',h=>h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m1' AND kind='phone'").run()],
    ['contact unverified',h=>h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE member_id='m1' AND kind='phone'").run()],
    ['contact re-verified after the challenge',h=>h.sql.prepare("UPDATE account_contacts SET verified_at=? WHERE member_id='m1' AND kind='phone'").run(clock+1)],
    ['contact replaced by another number',h=>h.sql.prepare("UPDATE account_contacts SET value='61455555555' WHERE member_id='m1' AND kind='phone'").run()],
    ['phone moved to another member',h=>{h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m1' AND kind='phone'").run();h.contact('m2','phone','61412345678')}],
  ];
  for(const [name,change] of cases){
    clock=T0;const h=host();h.heartbeat();h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m2'").run();await startOk(h,'0412 345 678');
    change(h);const r=await claim(h);assert.deepEqual(r.json,{job:null},name);
    const j=jobs(h)[0];assert.equal(j.status,'expired',name);assert.equal(j.sealed_phone,null,name);assert.equal(j.sealed_code,null,name);
  }
});
await t('an ineligible old job does not hold up a newer eligible one',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');clock+=2000;await startOk(h,'0422 222 222');
  h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m1' AND kind='phone'").run();
  assert.equal((await claim(h)).json.job.phone,'61422222222');
});
await t('an invite challenge (no member) is returned',async()=>{
  clock=T0;const h=host();h.heartbeat();
  const token='t'.repeat(43);
  const hash=Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
  h.sql.prepare("INSERT INTO crew_invites(id,token_hash,phone,name,role,position_id,status,created_by,created_at,expires_at) VALUES('i1',?,?,'', 'driver','driver','pending','admin',?,?)").run(hash,'61466666666',new Date(T0).toISOString(),new Date(T0+DAY).toISOString());
  await startOk(h,'0466 666 666',{inviteToken:token});
  assert.equal(h.n('SELECT count(*) n FROM account_code_jobs'),1);
  const r=await claim(h);assert.equal(r.json.job.phone,'61466666666');
});
// The invitation, not only the challenge, must still be open when the relay claims: a code for an invitation nobody can accept is never sent.
await t('an invite challenge is not returned once its invitation expired, was revoked or was used, even while the challenge is live; a race at the claim is refused too',async()=>{
  const token='t'.repeat(43),hash=Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
  const make=async()=>{
    clock=T0;const h=host();h.heartbeat();
    h.sql.prepare("INSERT INTO crew_invites(id,token_hash,phone,name,role,position_id,status,created_by,created_at,expires_at) VALUES('i1',?,?,'', 'driver','driver','pending','admin',?,?)").run(hash,'61466666666',new Date(T0).toISOString(),new Date(T0+5*MIN).toISOString());
    await startOk(h,'0466 666 666',{inviteToken:token});assert.equal(h.n('SELECT count(*) n FROM account_code_jobs'),1);
    return h;
  };
  const cases=[
    ['expired by the clock',h=>{clock=T0+5*MIN}],
    ['marked expired',h=>h.sql.prepare("UPDATE crew_invites SET status='expired'").run()],
    ['revoked',h=>h.sql.prepare("UPDATE crew_invites SET status='revoked'").run()],
    ['accepted',h=>h.sql.prepare("UPDATE crew_invites SET status='accepted'").run()],
    ['deleted',h=>{h.sql.exec('PRAGMA foreign_keys=OFF');h.sql.prepare("DELETE FROM crew_invites").run()}]
  ];
  for(const [name,change] of cases){
    const h=await make();change(h);assert.ok(clock<T0+10*MIN,'the challenge itself is still live');
    assert.deepEqual((await claim(h)).json,{job:null},name);
    const j=jobs(h)[0];assert.equal(j.status,'expired',name);assert.equal(j.sealed_phone,null,name);assert.equal(j.sealed_code,null,name);
  }
  // control: one millisecond before the invitation ends it is still returned
  let h=await make();clock=T0+5*MIN-1;assert.ok((await claim(h)).json.job,'open invitation');
  // the invitation closes between the read and the write
  for(const [name,change] of [['expired','2000-01-01T00:00:00.000Z'],['revoked',null]]){
    h=await make();h.beforeClaim=()=>name==='revoked'?h.sql.prepare("UPDATE crew_invites SET status='revoked'").run():h.sql.prepare('UPDATE crew_invites SET expires_at=?').run(change);
    assert.deepEqual((await claim(h)).json,{job:null},name);assert.equal(jobs(h)[0].sealed_code,null,name);
  }
});
await t('a sealed value moved to another job, or tampered with, is never returned',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');clock+=2*MIN;h.heartbeat();await startOk(h,'0422 222 222');
  const [a,b]=jobs(h);
  h.sql.prepare('UPDATE account_code_jobs SET sealed_code=? WHERE id=?').run(b.sealed_code,a.id); // a's phone with b's code
  const r=await claim(h);assert.equal(r.json.job?.phone,'61422222222','job a is skipped, b is returned');
  const row=jobs(h).find(j=>j.id===a.id);assert.equal(row.status,'expired');assert.equal(row.sealed_code,null);
  clock=T0;const g=host();g.heartbeat();await startOk(g,'0412 345 678');
  g.sql.prepare("UPDATE account_code_jobs SET sealed_phone='v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAA'").run();
  assert.deepEqual((await claim(g)).json,{job:null});
});

// The claim is a SELECT, then sealed-value checks, then one conditional UPDATE. The world can change between the two
// statements; only the EXISTS guard inside the UPDATE stops a code going out for a challenge that is no longer live.
async function signedInCookie(h){
  const s=await startOk(h,'0412 345 678'),cookie=s.setCookies[0].split(';')[0];
  const job=(await claim(h)).json.job;
  const v=await post(h,'verify',{code:job.code},cookie);assert.equal(v.status,200);
  return v.setCookies.map(c=>c.split(';')[0]).find(c=>c.startsWith('__Host-mt_session='));
}
await t('the claim UPDATE re-checks the world: a change between its SELECT and UPDATE still blocks the code',async()=>{
  const cases=[
    ['control: nothing changes',null,true],
    ['member revoked',h=>h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m1'").run(),false],
    ['challenge used',h=>h.sql.prepare('UPDATE account_challenges SET used_at=?').run(clock),false],
    ['challenge verified',h=>h.sql.prepare('UPDATE account_challenges SET verified_at=?').run(clock),false],
    ['challenge exhausted',h=>h.sql.prepare('UPDATE account_challenges SET attempts=5').run(),false],
    ['challenge expired',h=>h.sql.prepare('UPDATE account_challenges SET expires_at=?').run(clock),false],
    ['phone contact removed',h=>h.sql.prepare("DELETE FROM account_contacts WHERE member_id='m1' AND kind='phone'").run(),false],
    ['phone contact unverified',h=>h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE member_id='m1' AND kind='phone'").run(),false],
  ];
  for(const [name,change,delivered] of cases){
    clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
    let ran=false;h.beforeClaim=()=>{ran=true;if(change)change(h)};
    const r=await claim(h);assert.ok(ran,name+': the hook ran between SELECT and UPDATE');
    if(delivered){assert.ok(r.json.job,name);continue}
    assert.deepEqual(r.json,{job:null},name);
    const j=jobs(h)[0];assert.equal(j.status,'expired',name);assert.equal(j.sealed_phone,null,name);assert.equal(j.sealed_code,null,name);
  }
});
await t('the claim UPDATE re-checks the session of an extra-check code: a session that ends between SELECT and UPDATE blocks it',async()=>{
  for(const [name,change,delivered] of [
    ['control: session stays',null,true],
    ['session signed out',h=>h.sql.prepare('DELETE FROM account_sessions').run(),false],
    ['session expired',h=>h.sql.prepare('UPDATE account_sessions SET expires_at=?').run(clock),false],
    ['session idle too long',h=>h.sql.prepare('UPDATE account_sessions SET last_used_at=?').run(clock-31*DAY),false],
  ]){
    clock=T0;const h=host();h.heartbeat();const cookie=await signedInCookie(h);
    h.sql.prepare("UPDATE account_sessions SET signed_in_kind='email'").run(); // so the extra check goes to the phone
    clock+=2*MIN;h.heartbeat();
    const c=await post(h,'check/start',{},cookie);assert.equal(c.status,202,c.text);assert.equal(c.json.kind,'phone');
    assert.equal(h.n("SELECT count(*) n FROM account_code_jobs WHERE status='queued'"),1,name);
    let ran=false;h.beforeClaim=()=>{ran=true;if(change)change(h)};
    const r=await claim(h);assert.ok(ran,name);
    if(delivered){assert.ok(r.json.job,name);continue}
    assert.deepEqual(r.json,{job:null},name);
    assert.equal(h.n("SELECT count(*) n FROM account_code_jobs j JOIN account_challenges c ON c.id=j.challenge_id WHERE c.purpose='check' AND j.status='claimed'"),0,name);
  }
});

await t('the claim UPDATE re-checks the contact rules: phone taken by another member, contact link and contact-with-session',async()=>{
  const sha=async x=>Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(x))).toString('hex');
  const NEW='61455555555';
  // A signed-in member adds a new phone: purpose contact with a session.
  const withSession=async name=>{
    clock=T0;const h=host();h.heartbeat();const cookie=await signedInCookie(h);clock+=2*MIN;h.heartbeat();h.sql.prepare('UPDATE account_sessions SET checked_at=?').run(clock); // a recent check, as adding a contact needs
    const c=await post(h,'../account/contacts',{kind:'phone',value:'0455 555 555'},cookie);assert.equal(c.status,202,name+' '+c.text);
    assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE purpose='contact' AND session_id IS NOT NULL"),1,name);
    return h;
  };
  // A contact link (no session): an unverified phone with a live link, started from the link.
  const withLink=async name=>{
    clock=T0;const h=host();h.heartbeat();const token='l'.repeat(43);
    h.sql.prepare("UPDATE account_contacts SET value=?,verified_at=NULL,link_hash=?,link_expires_at=? WHERE member_id='m2' AND kind='phone'").run(NEW,await sha(token),T0+DAY);
    const c=await post(h,'contact-link/start',{token,contact:'0455 555 555'});assert.equal(c.status,202,name+' '+c.text);
    assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE purpose='contact' AND session_id IS NULL"),1,name);
    return h;
  };
  const groups=[
    ['contact with session',withSession,[
      ['control: nothing changes',null,true],
      ['phone taken by another member',h=>h.sql.prepare("UPDATE account_contacts SET value=? WHERE member_id='m3' AND kind='phone'").run(NEW),false],
      ['session signed out',h=>h.sql.prepare('DELETE FROM account_sessions').run(),false],
      ['session expired',h=>h.sql.prepare('UPDATE account_sessions SET expires_at=?').run(clock),false],
      ['member revoked',h=>h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m1'").run(),false],
    ]],
    ['contact link',withLink,[
      ['control: nothing changes',null,true],
      ['link used up',h=>h.sql.prepare("UPDATE account_contacts SET link_hash=NULL,link_expires_at=NULL WHERE member_id='m2' AND kind='phone'").run(),false],
      ['link expired',h=>h.sql.prepare("UPDATE account_contacts SET link_expires_at=? WHERE member_id='m2' AND kind='phone'").run(clock),false],
      ['contact verified meanwhile',h=>h.sql.prepare("UPDATE account_contacts SET verified_at=? WHERE member_id='m2' AND kind='phone'").run(clock),false],
      ['contact replaced after the challenge',h=>h.sql.prepare("UPDATE account_contacts SET created_at=? WHERE member_id='m2' AND kind='phone'").run(clock+1),false],
      ['member revoked',h=>h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id='m2'").run(),false],
    ]],
  ];
  for(const [group,make,cases] of groups)for(const [name,change,delivered] of cases){
    const label=group+': '+name;const h=await make(label);
    let ran=false;h.beforeClaim=()=>{ran=true;if(change)change(h)};
    // The sign-in job (already used) is erased by the sweep; the contact job is the one claimed here.
    const r=await claim(h);assert.ok(ran,label+': the hook ran between SELECT and UPDATE');
    if(delivered){assert.equal(r.json.job?.phone,NEW,label);continue}
    assert.deepEqual(r.json,{job:null},label);
    assert.equal(h.n("SELECT count(*) n FROM account_code_jobs j JOIN account_challenges c ON c.id=j.challenge_id WHERE c.purpose='contact' AND j.status='claimed'"),0,label);
  }
});

// ---------------------------------------------------------------- heartbeat
await t('heartbeat accepts optional codes:boolean, stores it, and old heartbeats still work',async()=>{
  clock=T0;const h=host();
  const old=await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS'});assert.equal(old.status,200);assert.deepEqual(old.json,{recorded:true});
  assert.equal(h.n('SELECT codes n FROM field_wa_heartbeat'),0);
  clock+=10_000;
  const on=await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:true});assert.deepEqual(on.json,{recorded:true},'a change is recorded after 5 s');
  assert.equal(h.n('SELECT codes n FROM field_wa_heartbeat'),1);
  clock+=10_000;assert.deepEqual((await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:false})).json,{recorded:true});
  assert.equal(h.n('SELECT codes n FROM field_wa_heartbeat'),0);
  for(const bad of [1,'true',null,{},[]]){clock+=40_000;const r=await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:bad});assert.equal(r.status,400,JSON.stringify(bad))}
  assert.ok(h.sql.prepare("SELECT 1 FROM pragma_table_info('field_wa_heartbeat') WHERE name='codes'").get());
  assert.throws(()=>h.sql.prepare("UPDATE field_wa_heartbeat SET codes=2").run(),/constraint/i);
});
await t('the last good check-in is kept through bad ones',async()=>{
  clock=T0;const h=host(),at=()=>h.n('SELECT good_at n FROM field_wa_heartbeat'),say=(state,codes)=>relay(h,REMINDER_TOKEN,{action:'heartbeat',state,engine:state==='paired'?'GOWS':null,...(codes===undefined?{}:{codes})});
  const now=()=>Math.floor(clock/1000);
  await say('unpaired',true);assert.equal(at(),null);
  clock+=30_000;await say('paired');assert.equal(at(),null,'codes not reported');
  clock+=30_000;await say('paired',true);const good=now();assert.equal(at(),good);
  for(const [state,codes] of [['paired',false],['unpaired',true],['unavailable',undefined],['paired',undefined]]){clock+=30_000;await say(state,codes);assert.equal(h.n('SELECT seen_at n FROM field_wa_heartbeat'),now());assert.equal(at(),good,state+codes)}
  clock+=30_000;await say('paired',true);assert.equal(at(),now());
});
await t('bad check-ins every second cannot hide the good ones: no outage after 700 s, and a bad one never moves the last good time',async()=>{
  clock=T0;const h=host(),say=(state,codes)=>relay(h,REMINDER_TOKEN,{action:'heartbeat',state,engine:state==='paired'?'GOWS':null,codes}),at=()=>h.n('SELECT good_at n FROM field_wa_heartbeat');
  await say('paired',true);assert.equal(at(),Math.floor(clock/1000));let seen=[];
  for(let s=1;s<=700;s++){
    clock+=1000;const before=at(),bad=s%2?['paired',false]:['unavailable',false];
    assert.equal((await say(...bad)).status,200);assert.equal(at(),before,'a bad check-in at '+s+' s');
    if(s%30===0){await say('paired',true);seen.push(at()===Math.floor(clock/1000));assert.equal((await say(...bad)).status,200)}
  }
  assert.deepEqual([...new Set(seen)],[true],'every good check-in is kept');
  assert.ok(Math.floor(clock/1000)-at()<600,'not out');
  // its own throttle: 30 s; a bad first row has no good time, and the next good one is kept at once
  const last=at();clock+=5000;await say('paired',true);assert.equal(at(),last);clock+=25000;await say('paired',true);assert.equal(at(),Math.floor(clock/1000));
  const f=host();await relay(f,REMINDER_TOKEN,{action:'heartbeat',state:'unpaired',engine:null});assert.equal(f.n('SELECT good_at n FROM field_wa_heartbeat'),null);
  clock+=1000;await relay(f,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:true});assert.equal(f.n('SELECT good_at n FROM field_wa_heartbeat'),Math.floor(clock/1000));assert.equal(f.n("SELECT state='unpaired' n FROM field_wa_heartbeat"),1,'the state columns keep their own throttle');
});
await t('a heartbeat through the relay makes phone start available, and 60 s later it is not',async()=>{
  clock=T0;const h=host();
  assert.equal((await start(h,'0412 345 678')).status,503);
  await relay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:true});
  assert.equal((await start(h,'0412 345 678')).status,202);
  clock+=60_000;nextMinute();assert.equal((await start(h,'0422 222 222')).status,503);
});

// ---------------------------------------------------------------- machine Worker (dist/wa-relay)
// The relay talks to a separate bundle that now carries auth.mjs. Env it needs: DB, FIELD_WA_RELAY_ORIGIN,
// FIELD_WA_RELAY_TOKEN (+ the reminder switches), FIELD_AUTH_SECRET, FIELD_AUTH_RELAY_TOKEN, FIELD_AUTH_ENABLE_WHATSAPP.
await import(pathToFileURL(resolve('scripts/build-wa-relay.mjs')));
const M=(await import(pathToFileURL(resolve('dist/wa-relay/index.mjs')))).default;
const ORIGIN='https://relay.invalid';
const mfetch=(h,path,{method='POST',token,body,headers={}}={})=>M.fetch(new Request(ORIGIN+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},body:method==='GET'?undefined:JSON.stringify(body??{})}),{...h.env,FIELD_WA_RELAY_ORIGIN:ORIGIN});
const mrelay=async(h,token,body)=>{const r=await mfetch(h,'/api/linked-device/relay',{token,body});const text=await r.text();let json=null;try{json=JSON.parse(text)}catch{}return{status:r.status,text,json}};
await t('machine Worker: no sign-in, session, invite or account route is reachable, only the relay path',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  const rows=()=>JSON.stringify(['account_challenges','account_sessions','account_code_jobs','account_contacts','account_send_counts','crew_invites'].map(x=>h.n('SELECT count(*) n FROM '+x)));
  const before=rows();h.log.length=0;
  for(const path of ['/api/auth/start','/api/auth/verify','/api/auth/options','/api/auth/sign-out','/api/auth/sign-out-everywhere','/api/auth','/api/invites','/api/invites/x','/api/account','/api/account/positions','/api/field/whatsapp','/join','/','/api/linked-device/relay/x','/api/linked-device'])
    for(const token of [undefined,CODE_TOKEN,REMINDER_TOKEN])for(const method of ['POST','GET']){
      const r=await mfetch(h,path,{method,token,body:{contact:'0412 345 678',code:'123456'},headers:{Cookie:'__Host-mt_session='+'a'.repeat(43)}});
      assert.equal(r.status,404,method+' '+path);
    }
  assert.equal(rows(),before);assert.equal(h.log.length,0,'not even a database read');
  const browser=await mfetch(h,'/api/linked-device/relay',{token:CODE_TOKEN,headers:{Origin:ORIGIN},body:{action:'claim-code'}});
  assert.equal(browser.status,403,'browser-origin requests are refused');
  // the refusal says why, so a hosted relay can tell an added Origin header from a wrong token; it reveals nothing secret
  assert.deepEqual(await browser.json(),{error:'origin_refused'});
  assert.deepEqual((await mrelay(h,'x'.repeat(CODE_TOKEN.length),{action:'claim-code'})).json,{error:'unauthorised_relay'});
  // a request for another origin never reaches the Worker code
  const wrongOrigin=await M.fetch(new Request('https://mitzvah.test/api/linked-device/relay',{method:'POST',headers:{Authorization:'Bearer '+CODE_TOKEN},body:'{"action":"claim-code"}'}),{...h.env,FIELD_WA_RELAY_ORIGIN:ORIGIN});assert.equal(wrongOrigin.status,404);
});
await t('machine Worker: claim-code works with its own token; reminder token cannot claim codes',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  assert.equal((await mrelay(h,REMINDER_TOKEN,{action:'claim-code'})).status,403);
  const ok=await mrelay(h,CODE_TOKEN,{action:'claim-code'});assert.equal(ok.status,200);assert.equal(ok.json.job.phone,'61412345678');
  assert.deepEqual((await mrelay(h,CODE_TOKEN,{action:'claim-code'})).json,{job:null});
});
await t('machine Worker: with FIELD_AUTH_SECRET missing claim-code fails closed while reminders still work',async()=>{
  clock=T0;const h=host();h.heartbeat();await startOk(h,'0412 345 678');
  h.env.FIELD_AUTH_SECRET=undefined;
  for(const token of [CODE_TOKEN,REMINDER_TOKEN]){const r=await mrelay(h,token,{action:'claim-code'});assert.equal(r.status,403);assert.equal(r.json.job,undefined)}
  assert.equal(jobs(h)[0].status,'queued');
  const hb=await mrelay(h,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS'});assert.equal(hb.status,200);
  assert.equal((await mrelay(h,REMINDER_TOKEN,{action:'events',events:[]})).status,200);
  assert.deepEqual((await mrelay(h,REMINDER_TOKEN,{action:'claim'})).json,{job:null},'reminder claim unchanged');
});
await t('claim-code refusals cannot be used to guess the token: wrong token, bad config and disabled feature answer alike, and no time is supplied by the relay',async()=>{
  clock=T0;const h=host();h.heartbeat();
  const wrong=await claim(h,'x'.repeat(CODE_TOKEN.length));
  const nearly=await claim(h,CODE_TOKEN.slice(0,-1)+'!');
  const flagOffWrong=(h.env.FIELD_AUTH_ENABLE_WHATSAPP=undefined,await claim(h,'y'.repeat(40)));
  h.env.FIELD_AUTH_ENABLE_WHATSAPP='true';
  const badConfig=host({FIELD_AUTH_RELAY_TOKEN:'z'.repeat(31)});const badCfg=await claim(badConfig,'z'.repeat(31));
  const noToken=await relay(h,'',{action:'claim-code'});
  for(const r of [wrong,nearly,flagOffWrong,badCfg,noToken]){assert.equal(r.status,403);assert.equal(r.text,wrong.text)}
  // the only 200 for claim-code is the correct token, whether or not the feature is on (the token is checked first)
  h.env.FIELD_AUTH_ENABLE_WHATSAPP=undefined;assert.equal((await claim(h,CODE_TOKEN)).status,200);
  // comparison is by SHA-256 of both sides, then a full-length compare
  assert.match(read('worker/auth.mjs','utf8'),/authSha256Hex\(env\.FIELD_AUTH_RELAY_TOKEN\), authSha256Hex\(provided\[1\]\)[\s\S]{0,80}authEqual\(left, right\)/);
  // freshness is judged on the Worker's clock: the relay cannot send a time, and an old row ages out
  clock=T0;const f=host();
  for(const bad of [{seen_at:Math.floor(T0/1000)+9999},{seenAt:1},{now:1}])assert.equal((await relay(f,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:true,...bad})).status,400);
  await relay(f,REMINDER_TOKEN,{action:'heartbeat',state:'paired',engine:'GOWS',codes:true});
  assert.equal(f.n('SELECT seen_at n FROM field_wa_heartbeat'),Math.floor(clock/1000));
  assert.deepEqual((await post(f,'options',{})).json,{whatsapp:true});
  clock+=59_000;assert.deepEqual((await post(f,'options',{})).json,{whatsapp:true});
  clock+=1_000;assert.deepEqual((await post(f,'options',{})).json,{whatsapp:false});
});

// ---------------------------------------------------------------- hygiene
await t('Worker code never logs a code, and the build includes the new names with the auth prefix',async()=>{
  // Node's own runtime warnings carry the process id, which can be six digits; they are not Worker logs.
  assert.ok(!logs.filter(l=>!l.startsWith('(node:')).some(l=>/\b[0-9]{6}\b/.test(l)));
  for(const m of read('worker/auth.mjs','utf8').matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm))assert.ok(m[1].startsWith('auth'),m[1]);
});

Date.now=realNow;globalThis.fetch=realFetch;
process.stdout.write('auth-whatsapp: '+checks+' checks passed\n');
