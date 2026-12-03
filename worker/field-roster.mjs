// Field identities are account_members.id. Sample participants never enter these tables.
const fieldPublicName = alias => "COALESCE(NULLIF("+alias+".profile_name,''),"+alias+".name)";
const fieldManager = actor => actor.role==='organiser' || actor.role==='admin';
const fieldId = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const fieldTravel = value => value==='ride' || value==='meet';

function fieldTankContext(tank,driverId=null,crew=[],actor=null) {
  // An explicitly tank-bound organiser position is a delegation for that actual tank.
  // Both the assigned position and the resource are resolved server-side.
  const delegated=actor?.role==='organiser' && actor.tank===tank.id ? actor.id : null;
  return {tankId:tank.id,ownerId:tank.organiser_id,
    assignedIds:[tank.organiser_id,delegated,driverId,...crew.filter(c=>c.status!=='standby').map(c=>c.member_id)].filter(Boolean)};
}
function fieldManage(actor,feature,tank) {
  return fieldManager(actor) && positionAllows(actor,feature,'write',fieldTankContext(tank,null,[],actor));
}
function fieldCanCreateTank(actor) {
  return !actor.tank && fieldManage(actor,'schedule',{id:'',organiser_id:actor.id});
}
function fieldTankVisible(actor,tank) {
  return positionAllows(actor,'roster','view',fieldTankContext(tank,null,[],actor)) ||
    fieldManage(actor,'schedule',tank) || fieldManage(actor,'crew',tank);
}
function fieldCrewScope(actor,shift,tank,crew) {
  const assigned=actor.role==='driver' ? shift.driver_id===actor.id :
    actor.role==='bochur' && crew.some(c=>c.member_id===actor.id);
  // Standby members may read their own offer, but do not inherit field-action permissions.
  if (!assigned) return false;
  const scope=fieldTankContext(tank,shift.driver_id,crew,actor);
  return positionAllows(actor,'roster','view',{...scope,ownerId:actor.id,assignedIds:[...scope.assignedIds,actor.id]});
}

export async function fieldShiftAccess(env,actor,shiftId) {
  if (!fieldId(shiftId) || !actor || actor.status!=='active') return null;
  const db=env.DB, shift=await db.prepare('SELECT * FROM field_shifts WHERE id=?').bind(shiftId).first();
  if (!shift) return null;
  const [tank,crewResult]=await Promise.all([
    db.prepare('SELECT * FROM field_tanks WHERE id=?').bind(shift.tank_id).first(),
    db.prepare('SELECT * FROM field_crew WHERE shift_id=?').bind(shiftId).all()
  ]);
  const crew=crewResult.results;
  if (!tank || (actor.tank && actor.tank!==tank.id)) return null;
  if (fieldManager(actor) ? !fieldTankVisible(actor,tank) : !fieldCrewScope(actor,shift,tank,crew)) return null;
  return {shift,tank,crew,context:fieldTankContext(tank,shift.driver_id,crew,actor)};
}

