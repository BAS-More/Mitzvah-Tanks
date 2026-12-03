// Edit a rostered shift through the built Worker, every migration and an in-memory transactional D1.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.env.MT_APP_ROOT||process.cwd();
const {default:worker}=await import(pathToFileURL(resolve(root,'dist/server/index.js')));
const read=f=>readFile(resolve(root,f),'utf8');
const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
for(const {tag} of JSON.parse(await read('drizzle/meta/_journal.json')).entries)sqlite.exec(await read('drizzle/'+tag+'.sql'));
const get=(sql,...v)=>sqlite.prepare(sql).get(...v),all=(sql,...v)=>sqlite.prepare(sql).all(...v),run=(sql,...v)=>sqlite.prepare(sql).run(...v);
let beforeBatch;
function stmt(sql,values=[]){
  const exec=()=>({results:all(sql,...values),meta:{changes:0}});
  return {bind:(...v)=>stmt(sql,v),first:async()=>get(sql,...values)||null,all:async()=>exec(),run:async()=>exec(),exec};
}
const DB={prepare:stmt,async batch(xs){const hook=beforeBatch;beforeBatch=null;hook?.();sqlite.exec('BEGIN');
  try{const r=xs.map(s=>s.exec());sqlite.exec('COMMIT');return r;}catch(err){sqlite.exec('ROLLBACK');throw err;}}};
const host='https://test.invalid',env={DB,FIELD_INITIAL_ADMIN_ID:'admin'};
for(const [id,role] of [['admin','admin'],['ari','organiser'],['outsider','organiser'],['daniel','driver'],['eli','driver'],['mendel','bochur'],['dovi','bochur'],['spare','bochur']])
  run("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)",id,id,id,id+'@example.invalid',role);
for(const id of ['tank','other'])run('INSERT INTO field_tanks(id,name,seats,capacity,organiser_id) VALUES(?,?,5,8,?)',id,id,'ari');
const day='2090-06-01';
function seed(id,tank,driver,status,from,to,date=day){run('INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to) VALUES(?,?,?,?,?,?,?,?,?,?)',
  id,tank,driver,status,date,from,to,'Caulfield Park','Carnegie','Caulfield Park');}
