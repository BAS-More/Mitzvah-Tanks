import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {mock} from 'node:test';

mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-03T02:59:00Z')});

const root=process.env.MT_APP_ROOT || process.cwd();
const read=path=>readFile(resolve(root,path),'utf8');
const db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const tag of ['0000_private_demo','0001_account_members','0002_crew_invites','0003_positions','0004_field_roster','0005_field_custody','0008_field_media','0009_field_fleet']) db.exec(await read('drizzle/'+tag+'.sql'));
let beforeFirst;
function statement(sql,values=[]) {
  return {bind:(...args)=>statement(sql,args), first:async()=>{beforeFirst?.(sql);return db.prepare(sql).get(...values)??null;},
    all:async()=>({results:db.prepare(sql).all(...values)}),run:async()=>db.prepare(sql).run(...values)};
}
const env={DB:{prepare:statement,batch:async queries=>Promise.all(queries.map(q=>q.all()))},FIELD_CUSTODY_RETENTION_POLICY:'Preserve evidence pending review'};
const source=(await Promise.all(['api','positions','field-roster','field-custody','field-media'].map(name=>read('worker/'+name+'.mjs')))).join('\n');
const {fieldCustodyRequest,fieldCustodyClipAllowed,accountDefaultGrants}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {accountDefaultGrants};').toString('base64'));
function makeMember(id,role) {
  db.prepare("INSERT INTO account_positions(id,name,name_key,base_role,builtin) VALUES(?,?,?,?,1) ON CONFLICT DO NOTHING").run(role,role,role,role);
  db.prepare("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)").run(id,id,id,id+'@example.invalid',role);
  return {id,role,name:id,version:1,status:'active',positionId:role,tank:'',effectiveGrants:accountDefaultGrants(role)};
}
const organiser=makeMember('Ari','organiser'),daniel=makeMember('Daniel','driver'),eli=makeMember('Eli','driver'),mendel=makeMember('Mendel','bochur'),other=makeMember('Other','organiser');
db.prepare('INSERT INTO field_tanks VALUES(?,?,?,?,?)').run('tank','Caulfield',5,8,organiser.id);
for (const [id,from,to,driver] of [['morning','09:00','14:00',daniel],['afternoon','14:00','17:00',eli]]) {
  db.prepare("INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to,version) VALUES(?,?,?,'accepted','2026-12-03',?,?,'Caulfield Park','Caulfield Park','Caulfield Park',1)").run(id,'tank',driver.id,from,to);
}
db.prepare("INSERT INTO field_crew VALUES('morning',?,'ride','accepted')").run(mendel.id);
const mediaId=crypto.randomUUID();
db.prepare(`INSERT INTO field_media(id,kind,owner_id,shift_id,mime,bytes,sha256,created_at,completed_at)
 VALUES(?,'walkaround',?,'morning','video/mp4',32,?,?,?)`).run(mediaId,daniel.id,'9'.repeat(64),new Date().toISOString(),new Date().toISOString());