async function fieldReadRoster(db,actor) {
  // Non-managers query only the shifts they participate in, including standby offers.
  const participant=fieldManager(actor)?'1':actor.role==='driver'?'s.driver_id=?':
    'EXISTS(SELECT 1 FROM field_crew my WHERE my.shift_id=s.id AND my.member_id=?)';
  const args=fieldManager(actor)?[]:[actor.id];
  const tankFilter=actor.tank?' AND t.id=?':'';
  const params=actor.tank?[...args,actor.tank]:args;
  const availableTanks=fieldManager(actor)?'1':'EXISTS (SELECT 1 FROM field_shifts s WHERE s.tank_id=t.id AND '+participant+')';
  const join=' FROM field_shifts s JOIN field_tanks t ON t.id=s.tank_id ';
  const [ts,ss,cs]=await db.batch([
    db.prepare('SELECT t.* FROM field_tanks t WHERE '+availableTanks+tankFilter+' ORDER BY t.name,t.id').bind(...params),
    db.prepare("SELECT s.*,(SELECT COUNT(*) FROM field_driver_offers o WHERE o.shift_id=s.id AND o.status='offered' AND "+fieldOfferEligible()+") AS open_offers,"+fieldPublicName('m')+' AS driver_name'+join+'LEFT JOIN account_members m ON m.id=s.driver_id WHERE '+participant+tankFilter+' ORDER BY s.date,s.start_time,s.id').bind(...params),
    db.prepare('SELECT c.*,'+fieldPublicName('m')+' AS name'+join+'JOIN field_crew c ON c.shift_id=s.id JOIN account_members m ON m.id=c.member_id WHERE '+participant+tankFilter+' ORDER BY name,c.member_id').bind(...params)
  ]);
  const byShift=new Map();
  for (const c of cs.results) {
    if (!byShift.has(c.shift_id)) byShift.set(c.shift_id,[]);
    byShift.get(c.shift_id).push(c);
  }
  const tanksById=new Map(ts.results.map(t=>[t.id,t]));
  const visibleTanks=new Set();
  if (fieldManager(actor)) for (const t of ts.results) if (fieldTankVisible(actor,t)) visibleTanks.add(t.id);
  const shifts=[];
  for (const s of ss.results) {
    const tank=tanksById.get(s.tank_id), crew=byShift.get(s.id)||[];
    if (!tank || (fieldManager(actor)?!visibleTanks.has(tank.id):!fieldCrewScope(actor,s,tank,crew))) continue;
    visibleTanks.add(tank.id);
    const manager=fieldManager(actor), canStaff=fieldManage(actor,'crew',tank);
    const standbyOnly=!manager && crew.some(c=>c.member_id===actor.id && c.status==='standby');
    const publicCrew=crew.filter(c=>c.member_id===actor.id || (!standbyOnly && (c.status!=='standby' || canStaff)));
    shifts.push({id:s.id,tankId:s.tank_id,driverId:manager||actor.id===s.driver_id?s.driver_id:null,
      driverName:standbyOnly?null:s.driver_name,driverStatus:s.driver_status,
      coverState:s.driver_id?'normal':!s.cover_needed?'driver_needed':s.open_offers?'offers_pending':'escalated',
      date:s.date,start:s.start_time,end:s.end_time,pickup:s.pickup,destination:s.destination,returnTo:s.return_to,version:s.version,
      crew:publicCrew.map(c=>({memberId:canStaff||c.member_id===actor.id?c.member_id:null,name:c.name,travel:c.travel,status:c.status}))});
  }
  const tanks=ts.results.filter(t=>visibleTanks.has(t.id)).map(t=>({
    id:t.id,name:t.name,seats:t.seats,capacity:t.capacity,organiserId:fieldManager(actor)?t.organiser_id:null,
    canSchedule:fieldManage(actor,'schedule',t),canAssignCrew:fieldManage(actor,'crew',t)
  }));
  const canCreateTank=fieldCanCreateTank(actor), managed=tanks.filter(t=>t.canSchedule||t.canAssignCrew);
  let members=[];
  if (canCreateTank || managed.length) {
    const list=await db.prepare('SELECT m.id,'+fieldPublicName('m')+' AS name,m.role,p.tank FROM account_members m '+
      "JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role) AND p.base_role=m.role WHERE m.status='active' AND m.role IN ('organiser','driver','bochur') ORDER BY name,m.id").all();
    members=list.results.filter(m=>
      (m.role==='organiser' ? actor.positionId==='admin' || m.id===actor.id :
        managed.some(t=>(!m.tank || m.tank===t.id) && (m.role==='driver'?t.canSchedule:t.canAssignCrew)))
    ).map(({id,name,role})=>({id,name,role}));
  }
  return {tanks,shifts,members,canCreateTank};
}