seed('s','tank','daniel','accepted','09:00','14:00');
for(const [m,travel,status] of [['mendel','ride','accepted'],['dovi','meet','accepted'],['spare','meet','standby']])run('INSERT INTO field_crew(shift_id,member_id,travel,status) VALUES(?,?,?,?)','s',m,travel,status);
for(const m of ['daniel','mendel','dovi'])run('INSERT INTO field_travel_plans VALUES(?,?,20,10)','s',m);
const shift=(id='s')=>get('SELECT * FROM field_shifts WHERE id=?',id);
const crew=()=>Object.fromEntries(all("SELECT member_id,status FROM field_crew WHERE shift_id='s'").map(c=>[c.member_id,c.status]));
const reminders=()=>all("SELECT id,recipient_id,kind FROM field_reminders WHERE shift_id='s' AND cancelled_at IS NULL AND kind IN ('assignment','pickup') ORDER BY recipient_id,kind");
const who=()=>reminders().map(r=>r.recipient_id+':'+r.kind);
const plans=()=>all("SELECT member_id FROM field_travel_plans WHERE shift_id='s' ORDER BY member_id").map(p=>p.member_id);
const snap=(id='s')=>JSON.stringify([shift(id),...['field_crew','field_reminders','field_travel_plans','field_checkins'].map(t=>all('SELECT * FROM '+t))]);
async function post(user,body){
  const r=await worker.fetch(new Request(host+'/api/v1/field/roster',{method:'POST',headers:{origin:host,'Content-Type':'application/json',
    'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.invalid'},body:JSON.stringify(body)}),env);
  return {status:r.status,...await r.json()};
}
const current=(id='s')=>{const s=shift(id);return {date:s.date,start:s.start_time,end:s.end_time,pickup:s.pickup,destination:s.destination,returnTo:s.return_to};};
async function edit(user,changes,expect=200,id='s',version=shift(id).version){
  const body={action:'editShift',requestId:crypto.randomUUID(),shiftId:id,version,...current(id),...changes},before=snap(id);
  const r=await post(user,body);
  if(expect===200)assert.equal(r.status,200,JSON.stringify(r));
  else {assert.deepEqual([r.status,r.error],expect);assert.equal(snap(id),before);}
  return {body,r};
}
// Only a scheduler for this tank may edit, from the version on their screen.
for(const u of ['daniel','mendel'])await edit(u,{start:'10:00'},[403,'forbidden']);
await edit('outsider',{start:'10:00'},[403,'forbidden']);
await edit('ari',{start:'10:00'},[409,'stale_version'],'s',shift().version+1);
await edit('ari',{},[400,'no_changes']);
for(const bad of [{date:'2090-02-30'},{start:'9:00'},{start:'14:00'},{end:'08:00'}])await edit('ari',bad,[400,'invalid_shift_times']);
await edit('ari',{pickup:'  '},[400,'invalid_text']);
await edit('ari',{driverId:'eli'},[400,'invalid_request']);
const everyone=['daniel:assignment','daniel:pickup','dovi:assignment','dovi:pickup','mendel:assignment','mendel:pickup'];
assert.deepEqual(who(),everyone);
// A place correction keeps acceptance, retires the old notices and drops travel estimates to the old place.
let old=reminders().map(r=>r.id);
await edit('ari',{pickup:'Ripponlea'});
assert.equal(shift().driver_status,'accepted');assert.deepEqual(crew(),{mendel:'accepted',dovi:'accepted',spare:'standby'});
assert.deepEqual(who(),everyone);assert.ok(reminders().every(r=>!old.includes(r.id)));
assert.deepEqual(plans(),['dovi']);
old=reminders().map(r=>r.id);
await edit('ari',{destination:'Elsternwick'});
assert.equal(shift().destination,'Elsternwick');assert.equal(shift().driver_status,'accepted');
assert.deepEqual(who(),everyone);assert.ok(reminders().every(r=>!old.includes(r.id)));assert.deepEqual(plans(),[]);
// A new time needs fresh acceptance from everyone assigned. Standby stays standby. An open help alert survives.
run("INSERT INTO field_checkins(shift_id,member_id,status,event_id,updated_at) VALUES('s','mendel','arrived','event-0001','x'),('s','dovi','help','event-0002','x')");
run("INSERT INTO field_reminders(shift_id,recipient_id,kind,source_id) VALUES('s','ari','help','dovi')");
run("INSERT INTO field_travel_plans VALUES('s','mendel',15,5)");
const version=shift().version;old=reminders().map(r=>r.id);
const {body}=await edit('ari',{start:'10:00',end:'15:00'});
assert.equal(shift().version,version+1);
assert.deepEqual([shift().start_time,shift().end_time,shift().driver_id,shift().driver_status],['10:00','15:00','daniel','assigned']);
assert.deepEqual(crew(),{mendel:'assigned',dovi:'assigned',spare:'standby'});
assert.deepEqual(who(),everyone);assert.ok(reminders().every(r=>!old.includes(r.id)));assert.deepEqual(plans(),['mendel']);
assert.deepEqual(all("SELECT member_id,status FROM field_checkins").map(c=>c.member_id+':'+c.status),['dovi:help']);
assert.equal(get("SELECT count(*) AS n FROM field_reminders WHERE kind='help' AND cancelled_at IS NULL").n,1);
assert.deepEqual([(await post('ari',body)).replayed,shift().version],[true,version+1]);
assert.equal((await post('daniel',{action:'acceptDriver',requestId:crypto.randomUUID(),shiftId:'s',version:shift().version})).status,200);
assert.equal((await post('mendel',{action:'acceptCrew',requestId:crypto.randomUUID(),shiftId:'s',version:shift().version})).status,200);
assert.equal(shift().driver_status,'accepted');assert.equal(crew().mendel,'accepted');
// Several places at once, and a destination alone beside an open help alert, reissue each notice once and keep check-ins.
for(const places of [{pickup:'Malvern',destination:'Glen Huntly',returnTo:'Malvern'},{destination:'Carnegie',returnTo:'Yard'},{destination:'Elsternwick'}]){
  const checkins=all('SELECT * FROM field_checkins');old=reminders().map(r=>r.id);
  await edit('ari',places);
  assert.deepEqual(who(),everyone);assert.ok(reminders().every(r=>!old.includes(r.id)));assert.deepEqual(all('SELECT * FROM field_checkins'),checkins);
  assert.equal(shift().driver_status,'accepted');assert.equal(get("SELECT count(*) AS n FROM field_reminders WHERE kind='help' AND cancelled_at IS NULL").n,1);
}
await edit('admin',{date:'2090-06-02'});
assert.equal(shift().driver_status,'assigned');assert.equal(crew().mendel,'assigned');
await edit('admin',{date:day});
// Clashes are refused for the tank, driver and any non-standby crew, including a race after the first check.
seed('tank-clash','tank',null,'open','16:00','18:00');
await edit('ari',{end:'17:00'},[409,'tank_double_booked']);
await edit('ari',{end:'16:00'});
seed('driver-clash','other','daniel','assigned','07:00','09:00');
await edit('ari',{start:'08:00'},[409,'driver_double_booked']);
run("DELETE FROM field_shifts WHERE id='driver-clash'");
seed('crew-clash','other',null,'open','07:00','09:00');
run("INSERT INTO field_crew(shift_id,member_id,travel,status) VALUES('crew-clash','spare','meet','accepted')");
await edit('ari',{start:'08:30'});
await edit('ari',{start:'10:00'});
run("INSERT INTO field_crew(shift_id,member_id,travel,status) VALUES('crew-clash','mendel','meet','accepted')");
await edit('ari',{start:'08:30'},[409,'crew_double_booked']);
const before=snap();
beforeBatch=()=>seed('late-clash','tank',null,'open','06:00','09:30');
assert.equal((await post('ari',{action:'editShift',requestId:crypto.randomUUID(),shiftId:'s',version:shift().version,...current(),start:'09:15'})).error,'tank_double_booked');
assert.equal(snap(),before);
run("DELETE FROM field_shifts WHERE id='late-clash'");
// A hire period on the new date applies the usual agency approval.
run("INSERT INTO field_partners(id,tank_id,type,name,contact,created_by) VALUES('hire','tank','hire_agency','Synthetic hire','','ari')");
run("INSERT INTO field_hire_bookings(id,tank_id,partner_id,start_date,end_date) VALUES('booking','tank','hire','2090-07-01','2090-07-02')");
await edit('ari',{date:'2090-07-01'},[409,'agency_approval_required']);
// Recorded outreach keeps its date and time.
run("INSERT INTO field_outreach_activities VALUES('a','s','mendel','Conversation',1,0,'','','x')");
await edit('ari',{date:'2090-06-03'},[409,'outreach_recorded']);
run("DELETE FROM field_outreach_activities");
// Once keys are received the time is locked. A return place can still change until release.
run("INSERT INTO field_media(id,kind,owner_id,shift_id,mime,bytes,sha256,created_at,completed_at) VALUES('m','walkaround','daniel','s','video/mp4',32,?,'x','x')",'9'.repeat(64));
run(`INSERT INTO field_custody(shift_id,tank_id,driver_id,driver_name,received_at,mode,stock_snapshot,inspection_shift_id,inspection_driver_name,inspection_recorded_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256)
 VALUES('s','tank','daniel','daniel','2090-06-01T00:00:00Z','inspect','[]','s','daniel','2090-06-01T00:00:00Z','x','Fine',1,'Full','m',?)`,'9'.repeat(64));
await edit('ari',{start:'11:00'},[409,'custody_in_progress']);
await edit('ari',{returnTo:'Depot'});
assert.equal(shift().return_to,'Depot');
run("UPDATE field_custody SET released_at='2090-06-01T05:00:00Z' WHERE shift_id='s'");
await edit('ari',{returnTo:'Elsewhere'},[409,'shift_completed']);
// Keys pass in shift order, so a shift cannot move ahead of one whose keys were already received.
await edit('ari',{date:'2090-05-31'},[409,'custody_order'],'tank-clash');
await edit('ari',{start:'08:00',end:'09:00'},[409,'custody_order'],'tank-clash');
// An unassigned shift stays open when moved.
await edit('ari',{date:'2090-06-05'},200,'tank-clash');
assert.deepEqual([shift('tank-clash').driver_id,shift('tank-clash').driver_status],[null,'open']);
console.log('PASS shift edit: scheduler scope, versions, retries, clashes and races, re-acceptance on date/time, place-only acceptance, reminders, travel estimates, help alerts, hire, outreach and custody locks and key order');