async function api(actor,path,body) {
  const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  const r=await fieldCustodyRequest(new Request('https://field.example.invalid/api/field/custody'+path,options),env,actor);
  return {status:r.status,data:await r.json()};
}
db.prepare("INSERT INTO field_stock_items(id,tank_id,name,unit,qty) VALUES('kits','tank','Menorah kits','kits',10)").run();
const inspect={stockConfirmed:true,stock:[{id:'kits',version:1,counted:8}],shift:'morning',confirmed:true,mode:'inspect',odometer:12345,fuel:'Full',note:'Existing bumper scuff',mediaId,disputeNote:'Please check the scuff.'};
const accept={stockConfirmed:true,stock:[{id:'kits',version:2,counted:8}],shift:'afternoon',confirmed:true,mode:'accept',priorShiftId:'morning'};
assert.equal((await api(mendel,'?shift=morning')).status,403);
assert.equal((await api(other,'/history?tank=tank')).status,403);
assert.equal((await api(daniel,'/receive',{...inspect,mediaId:undefined})).status,400);
assert.equal((await api(daniel,'/receive',{...inspect,mode:'accept'})).status,409);
assert.equal((await api(eli,'/receive',accept)).status,409);
assert.equal((await api(daniel,'/receive',{...inspect,stockConfirmed:false})).status,409);
assert.equal((await api(daniel,'/receive',{...inspect,stock:[{id:'kits',version:999,counted:8}]})).status,409);
const [a,b]=await Promise.all([api(daniel,'/receive',inspect),api(daniel,'/receive',inspect)]);
assert.deepEqual([a.status,b.status],[200,200]);assert.equal(a.data.record.received_at,b.data.record.received_at);
assert.deepEqual(a.data.record.stock,[{id:'kits',name:'Menorah kits',unit:'kits',version:1,expected:10,counted:8}]);
assert.match(db.prepare('SELECT id FROM field_stock_events').get().id,/^[A-Za-z0-9_-]{1,80}$/);
assert.equal(db.prepare('SELECT qty FROM field_stock_items').get().qty,8);assert.equal(db.prepare('SELECT count(*) AS n FROM field_stock_events').get().n,1);
assert.equal((await api(daniel,'/receive',{...inspect,stock:[{id:'kits',version:1,counted:7}]})).status,409);
assert.equal(a.data.record.dispute_note,'Please check the scuff.');
assert.equal((await api(daniel,'/receive',{...inspect,odometer:7})).status,409);
assert.equal((await api(eli,'/receive',accept)).status,409);
assert.equal((await api(organiser,'/release',{shift:'morning',confirmed:true})).status,403);
assert.throws(()=>db.prepare("UPDATE field_shifts SET driver_id=? WHERE id='morning'").run(eli.id),/field_custody_locked/);
mock.timers.tick(60000);
const release={shift:'morning',confirmed:true};
const [r1,r2]=await Promise.all([api(daniel,'/release',release),api(daniel,'/release',release)]);
assert.equal(r1.data.record.released_at,r2.data.record.released_at);
assert.equal((await api(eli,'/receive',{...accept,confirmed:false})).status,400);
assert.equal((await api(eli,'/receive',{...accept,priorShiftId:'unrelated'})).status,409);
assert.equal(await fieldCustodyClipAllowed(env,eli,'morning',mediaId),true);
assert.equal(await fieldCustodyClipAllowed(env,mendel,'morning',mediaId),false);
beforeFirst=sql=>{
  if(sql.startsWith('INSERT INTO field_custody\n')) {
    beforeFirst=null;
    db.prepare("UPDATE field_stock_items SET qty=9,version=version+1 WHERE id='kits'").run();
  }
};
assert.equal((await api(eli,'/receive',accept)).status,409);
assert.equal(db.prepare("SELECT qty FROM field_stock_items WHERE id='kits'").get().qty,9);
assert.equal(db.prepare("SELECT count(*) AS n FROM field_custody WHERE shift_id='afternoon'").get().n,0);
accept.stock[0].version=3;
mock.timers.tick(15000);
const transfer=await api(eli,'/receive',accept);assert.equal(transfer.status,200);
const record=transfer.data.record;
assert.deepEqual([record.driver_name,record.inspection_shift_id,record.media_id,record.media_sha256,record.condition_note],['Eli','morning',mediaId,'9'.repeat(64),inspect.note]);
assert.equal((await api(eli,'/receive',accept)).data.record.received_at,record.received_at);
assert.equal(db.prepare('SELECT count(*) AS n FROM field_custody').get().n,2);
assert.equal(db.prepare('SELECT count(*) AS n FROM field_media').get().n,1);
assert.throws(()=>db.exec("UPDATE field_custody SET driver_name='Changed' WHERE shift_id='morning'"),/field_custody_locked/);
assert.throws(()=>db.exec("DELETE FROM field_custody WHERE shift_id='afternoon'"),/field_custody_locked/);
async function at(time) { return (await api(organiser,'/history?tank=tank&at='+encodeURIComponent(time))).data; }
assert.equal((await at('2000-01-01T00:00:00Z')).status,'no_record');
assert.equal((await at(a.data.record.received_at)).holder.driver_id,'Daniel');
assert.equal((await at(r1.data.record.released_at)).status,'between_drivers');
assert.equal((await at(record.received_at)).holder.driver_id,'Eli');
const nextShift='tomorrow';
db.prepare("INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to) VALUES(?,'tank',?,'accepted','2026-12-04','09:00','14:00','Agency','Caulfield Park','Agency')").run(nextShift,daniel.id);
const newClip=crypto.randomUUID();db.prepare("INSERT INTO field_media(id,kind,owner_id,shift_id,mime,bytes,sha256,created_at,completed_at) VALUES(?,'walkaround',?,'afternoon','video/mp4',45,?,?,?)").run(newClip,eli.id,'5'.repeat(64),new Date().toISOString(),new Date().toISOString());
const desk={shift:'afternoon',mode:'inspect',confirmed:true,recipient:'Hire desk A',odometer:12370,fuel:'Half tank',note:'Scuff unchanged, chip on right door.',mediaId:newClip};
assert.equal((await api(eli,'/return',{...desk,mediaId:undefined})).status,400);
assert.equal((await api(organiser,'/return',desk)).status,403);
mock.timers.tick(60000);
const [ret,retRetry]=await Promise.all([api(eli,'/return',desk),api(eli,'/return',desk)]);
assert.deepEqual(ret.data.record.hire_return,retRetry.data.record.hire_return);assert.equal(ret.data.record.hire_return.note,desk.note);
assert.equal((await api(eli,'/return',{...desk,recipient:'Another desk'})).status,409);
assert.equal((await at(ret.data.record.released_at)).recipient,'Hire desk A');
assert.equal(await fieldCustodyClipAllowed(env,daniel,'afternoon',newClip),true);
const grab={shift:nextShift,mode:'accept',confirmed:true,priorShiftId:'afternoon',stockConfirmed:true,stock:[{id:'kits',version:4,counted:7}]};
assert.equal((await api(daniel,'/receive',grab)).status,409);mock.timers.tick(30000);
const next=await api(daniel,'/receive',{...grab,priorReportId:'return:afternoon'});assert.equal(next.status,200);
assert.deepEqual([next.data.record.condition_note,next.data.record.odometer,next.data.record.media_id],[desk.note,desk.odometer,newClip]);
assert.equal(db.prepare('SELECT count(*) AS n FROM field_stock_events').get().n,3);
assert.equal(db.prepare('SELECT qty FROM field_stock_items').get().qty,7);
const file=()=>api(organiser,'/events?shift=morning');
const dispute=(await file()).data.events[0];assert.equal(dispute.status,'open');assert.equal(dispute.actor_id,daniel.id);
const hold={kind:'hold',shift:'morning',id:crypto.randomUUID(),note:'Preserve the original pending review.'};
assert.equal((await api(daniel,'/events',hold)).status,403);
assert.equal((await api(organiser,'/events',hold)).status,201);
assert.equal((await api(organiser,'/events',hold)).status,200);
assert.equal((await api(organiser,'/events',{...hold,id:crypto.randomUUID()})).status,409);
const decision={kind:'decision',shift:'morning',id:crypto.randomUUID(),parentId:dispute.id,note:'Inspection confirms prior scuff.',outcome:'report_confirmed',actorName:'Untrusted claimant'};
const [d1,d2]=await Promise.all([api(organiser,'/events',decision),api(organiser,'/events',decision)]);
assert.deepEqual([d1.status,d2.status].sort(),[200,201]);assert.equal(d1.data.actor_name,organiser.name);
assert.equal(d1.data.recorded_at,d2.data.recorded_at);
assert.equal((await api(organiser,'/events',{...decision,id:crypto.randomUUID()})).status,409);
assert.equal((await file()).data.events[0].status,'decided');
assert.equal((await api(daniel,'/export?shift=morning')).status,403);
assert.equal((await api(other,'/export?tank=tank')).status,403);
const bundle=await api(organiser,'/export?shift=morning');assert.equal(bundle.status,200);
assert.deepEqual(bundle.data.activeHolds,[hold.id]);assert.equal(bundle.data.retentionPolicy,env.FIELD_CUSTODY_RETENTION_POLICY);
assert.equal(bundle.data.originals[0].sha256,'9'.repeat(64));
assert.equal((await api(organiser,'/events',{kind:'lift_hold',parentId:hold.id,id:crypto.randomUUID(),shift:'morning',note:'Review completed.'})).status,201);
const all=await api(organiser,'/export?tank=tank');assert.equal(all.data.receipts.length,3);assert.deepEqual(all.data.activeHolds,[]);assert.equal(all.data.originals.length,2);
assert.throws(()=>db.exec('DELETE FROM field_custody_events'),/field_custody_locked/);
assert.throws(()=>db.exec("UPDATE field_custody_events SET note='Overwritten'"),/field_custody_locked/);
beforeFirst=sql=>{
  if(sql.startsWith('INSERT INTO field_custody_events')) {
    beforeFirst=null;
    db.prepare("UPDATE account_positions SET version=version+1 WHERE id='organiser'").run();
  }
};
assert.equal((await api(organiser,'/events',{...hold,id:crypto.randomUUID()})).status,409);
assert.deepEqual((await api(organiser,'/export?tank=tank')).data.activeHolds,[]);
console.log('PASS scoped evidence bundle, named reviewer decisions, duplicate event retries, permanent receipts and evidence hold/lift');
console.log('PASS signed custody: original inspection, prior-condition acceptance, immutable retries, permissions, prior-video access and tank/time history');