function fieldFail(code,status=400) {
  const err=new Error(code);
  err.fieldStatus=status;
  throw err;
}
function fieldText(value,limit=180) {
  if (typeof value!=='string') fieldFail('invalid_text');
  const text=value.trim();
  if (!text || text.length>limit || /[\u0000-\u001f\u007f]/.test(text)) fieldFail('invalid_text');
  return text;
}
function fieldDate(value) {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date=new Date(value+'T00:00:00Z');
  return !Number.isNaN(+date) && date.toISOString().slice(0,10)===value;
}
const fieldClock = value => typeof value==='string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
const fieldActionKeys={
  createTank:['name','seats','capacity','organiserId'],createShift:['tankId','driverId','date','start','end','pickup','destination','returnTo'],
  editShift:['shiftId','version','date','start','end','pickup','destination','returnTo'],
  assignDriver:['shiftId','version','driverId'],assignCrew:['shiftId','version','memberId','travel','standby'],
  addDriverOffer:['shiftId','version','driverId'],acceptOffer:['shiftId','version'],declineOffer:['shiftId','version'],
  removeCrew:['shiftId','version','memberId'],acceptDriver:['shiftId','version'],cancelDriver:['shiftId','version'],
  acceptCrew:['shiftId','version','travel'],cancelCrew:['shiftId','version']
};

