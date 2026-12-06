// Run from the project root with Node 24. No provider connections or handset location reads.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {memberCookie} from '../../qa-support/session-fixture.mjs';

const scratch=await mkdtemp(join(tmpdir(),'field-notices-')), sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
for(const name of (await readdir('drizzle')).filter(n=>n.endsWith('.sql')).sort()) sql.exec(await readFile('drizzle/'+name,'utf8'));
function statement(query,params=[]) {
  return {bind:(...a)=>statement(query,a),first:()=>sql.prepare(query).get(...params)||null,
    all:()=>({results:sql.prepare(query).all(...params)}),run:()=>sql.prepare(query).run(...params)};
}
const DB={prepare:statement,batch:async rows=>{sql.exec('BEGIN');try{const results=rows.map(s=>s.all());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
const env={DB,FIELD_TIME_ZONE:'UTC'};
try {
  const {default: worker} = await import(pathToFileURL(resolve('dist/server/index.js')));
  const jobsToken = crypto.randomUUID();
  const jobsEnv = {...env, FIELD_JOBS_TOKEN: jobsToken};
  const dispatch = (token, bindings = jobsEnv) => worker.fetch(new Request('https://pilot.invalid/api/v1/jobs/tick', {
    method: 'POST', headers: token ? {Authorization: 'Bearer '+token} : {}
  }), bindings);
  assert.equal((await dispatch()).status, 403);
  assert.equal((await dispatch('incorrect')).status, 403);
  const dispatchResponse = await dispatch(jobsToken);
  assert.equal(dispatchResponse.status, 200);
  assert.deepEqual((await dispatchResponse.json()).jobs, {reminders:'ok', messaging:'ok', archive:'ok', signin:'ok', recovery:'ok'});
  const failedJobs = await dispatch(jobsToken, {...jobsEnv, DB:{prepare(){throw Error('test DB unavailable');}}});
  assert.equal(failedJobs.status, 503);
  const failedBody = (await failedJobs.json()).jobs;
  assert.equal(failedBody.reminders, 'failed');
  assert.equal(failedBody.signin, 'failed');
  let scheduledRun;
  await worker.scheduled({}, jobsEnv, {waitUntil(job){scheduledRun = job;}});
  assert.ok(scheduledRun instanceof Promise);
  await scheduledRun;
  console.log('PASS built Worker scheduler, credential gates and per-job failure response');
  const files=['auth','api','members','positions','community','field-roster','field-status','field-whatsapp-relay','field-whatsapp'];
  const assembled=(await Promise.all(files.map(n=>readFile('worker/'+n+'.mjs','utf8')))).join('\n');
  const entry=join(scratch,'api.mjs');await writeFile(entry,assembled+'\nexport {fieldStatusInstant};');
  const {fieldStatusInstant,fieldStatusRequest,fieldStatusTick,fieldWhatsAppRequest,fieldWhatsAppTick}=await import(pathToFileURL(entry));
  assert.equal(new Date(fieldStatusInstant('2026-12-03','09:00','Australia/Melbourne')).toISOString(),'2026-12-02T22:00:00.000Z');
  assert.equal(fieldStatusInstant('2026-10-04','02:30','Australia/Melbourne').toString(),'NaN');
  const person=(id,role)=>sql.prepare('INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,?,?)')
    .run(id,id,id,id+'@example.invalid','active',role);
  person('admin','admin');person('org','organiser');person('dan','driver');person('alt','driver');person('men','bochur');person('standby','bochur');
  const today=new Date().toISOString().slice(0,10), iso=new Date().toISOString(), now=Date.now();
  sql.prepare("INSERT INTO field_tanks VALUES('tank','Caulfield test',5,8,'org')").run();
  function shift(id,driver) {sql.prepare(`INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to)
    VALUES(?,'tank',?,'accepted',?,'00:00','23:59','Depot','Park','Depot')`).run(id,driver,today);}
  shift('s','dan');
  sql.exec("INSERT INTO field_crew VALUES('s','men','ride','accepted'),('s','standby','meet','standby')");
  const args=async(actor,body)=>({method:body?'POST':'GET',headers:{...(actor?{cookie:await memberCookie(sql,actor)}:{}),'content-type':'application/json',origin:'https://review.invalid'},
    body:body?JSON.stringify(body):undefined});
  const call=async(path,actor,body)=>(path==='/api/field/whatsapp'?fieldWhatsAppRequest:fieldStatusRequest)(
    new Request('https://review.invalid'+path,await args(actor,body)),env);
  const route='/api/field/status/s',rem='/api/field/reminders',wa='/api/field/whatsapp';
  assert.equal((await call(route,'standby')).status,403);
  assert.equal((await call(route,'alt')).status,404);
  assert.equal((await call(route,'men',{action:'consent'})).status,403);
  assert.equal((await call(route,'dan',{action:'consent'})).status,409);
  const report={action:'checkin',status:'help',eventId:'one-event-id',place:'Depot',driveMinutes:8};
  assert.equal((await call(route,'men',report)).status,200);
  assert.equal((await call(route,'men',report)).status,200);
  const manager=(await (await call(rem,'org')).json()).personal.filter(r=>r.kind==='help');
  assert.equal(manager.length,1);assert.equal((await call(rem,'men',{action:'ack',id:manager[0].id})).status,404);
  assert.equal((await call(rem,'org',{action:'ack',id:manager[0].id})).status,200);
  assert.equal((await (await call(route,'dan')).json()).checks[0].driveMinutes,8);
  sql.prepare("INSERT INTO field_media(id,kind,owner_id,shift_id,mime,bytes,sha256,created_at) VALUES('clip','walkaround','dan','s','video/mp4',512,'hash',?)").run(iso);
  sql.prepare(`INSERT INTO field_custody(shift_id,tank_id,driver_id,driver_name,received_at,mode,inspection_shift_id,inspection_driver_name,
    inspection_recorded_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256,stock_snapshot)
    VALUES('s','tank','dan','Daniel',?,'inspect','s','Daniel',?,?,'sample',100,'full','clip','hash','[]')`).run(iso,iso,iso);
  const consent=(await (await call(route,'dan',{action:'consent'})).json()).consentId;assert.ok(consent);
  const fix={action:'location',consentId:consent,latitude:0,longitude:0,accuracy:40,observedAt:now};
  assert.equal((await call(route,'dan',fix)).status,200);
  assert.equal((await (await call(route,'org')).json()).location.latitude,0);
  assert.equal((await (await call(route,'men')).json()).location,null);
  await call(route,'dan',{action:'stop'});assert.equal((await call(route,'dan',fix)).status,409);
  await call(route,'dan',{action:'consent'});await fieldStatusTick(env,now+86400000);
  assert.equal((await (await call(route,'org')).json()).location,null);
  await call(route,'dan',{action:'consent'});sql.prepare("UPDATE field_custody SET released_at=? WHERE shift_id='s'").run(iso);
  assert.equal((await (await call(route,'org')).json()).location,null);
  shift('replacement','dan');
  sql.exec("UPDATE field_shifts SET driver_id='alt' WHERE id='replacement'");
  const old=await (await call(rem,'dan')).json(), fresh=await (await call(rem,'alt')).json();
  assert.ok(old.personal.some(r=>r.kind==='removed'&&r.shiftId==='replacement'));
  assert.ok(!old.personal.some(r=>r.kind==='assignment'&&r.shiftId==='replacement'));
  assert.ok(fresh.personal.some(r=>r.kind==='assignment'&&r.shiftId==='replacement'));
  assert.equal((await fieldWhatsAppTick(env)).enabled,false);
  const number='12025550101', orgNumber='12025550102', relayToken='synthetic-local-relay-token-for-unit-tests-only';
  Object.assign(env,{FIELD_WA_ENABLE_SEND:'true',FIELD_WA_BUSINESS_NUMBER:'12025550100',FIELD_WA_APPROVED_NUMBERS:[number,orgNumber].join(','),FIELD_WA_RELAY_TOKEN:relayToken});
  assert.equal((await call(wa,'men',{action:'pair',phone:number,consent:false})).status,400);
  assert.equal((await call(wa,'men',{action:'pair',phone:'12025550103',consent:true})).status,403);
  assert.equal((await call(wa,'men',{action:'pair',phone:'1202555O101',consent:true})).status,400); // letters are never stripped
  // Give the existing assignments an unmistakably pre-consent time, even on fast CI.
  sql.prepare("UPDATE field_reminders SET created_at=unixepoch()-120 WHERE kind='assignment'").run();
  const pair=await (await call(wa,'men',{action:'pair',phone:'+1 (202) 555-0101',consent:true})).json();
  await import(pathToFileURL(resolve('scripts/build-wa-relay.mjs')));
  const relayFile=resolve('dist/wa-relay/index.mjs'),relayOrigin='https://relay.invalid';
  const machine=(await import(pathToFileURL(relayFile))).default;
  const machineEnv={...env,FIELD_WA_RELAY_ORIGIN:relayOrigin};
  const machineURL=relayOrigin+'/api/linked-device/relay';
  const send=async(body,extra={})=>machine.fetch(new Request(machineURL,{method:'POST',headers:{'Content-Type':'application/json',
    Authorization:'Bearer '+relayToken,...extra},body:JSON.stringify(body)}),machineEnv);
  const relay=async(body)=>{const resp=await send(body);const data=await resp.json();assert.equal(resp.status,200,JSON.stringify(data));return data;};
  for(const path of ['/','/home/admin','/api/field/whatsapp','/visit/123','/api/media','/api/field/roster','/api/field/reminders'])
    assert.equal((await machine.fetch(new Request(relayOrigin+path),machineEnv)).status,404);
  assert.equal((await send({action:'claim'},{Origin:relayOrigin})).status,403);
  assert.equal((await send({action:'claim'},{Authorization:'Bearer incorrect'})).status,403);
  // Use the built staff Worker and the distinct compiled machine Worker. The clocks and identities are synthetic.
  const readWA=async id=>worker.fetch(new Request('https://review.invalid'+wa,{headers:id?{cookie:await memberCookie(sql,id)}:{}}),env);
  const adminRelay=async()=>(await (await readWA('admin')).json()).operation.relay;
  const pairedHeartbeat={action:'heartbeat',state:'paired',engine:'GOWS'};
  const savedClock=Date.now;
  const base=Math.floor(Date.now()/1000);
  let heartbeatSecond=base;
  Date.now=()=>heartbeatSecond*1000;
  env.FIELD_WA_ENABLE_SEND=machineEnv.FIELD_WA_ENABLE_SEND='false';
  try{
    assert.equal(await adminRelay(),null);
    assert.equal((await readWA()).status,401);
    assert.equal((await (await readWA('org')).json()).operation,null);
    assert.equal((await send(pairedHeartbeat,{Origin:relayOrigin})).status,403);
    assert.equal((await send(pairedHeartbeat,{Authorization:'Bearer incorrect'})).status,403);
    assert.equal((await send({...pairedHeartbeat,at:base,phone:number})).status,400);
    assert.equal((await send({...pairedHeartbeat,engine:null})).status,400);
    assert.equal(await adminRelay(),null);
    assert.deepEqual(await relay(pairedHeartbeat),{recorded:true});
    assert.deepEqual(await adminRelay(),{state:'paired',engine:'GOWS',lastSeen:base,online:true,freshForSeconds:60});
    heartbeatSecond+=4;
    assert.deepEqual(await relay({action:'heartbeat',state:'unavailable',engine:null}),{recorded:false});
    heartbeatSecond+=1;
    assert.deepEqual(await relay({action:'heartbeat',state:'unavailable',engine:null}),{recorded:true});
    assert.deepEqual(await relay({action:'heartbeat',state:'unavailable',engine:null}),{recorded:false});
    heartbeatSecond+=59;
    assert.deepEqual(await adminRelay(),{state:'unavailable',engine:null,lastSeen:base+5,online:true,freshForSeconds:1});
    heartbeatSecond+=1;
    assert.equal((await adminRelay()).online,false);
    await relay({action:'heartbeat',state:'unpaired',engine:null});
    assert.deepEqual(await adminRelay(),{state:'unpaired',engine:null,lastSeen:base+65,online:true,freshForSeconds:60});
    assert.deepEqual(await relay({action:'claim'}),{job:null});
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM field_wa_outbox').get().n,0);
    console.log('PASS admin-only relay status, empty initial state, exact machine credential/payload, throttling, stale check-in and recovery with sending disabled');
  }finally{
    Date.now=savedClock;
    env.FIELD_WA_ENABLE_SEND=machineEnv.FIELD_WA_ENABLE_SEND='true';
  }
  const input=(id,body,replyTo,from=number)=>({type:'message',id,from,body,timestamp:Math.floor(Date.now()/1000),replyTo});
  await relay({action:'events',events:[input('1',pair.verificationText,undefined,'12025550103')]});
  assert.equal((await (await call(wa,'men')).json()).subscription.state,'pending');
  await relay({action:'events',events:[input('2',pair.verificationText)]});
  assert.equal((await (await call(wa,'men')).json()).subscription.state,'active');
  const orgPair=await (await call(wa,'org',{action:'pair',phone:orgNumber,consent:true,organiserAlerts:true})).json();
  // A report is stamped by the database clock (unixepoch, whole seconds) and a tick reads the Worker clock. Read straight after the report,
  // the Worker clock can still be a millisecond behind the database, and a reminder is not due before its stamp. A real tick runs later.
  const TICK_LAG_MS=2000; // longer than the clock difference between the two clocks, far shorter than any real tick interval
  const tickAfterReport=()=>fieldWhatsAppTick(env,Date.now()+TICK_LAG_MS);
  // The Worker clock (JS) and the database clock (unixepoch) are separate clocks. Activate with the Worker clock five seconds ahead (always a different second)
  // of the database: the first alert, created a moment later by the database clock, must still be delivered.
  const workerClock=Date.now;Date.now=()=>workerClock()+5000;
  try{await relay({action:'events',events:[input('org2',orgPair.verificationText,undefined,orgNumber)]});}finally{Date.now=workerClock;}
  await call(route,'men',{...report,eventId:'new-distinct-event'});
  await tickAfterReport();
  const {job}=await relay({action:'claim'});assert.equal(job.kind,'help');assert.equal(job.phone,orgNumber);
  assert.match(job.text,/men needs help/);assert.match(job.text,/Meeting point: Depot/);
  assert.equal((await relay({action:'validate',id:job.id})).valid,true);
  const messageId='true_12025550102@c.us_unit';
  await relay({action:'result',id:job.id,state:'accepted',providerId:messageId});
  const receipt=ack=>({type:'ack',id:messageId,to:orgNumber,ack});
  await relay({action:'events',events:[receipt(3),receipt(2),receipt(3)]});
  assert.equal(sql.prepare('SELECT state FROM field_wa_outbox WHERE id=?').get(job.jobId).state,'read');
  const ack=input('reply-1','ACK',messageId,orgNumber);
  await relay({action:'events',events:[ack,ack]});
  assert.ok((await (await call(route,'men')).json()).help.acknowledgedAt);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM field_wa_incoming WHERE message_id=?').get(ack.id).n,1);
  assert.equal((await relay({action:'claim'})).job,null);
  const handoff=await call(route,'men',{...report,eventId:'unknown-handoff-event'});assert.equal(handoff.status,200,'help POST: '+handoff.status+' '+await handoff.clone().text());await tickAfterReport();
  const ambiguous=(await relay({action:'claim'})).job;
  assert.equal(ambiguous?.kind,'help');
  assert.notEqual(ambiguous.jobId,job.jobId);
  await relay({action:'result',id:ambiguous.id,state:'unknown'});
  assert.equal((await send({action:'result',id:ambiguous.id,state:'retry'})).status,409);
  assert.equal((await relay({action:'claim'})).job,null);
  assert.equal((await call(wa,'org',{action:'alert-preference',organiserAlerts:false})).status,200);
  await call(route,'men',{...report,eventId:'another-distinct-event'});await tickAfterReport();
  assert.equal((await relay({action:'claim'})).job,null);
  const pick=new Date(now+86400000);pick.setUTCHours(12,0,0,0);
  sql.prepare(`INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to)
    VALUES('tomorrow','tank','dan','assigned',?,'12:00','16:00','Depot','Park','Depot')`).run(pick.toISOString().slice(0,10));
  sql.exec("INSERT INTO field_crew VALUES('tomorrow','men','meet','accepted')");
  const plan={action:'travel-plan',driveMinutes:25,leadMinutes:8};
  assert.equal((await call('/api/field/status/tomorrow','men',plan)).status,200);
  const travel=(await (await call('/api/field/status/tomorrow','men')).json()).travelPlan;
  assert.equal(travel.leaveAt,pick.getTime()-25*60000);assert.equal(travel.notifyAt,pick.getTime()-33*60000);
  const clock=Date.now;
  try{
    Date.now=()=>travel.notifyAt-1000;await fieldWhatsAppTick(env);
    let other=(await relay({action:'claim'})).job;while(other){assert.notEqual(other.kind,'pickup');await relay({action:'result',id:other.id,state:'failed'});other=(await relay({action:'claim'})).job;}
    Date.now=()=>travel.notifyAt;await fieldWhatsAppTick(env);
    const reminder=(await relay({action:'claim'})).job;
    assert.equal(reminder.kind,'pickup');assert.equal(reminder.phone,number);
    assert.match(reminder.text,/25 minutes \(your estimate\)/);assert.match(reminder.text,/Meeting point: Park/);
    assert.match(reminder.text,/Leave by:/);assert.match(reminder.text,/destination=Park/);
    assert.equal((await relay({action:'validate',id:reminder.id})).valid,true);
    // An offline relay has a definite local rejection. The Worker's lease expires before the report arrives.
    Date.now=()=>travel.notifyAt+125000;await fieldWhatsAppTick(env);
    assert.equal(sql.prepare('SELECT state FROM field_wa_outbox WHERE id=?').get(reminder.jobId).state,'unknown');
    assert.equal((await relay({action:'claim'})).job,null);
    await relay({action:'result',id:reminder.id,state:'retry',retryAfterSeconds:120});
    assert.equal((await relay({action:'claim'})).job,null);
    Date.now=()=>travel.notifyAt+250000;
    const renewed=(await relay({action:'claim'})).job;
    assert.equal(renewed.jobId,reminder.jobId);assert.notEqual(renewed.id,reminder.id);
    assert.equal((await relay({action:'validate',id:reminder.id})).valid,false);
    assert.equal((await relay({action:'result',id:reminder.id,state:'retry'})).recorded,true);
    assert.equal((await send({action:'result',id:reminder.id,state:'accepted',providerId:'unrelated'})).status,409);
    assert.equal((await send({action:'result',id:'f'.repeat(32),state:'retry'})).status,404);
    assert.equal((await relay({action:'validate',id:renewed.id})).valid,true);
    await call('/api/field/status/tomorrow','men',{...plan,driveMinutes:30});
    assert.equal((await relay({action:'validate',id:renewed.id})).valid,false);
    assert.equal((await relay({action:'validate',id:reminder.id})).valid,false);
  }finally{Date.now=clock;}
  sql.prepare("UPDATE field_shifts SET start_time='12:15' WHERE id='tomorrow'").run();
  const revised=(await (await call('/api/field/status/tomorrow','men')).json()).travelPlan;
  assert.equal(revised.leaveAt,pick.getTime()-15*60000);
  await relay({action:'events',events:[input('r2','STOP')]});
  assert.equal((await (await call(wa,'men')).json()).subscription.state,'off');
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  console.log('PASS: role isolation, help and acknowledgement, DST, custody GPS lifecycle, replacement reminders, private authenticated WAHA relay contract, number proof, receipt ordering, reply deduplication, unknown handoff, scoped alert opt-in, pickup and leave-by timing, late cancellation, STOP. External calls and device pairings: 0.');
} finally {sql.close();await rm(scratch,{recursive:true,force:true});}