function fieldAssertKeys(b) {
  if (!b || !Object.hasOwn(fieldActionKeys,b.action) || typeof b.requestId!=='string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(b.requestId)) fieldFail('invalid_request');
  const allowed=['action','requestId','expectedMemberId',...fieldActionKeys[b.action]];
  if (Object.keys(b).some(key=>!allowed.includes(key))) fieldFail('invalid_request');
}
function fieldCanon(b) {
  return JSON.stringify(Object.fromEntries(Object.keys(b).sort().map(k=>[k,b[k]])));
}
async function fieldReplay(db,actor,id,payload) {
  const prior=await db.prepare('SELECT payload,result_id FROM field_roster_requests WHERE actor_id=? AND request_id=?').bind(actor.id,id).first();
  if (!prior) return null;
  if (prior.payload!==payload) fieldFail('request_id_reused',409);
  return {id:prior.result_id,replayed:true};
}

const fieldActiveRoleSQL="EXISTS(SELECT 1 FROM account_members am JOIN account_positions p ON p.id=COALESCE(am.position_id,am.role) AND p.base_role=am.role WHERE am.id=? AND am.status='active' AND am.role=? AND (p.tank='' OR p.tank=?))";
function fieldGuard(sql,values,code,status=409) { return {sql,values,code,status}; }

function fieldDriverGuards(id,tankId,date,start,end,shiftId) {
  if (!id) return [];
  return [
    fieldGuard(fieldActiveRoleSQL,[id,'driver',tankId],'invalid_driver',400),
    ...fieldHireDriverGuards(id,tankId,date),
    fieldGuard('NOT EXISTS(SELECT 1 FROM field_shifts WHERE driver_id=? AND date=? AND start_time<? AND end_time>? AND id!=?)',
      [id,date,end,start,shiftId],'driver_double_booked'),
    fieldGuard("NOT EXISTS(SELECT 1 FROM field_crew c JOIN field_shifts s ON s.id=c.shift_id WHERE c.member_id=? AND c.status!='standby' AND s.date=? AND s.start_time<? AND s.end_time>?)",
      [id,date,end,start],'driver_double_booked')
  ];
}
function fieldCrewGuards(s,tank,memberId,travel,status) {
  const guards=[fieldGuard(fieldActiveRoleSQL,[memberId,'bochur',tank.id],'invalid_crew_member',400)];
  if (status==='standby') return guards;
  guards.push(fieldGuard("NOT EXISTS(SELECT 1 FROM field_shifts WHERE driver_id=? AND date=? AND start_time<? AND end_time>?)",
    [memberId,s.date,s.end_time,s.start_time],'crew_double_booked'));
  guards.push(fieldGuard("NOT EXISTS(SELECT 1 FROM field_crew c JOIN field_shifts other ON other.id=c.shift_id WHERE c.member_id=? AND c.status!='standby' AND other.id!=? AND other.date=? AND other.start_time<? AND other.end_time>?)",
    [memberId,s.id,s.date,s.end_time,s.start_time],'crew_double_booked'));
  guards.push(fieldGuard("(SELECT COUNT(*) FROM field_crew WHERE shift_id=? AND member_id!=? AND status!='standby') < ?",
    [s.id,memberId,tank.capacity],'crew_at_capacity'));
  if (travel==='ride') guards.push(fieldGuard("(SELECT COUNT(*) FROM field_crew WHERE shift_id=? AND member_id!=? AND status!='standby' AND travel='ride') < ?",
    [s.id,memberId,tank.seats-1],'no_passenger_seat'));
  return guards;
}

async function fieldWritePlan(db,env,actor,b) {
  const guards=[], commands=[];
  const query=(sql,...values)=>db.prepare(sql).bind(...values);
  const requireManager=(feature,tank)=>{if (!fieldManage(actor,feature,tank)) fieldFail('forbidden',403)};
  if (b.action==='createTank') {
    if (!fieldCanCreateTank(actor)) fieldFail('forbidden',403);
    const owner=b.organiserId??actor.id, id=crypto.randomUUID();
    if (!fieldId(owner) || (owner!==actor.id && actor.positionId!=='admin')) fieldFail('forbidden',403);
    if (!Number.isInteger(b.seats)||b.seats<1||b.seats>100||!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>999) fieldFail('invalid_capacity');
    const name=fieldText(b.name,100);
    if (owner!==actor.id) guards.push(fieldGuard(fieldActiveRoleSQL,[owner,'organiser',id],'invalid_organiser',400));
    commands.push(query('INSERT INTO field_tanks(id,name,seats,capacity,organiser_id) VALUES(?,?,?,?,?)',id,name,b.seats,b.capacity,owner));
    return {id,guards,commands};
  }
  if (b.action==='createShift') {
    if (!fieldId(b.tankId)) fieldFail('invalid_tank');
    const tank=await query('SELECT * FROM field_tanks WHERE id=?',b.tankId).first();
    if (!tank || !fieldTankVisible(actor,tank)) fieldFail('not_found',404);
    requireManager('schedule',tank);
    if (!fieldDate(b.date)||!fieldClock(b.start)||!fieldClock(b.end)||b.start>=b.end) fieldFail('invalid_shift_times');
    const driver=b.driverId??null,id=crypto.randomUUID();
    if (driver!==null && !fieldId(driver)) fieldFail('invalid_driver');
    guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_shifts WHERE tank_id=? AND date=? AND start_time<? AND end_time>?)',
      [tank.id,b.date,b.end,b.start],'tank_double_booked'),...fieldDriverGuards(driver,tank.id,b.date,b.start,b.end,id));
    commands.push(query('INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to) VALUES(?,?,?,?,?,?,?,?,?,?)',
      id,tank.id,driver,driver?'assigned':'open',b.date,b.start,b.end,fieldText(b.pickup),fieldText(b.destination),fieldText(b.returnTo)));
    return {id,guards,commands};
  }
  if (!fieldId(b.shiftId) || !Number.isSafeInteger(b.version) || b.version<1) fieldFail('invalid_shift_version');
  if (b.action==='acceptOffer' || b.action==='declineOffer') {
    if (actor.role!=='driver') fieldFail('forbidden',403);
    const s=await query("SELECT s.* FROM field_shifts s JOIN field_driver_offers o ON o.shift_id=s.id WHERE s.id=? AND o.driver_id=? AND o.status='offered' AND s.driver_id IS NULL",b.shiftId,actor.id).first();
    if (!s) fieldFail('offer_unavailable',409);
    if (!positionAllows(actor,'signup','write',{tankId:s.tank_id,ownerId:actor.id,assignedIds:[actor.id]})) fieldFail('forbidden',403);
    guards.push(fieldGuard("EXISTS(SELECT 1 FROM field_shifts s JOIN field_driver_offers o ON o.shift_id=s.id WHERE s.id=? AND s.version=? AND s.driver_id IS NULL AND o.driver_id=? AND o.status='offered')",
      [s.id,b.version,actor.id],'offer_changed'));
    if (b.action==='acceptOffer') {
      guards.push(...fieldDriverGuards(actor.id,s.tank_id,s.date,s.start_time,s.end_time,s.id));
      commands.push(query("UPDATE field_shifts SET driver_id=?,driver_status='accepted',cover_needed=0,version=version+1 WHERE id=?",actor.id,s.id));
      commands.push(query("UPDATE field_driver_offers SET status=CASE WHEN driver_id=? THEN 'accepted' ELSE 'standby' END WHERE shift_id=? AND status='offered'",actor.id,s.id));
    } else {
      commands.push(query("UPDATE field_driver_offers SET status='declined' WHERE shift_id=? AND driver_id=?",s.id,actor.id));
      commands.push(query('UPDATE field_shifts SET version=version+1 WHERE id=?',s.id));
    }
    return {id:s.id,guards,commands};
  }
  const access=await fieldShiftAccess(env,actor,b.shiftId);
  if (!access) fieldFail('not_found',404);
  const {shift:s,tank,crew}=access;
  const my=crew.find(c=>c.member_id===actor.id);
  const selfContext={...access.context,ownerId:actor.id};
  const selfAllowed=positionAllows(actor,'signup','write',selfContext);
  guards.push(fieldGuard('EXISTS(SELECT 1 FROM field_shifts WHERE id=? AND version=?)',[s.id,b.version],'stale_version'));
  if (b.action==='editShift') {
    requireManager('schedule',tank);
    if (!fieldDate(b.date)||!fieldClock(b.start)||!fieldClock(b.end)||b.start>=b.end) fieldFail('invalid_shift_times');
    const pickup=fieldText(b.pickup),destination=fieldText(b.destination),returnTo=fieldText(b.returnTo);
    const timed=b.date!==s.date||b.start!==s.start_time||b.end!==s.end_time;
    const moved=pickup!==s.pickup,redirected=destination!==s.destination,returned=returnTo!==s.return_to;
    if (!timed && !moved && !redirected && !returned) fieldFail('no_changes');
    guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_custody WHERE shift_id=? AND released_at IS NOT NULL)',[s.id],'shift_completed'));
    if (timed) {
      guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_custody WHERE shift_id=?)',[s.id],'custody_in_progress'),
        // Keys pass in shift order. Ahead of a shift with custody this one could never be received.
        fieldGuard('NOT EXISTS(SELECT 1 FROM field_custody c JOIN field_shifts o ON o.id=c.shift_id WHERE c.tank_id=? AND o.id!=? AND (o.date>? OR (o.date=? AND o.start_time>?)))',
          [tank.id,s.id,b.date,b.date,b.start],'custody_order'),
        fieldGuard('NOT EXISTS(SELECT 1 FROM field_outreach_activities WHERE shift_id=?)',[s.id],'outreach_recorded'),
        fieldGuard('NOT EXISTS(SELECT 1 FROM field_shifts WHERE tank_id=? AND date=? AND start_time<? AND end_time>? AND id!=?)',
          [tank.id,b.date,b.end,b.start,s.id],'tank_double_booked'),
        ...fieldDriverGuards(s.driver_id,tank.id,b.date,b.start,b.end,s.id),
        fieldGuard("NOT EXISTS(SELECT 1 FROM field_crew me JOIN field_shifts o ON o.id!=me.shift_id AND o.date=? AND o.start_time<? AND o.end_time>? WHERE me.shift_id=? AND me.status!='standby' AND (o.driver_id=me.member_id OR EXISTS(SELECT 1 FROM field_crew c WHERE c.shift_id=o.id AND c.member_id=me.member_id AND c.status!='standby')))",
          [b.date,b.end,b.start,s.id],'crew_double_booked'));
      // Acceptance was for the old date and time, so everyone assigned confirms again. An open help report stays visible.
      commands.push(query("UPDATE field_crew SET status='assigned' WHERE shift_id=? AND status='accepted'",s.id),
        query("DELETE FROM field_checkins WHERE shift_id=? AND status!='help'",s.id));
    }
    // Travel estimates to a replaced meeting place no longer hold. Crew meeting on site travel to the destination.
    if (moved) commands.push(query("DELETE FROM field_travel_plans WHERE shift_id=? AND member_id NOT IN(SELECT member_id FROM field_crew WHERE shift_id=? AND travel='meet')",s.id,s.id));
    if (redirected) commands.push(query("DELETE FROM field_travel_plans WHERE shift_id=? AND member_id IN(SELECT member_id FROM field_crew WHERE shift_id=? AND travel='meet')",s.id,s.id));
    const status=timed && s.driver_id?'assigned':s.driver_status;
    commands.push(query('UPDATE field_shifts SET date=?,start_time=?,end_time=?,pickup=?,destination=?,return_to=?,driver_status=?,version=version+1 WHERE id=?',
      b.date,b.start,b.end,pickup,destination,returnTo,status,s.id));
    // The field_moved_shift trigger reissues notices for every other change. Destination is outside its columns.
    if (redirected && !timed && !moved && !returned) commands.push(
      query("UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=? AND kind IN ('assignment','pickup') AND cancelled_at IS NULL",s.id),
      query("INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT s.id,a.member_id,k.kind FROM field_shifts s JOIN (SELECT id AS shift_id,driver_id AS member_id FROM field_shifts WHERE driver_id IS NOT NULL UNION SELECT shift_id,member_id FROM field_crew WHERE status IN ('assigned','accepted')) a ON a.shift_id=s.id CROSS JOIN (SELECT 'assignment' AS kind UNION ALL SELECT 'pickup') k WHERE s.id=?",s.id));
  } else if (b.action==='addDriverOffer') {
    requireManager('schedule',tank);
    if (!fieldId(b.driverId) || b.driverId===s.driver_id) fieldFail('invalid_replacement_driver');
    guards.push(...fieldDriverGuards(b.driverId,tank.id,s.date,s.start_time,s.end_time,s.id));
    const status=s.driver_id?'standby':'offered';
    commands.push(query('INSERT INTO field_driver_offers(shift_id,driver_id,status) VALUES(?,?,?) ON CONFLICT(shift_id,driver_id) DO UPDATE SET status=excluded.status',s.id,b.driverId,status));
    commands.push(query('UPDATE field_shifts SET version=version+1,cover_needed=CASE WHEN driver_id IS NULL THEN 1 ELSE 0 END WHERE id=?',s.id));
  } else if (b.action==='assignDriver' || b.action==='acceptDriver' || b.action==='cancelDriver') {
    let driver=s.driver_id, status='accepted';
    if (b.action==='assignDriver') {
      requireManager('schedule',tank);
      if (b.driverId!==null && !fieldId(b.driverId)) fieldFail('invalid_driver');
      driver=b.driverId; status=driver?(driver===s.driver_id?s.driver_status:'assigned'):'open';
    } else {
      if (actor.role!=='driver' || actor.id!==s.driver_id || !selfAllowed) fieldFail('forbidden',403);
      if (b.action==='cancelDriver') { driver=null; status='open'; }
    }
    guards.push(...fieldDriverGuards(driver,tank.id,s.date,s.start_time,s.end_time,s.id));
    commands.push(query('UPDATE field_shifts SET driver_id=?,driver_status=?,cover_needed=?,version=version+1 WHERE id=?',driver,status,driver?0:1,s.id));
    if (!driver) {
      commands.push(query("UPDATE field_driver_offers SET status='offered' WHERE shift_id=? AND status='standby' AND driver_id IS NOT ?",s.id,s.driver_id));
      if (s.driver_id) commands.push(query("UPDATE field_driver_offers SET status='closed' WHERE shift_id=? AND driver_id=?",s.id,s.driver_id));
    } else {
      commands.push(query("UPDATE field_driver_offers SET status=CASE WHEN driver_id=? THEN 'accepted' ELSE 'standby' END WHERE shift_id=? AND status IN ('offered','standby')",driver,s.id));
    }
  } else {
    let memberId=actor.id;
    if (b.action==='assignCrew' || b.action==='removeCrew') {
      requireManager('crew',tank);
      memberId=b.memberId;
      if (!fieldId(memberId)) fieldFail('invalid_crew_member');
    } else if (actor.role!=='bochur' || !my || !selfAllowed) fieldFail('forbidden',403);
    if (b.action==='cancelCrew' || b.action==='removeCrew') {
      if (!crew.some(c=>c.member_id===memberId)) fieldFail('crew_member_not_assigned',409);
      commands.push(query('DELETE FROM field_crew WHERE shift_id=? AND member_id=?',s.id,memberId));
    } else {
      const current=crew.find(c=>c.member_id===memberId);
      const travel=b.action==='acceptCrew'?(b.travel??current.travel):b.travel;
      if (!fieldTravel(travel) || (b.standby!==undefined && typeof b.standby!=='boolean')) fieldFail('invalid_travel');
      if (b.action==='acceptCrew' && current.status==='standby') fieldFail('standby_not_assigned',409);
      const status=b.standby?'standby':(b.action==='acceptCrew'||current?.status==='accepted'?'accepted':'assigned');
      guards.push(...fieldCrewGuards(s,tank,memberId,travel,status));
      commands.push(query('INSERT INTO field_crew(shift_id,member_id,travel,status) VALUES(?,?,?,?) ON CONFLICT(shift_id,member_id) DO UPDATE SET travel=excluded.travel,status=excluded.status',
        s.id,memberId,travel,status));
    }
    commands.push(query('UPDATE field_shifts SET version=version+1 WHERE id=?',s.id));
  }
  return {id:s.id,guards,commands};
}

export async function fieldRosterRequest(req,env,account) {
  let duplicate=async()=>null;
  try {
    if (new URL(req.url).pathname!=='/api/field/roster') return json({error:'not_found'},404);
    if (req.method!=='GET' && crossOrigin(req)) return json({error:'origin_mismatch'},403);
    const actor=account??await currentAccount(req,env);
    if (!actor) return json({error:'sign_in_required'},401);
    if (actor.status!=='active') return json({error:'access_denied'},403);
    const db=env.DB;
    if (req.method==='GET') return json(await fieldReadRoster(db,actor));
    if (req.method!=='POST') return json({error:'method_not_allowed'},405,{Allow:'GET, POST'});
    const b=await accountBody(req);
    fieldAssertKeys(b);
    if (b.expectedMemberId!==undefined && b.expectedMemberId!==actor.id) fieldFail('account_changed',403);
    const payload=fieldCanon(b);
    duplicate=()=>fieldReplay(db,actor,b.requestId,payload);
    const replay=await duplicate();
    if (replay) return json(replay);
    // Capture the grant revision first. Re-read identity/grants for this operation then
    // test both revisions inside the same D1 transaction as the business constraints.
    const stamp=await db.prepare('SELECT version FROM account_positions WHERE id=?').bind(actor.positionId).first();
    const fresh=await currentAccount(req,env);
    if (!stamp || fresh?.status!=='active' || fresh.positionId!==actor.positionId || fresh.version!==actor.version) fieldFail('membership_changed',409);
    const plan=await fieldWritePlan(db,env,fresh,b);
    plan.guards.unshift(fieldGuard("EXISTS(SELECT 1 FROM account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role) WHERE m.id=? AND m.status='active' AND m.version=? AND p.id=? AND p.version=?)",
      [fresh.id,fresh.version,fresh.positionId,stamp.version],'membership_changed'));
    const clauses=plan.guards.map(g=>'('+g.sql+')'), values=plan.guards.flatMap(g=>g.values);
    const check=async()=>{
      const row=await db.prepare('SELECT '+clauses.map((c,i)=>c+' AS ok'+i).join(',')).bind(...values).first();
      const i=plan.guards.findIndex((_,i)=>!row['ok'+i]);
      if (i!==-1) fieldFail(plan.guards[i].code,plan.guards[i].status);
    };
    try {
      await check();
      // A failed CHECK rolls back every statement, including the idempotency record.
      await db.batch([db.prepare('INSERT INTO field_roster_requests(actor_id,request_id,payload,result_id,guard) VALUES(?,?,?,?,CASE WHEN '+clauses.join(' AND ')+' THEN 1 ELSE 0 END)')
        .bind(actor.id,b.requestId,payload,plan.id,...values),...plan.commands]);
    } catch(err) {
      const duplicate=await fieldReplay(db,actor,b.requestId,payload);
      if (duplicate) return json(duplicate);
      await check();
      if (/custody_in_progress|field_custody_locked/.test(String(err)+' '+String(err.cause))) fieldFail('custody_in_progress',409);
      throw err;
    }
    return json({id:plan.id},b.action.startsWith('create')?201:200);
  } catch(err) {
    if (err.message!=='request_id_reused') {
      try {const prior=await duplicate();if(prior)return json(prior);} catch(replayError) {err=replayError;}
    }
    return err.fieldStatus?json({error:err.message},err.fieldStatus):json({error:'field_roster_unavailable'},503);
  }
}
