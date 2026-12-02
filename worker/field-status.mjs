// Field check-ins and reminders belong to signed-in account members. A tank has one current GPS fix.
const fieldStatusNames = {
  on_the_way: 'On my way', arrived: 'Arrived', moving: 'On the move',
  waiting: 'Waiting here', late: 'Running late', help: 'Need help'
};
// Rosters store wall-clock minutes. Resolve them in the deployment's IANA timezone;
// a skipped minute has no instant, and an ambiguous minute uses its first occurrence.
function fieldStatusInstant(date,time,zone) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d$/.test(time)) return NaN;
  const wall=Date.parse(date+'T'+time+':00Z');
  if(!Number.isFinite(wall)) return NaN;
  const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const localMinute=instant=>{
    const p=Object.fromEntries(formatter.formatToParts(instant).map(v=>[v.type,v.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
  };
  const candidates=[];
  for (const probe of [wall-86400000,wall+86400000]) {
    const offset=Date.parse(localMinute(probe)+':00Z')-probe;
    const instant=wall-offset;
    if(localMinute(instant)===date+'T'+time) candidates.push(instant);
  }
  return candidates.length?Math.min(...candidates):NaN;
}

export async function fieldStatusTick(env,now=Date.now()) {
  if (env.DB) await env.DB.prepare('DELETE FROM field_locations WHERE expires_at<=?').bind(now).run();
}

function fieldStatusRights(actor,link) {
  const {shift,crew,context}=link;
  const own={...context,ownerId:actor.id};
  const driver=actor.role==='driver' && shift.driver_id===actor.id;
  const crewMember=actor.role==='bochur' && crew.some(c=>c.member_id===actor.id && ['assigned','accepted'].includes(c.status));
  const manager=['admin','organiser'].includes(actor.role) && positionAllows(actor,'checkins','read',context);
  return {
    driver,crewMember,manager,
    read: manager || (driver && positionAllows(actor,'checkins','read',own)) ||
      (crewMember && positionAllows(actor,'tasks','read',own)),
    post: (driver && positionAllows(actor,'checkins','write',own)) ||
      (crewMember && positionAllows(actor,'tasks','write',own)),
    help: (driver || crewMember) && positionAllows(actor,'sos','write',own)
  };
}

const fieldStatusAssignment = `EXISTS (
  SELECT 1 FROM field_shifts s JOIN account_members m ON m.id=?
  WHERE s.id=? AND m.status='active' AND m.version=? AND (
    (s.driver_id=m.id AND m.role='driver') OR
    (m.role='bochur' AND EXISTS(SELECT 1 FROM field_crew c WHERE c.shift_id=s.id AND
      c.member_id=m.id AND c.status IN ('assigned','accepted')))
  )
)`;
const fieldStatusCustody = `EXISTS (
  SELECT 1 FROM field_custody h JOIN field_shifts s ON s.id=h.shift_id
  WHERE h.shift_id=? AND h.driver_id=? AND s.driver_id=h.driver_id AND h.received_at IS NOT NULL
  AND h.released_at IS NULL AND s.version=?
)`;
function fieldStatusGuard(actor,shift) { return [actor.id,shift.id,actor.version]; }
async function fieldStatusCanShare(db,actor,shift,now,zone) {
  if (now<fieldStatusInstant(shift.date,shift.start_time,zone) || !(now<fieldStatusInstant(shift.date,shift.end_time,zone))) return false;
  return !!await db.prepare('SELECT 1 WHERE '+fieldStatusCustody).bind(shift.id,actor.id,shift.version).first();
}

async function fieldStatusRead(db,actor,link,rights,zone) {
  const s=link.shift, now=Date.now();
  const checks=(await db.prepare(`SELECT c.member_id AS memberId,COALESCE(NULLIF(m.profile_name,''),m.name) AS name,
    c.status,c.place,c.eta,c.drive_minutes AS driveMinutes,c.updated_at AS updatedAt FROM field_checkins c JOIN account_members m ON m.id=c.member_id
    WHERE c.shift_id=? AND m.status='active' ORDER BY c.updated_at DESC`).bind(s.id).all()).results;
  let location=null;
  if (rights.manager || rights.driver) {
    location=await db.prepare(`SELECT l.member_id AS memberId,l.latitude,l.longitude,l.accuracy,l.observed_at AS observedAt,l.expires_at AS expiresAt
      FROM field_locations l JOIN field_custody h ON h.shift_id=l.shift_id AND h.driver_id=l.member_id AND h.released_at IS NULL
      JOIN field_shifts s ON s.id=l.shift_id AND s.driver_id=l.member_id
      JOIN account_members m ON m.id=l.member_id AND m.status='active' AND m.role='driver'
      WHERE l.shift_id=? AND l.expires_at>?`).bind(s.id,now).first();
  }
  const canShare=rights.driver && rights.post && await fieldStatusCanShare(db,actor,s,now,zone);
  let counterpart=null;
  if (rights.driver || rights.manager) {
    // Adjacent assignments on this tank share check-in text only during an actual key exchange.
    // Custody links identify the outgoing driver; a removed member cannot open the shift.
    counterpart=await db.prepare(`SELECT c.status,c.place,c.eta,c.drive_minutes AS driveMinutes,c.updated_at AS updatedAt,
        COALESCE(NULLIF(m.profile_name,''),m.name) AS name FROM field_checkins c
      JOIN field_custody outgoing ON outgoing.shift_id=c.shift_id AND outgoing.driver_id=c.member_id
      JOIN account_members m ON m.id=c.member_id AND m.status='active' AND m.role='driver'
      WHERE outgoing.tank_id=? AND c.shift_id<>? AND outgoing.received_at IS NOT NULL AND
        (outgoing.released_at IS NULL OR EXISTS(SELECT 1 FROM field_custody incoming
           WHERE incoming.shift_id=? AND incoming.prior_shift_id=outgoing.shift_id AND incoming.released_at IS NULL))
        AND ?=(SELECT next.id FROM field_shifts next JOIN field_shifts prev ON prev.id=outgoing.shift_id
           WHERE next.tank_id=prev.tank_id AND (next.date,next.start_time,next.id)>(prev.date,prev.start_time,prev.id)
           ORDER BY next.date,next.start_time,next.id LIMIT 1)
      ORDER BY c.updated_at DESC LIMIT 1`).bind(s.tank_id,s.id,s.id,s.id).first();
    if(!counterpart) counterpart=await db.prepare(`SELECT c.status,c.place,c.eta,c.drive_minutes AS driveMinutes,c.updated_at AS updatedAt,
        COALESCE(NULLIF(m.profile_name,''),m.name) AS name FROM field_custody outgoing
      JOIN field_shifts prev ON prev.id=outgoing.shift_id JOIN field_shifts incoming ON incoming.id=(
        SELECT n.id FROM field_shifts n WHERE n.tank_id=prev.tank_id AND (n.date,n.start_time,n.id)>(prev.date,prev.start_time,prev.id)
        ORDER BY n.date,n.start_time,n.id LIMIT 1)
      JOIN field_checkins c ON c.shift_id=incoming.id AND c.member_id=incoming.driver_id
      JOIN account_members m ON m.id=c.member_id AND m.status='active' AND m.role='driver'
      WHERE outgoing.shift_id=? AND outgoing.received_at IS NOT NULL AND outgoing.released_at IS NULL`).bind(s.id).first();
  }
  const plan=await db.prepare('SELECT drive_minutes AS driveMinutes,lead_minutes AS leadMinutes FROM field_travel_plans WHERE shift_id=? AND member_id=?')
    .bind(s.id,actor.id).first();
  const scheduled=fieldStatusInstant(s.date,s.start_time,zone);
  const help=rights.help?await db.prepare(`SELECT r.created_at AS reportedAt,r.acknowledged_at AS acknowledgedAt
    FROM field_reminders r JOIN field_shifts s ON s.id=r.shift_id JOIN field_tanks t ON t.id=s.tank_id
    WHERE r.shift_id=? AND r.kind='help' AND r.source_id=? AND r.recipient_id=t.organiser_id AND r.cancelled_at IS NULL
    ORDER BY r.created_at DESC LIMIT 1`).bind(s.id,actor.id).first():null;
  const travelPlan=plan && Number.isFinite(scheduled)?{...plan,leaveAt:scheduled-plan.driveMinutes*60000,notifyAt:scheduled-(plan.driveMinutes+plan.leadMinutes)*60000}:null;
  return json({checks,counterpart,location,travelPlan,help,canShare,canPost:rights.post,canHelp:rights.help,ownMemberId:actor.id});
}

async function fieldStatusPost(db,actor,link,rights,body,zone) {
  const s=link.shift, now=Date.now(), opts=fieldStatusGuard(actor,s);
  if(body.action==='travel-plan') {
    if(!rights.post)return json({error:'forbidden'},403);
    const {driveMinutes,leadMinutes}=body;
    if(!Number.isInteger(driveMinutes)||driveMinutes<0||driveMinutes>1440||!Number.isInteger(leadMinutes)||leadMinutes<0||leadMinutes>720)
      return json({error:'invalid_travel_plan'},400);
    const changed=await db.prepare(`INSERT INTO field_travel_plans(shift_id,member_id,drive_minutes,lead_minutes)
      SELECT ?,?,?,? WHERE `+fieldStatusAssignment+` ON CONFLICT(shift_id,member_id) DO UPDATE
      SET drive_minutes=excluded.drive_minutes,lead_minutes=excluded.lead_minutes RETURNING member_id`)
      .bind(s.id,actor.id,driveMinutes,leadMinutes,...opts).first();
    return changed?json({saved:true}):json({error:'assignment_changed'},409);
  }
  if (body.action==='checkin') {
    const status=body.status, place=body.place??'', eta=body.eta??'', event=body.eventId, drive=body.driveMinutes??null;
    if (!(status==='help'?rights.help:rights.post)) return json({error:'forbidden'},403);
    if (!Object.hasOwn(fieldStatusNames,status) || typeof place!=='string' || place.length>160 ||
      typeof eta!=='string' || (eta && !/^([01]\d|2[0-3]):[0-5]\d$/.test(eta)) ||
      (drive!==null && (!Number.isInteger(drive)||drive<0||drive>1440)) || typeof event!=='string' || !/^[\w-]{8,80}$/.test(event)) return json({error:'invalid_checkin'},400);
    const unseen='NOT EXISTS(SELECT 1 FROM field_status_receipts WHERE shift_id=? AND member_id=? AND event_id=?)';
    const key=[s.id,actor.id,event];
    const statements=[db.prepare(`INSERT INTO field_checkins(shift_id,member_id,status,place,eta,drive_minutes,event_id,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE `+fieldStatusAssignment+' AND '+unseen+` ON CONFLICT(shift_id,member_id) DO UPDATE SET
      status=excluded.status,place=excluded.place,eta=excluded.eta,drive_minutes=excluded.drive_minutes,event_id=excluded.event_id,updated_at=excluded.updated_at
      WHERE field_checkins.event_id<>excluded.event_id`).bind(s.id,actor.id,status,place.trim(),eta,drive,event,new Date(now).toISOString(),...opts,...key)];
    if(status==='help') {
      statements.push(db.prepare(`UPDATE field_reminders SET cancelled_at=unixepoch()
        WHERE shift_id=? AND source_id=? AND kind='help' AND cancelled_at IS NULL AND `+fieldStatusAssignment+' AND '+unseen)
        .bind(s.id,actor.id,...opts,...key));
      statements.push(db.prepare(`INSERT INTO field_reminders(shift_id,recipient_id,kind,source_id,last_event,detail_place)
        SELECT ?,m.id,'help',?,?,? FROM account_members m JOIN field_tanks t ON t.id=?
        WHERE m.status='active' AND (m.id=t.organiser_id OR m.role='admin') AND `+fieldStatusAssignment+' AND '+unseen)
        .bind(s.id,actor.id,event,place.trim(),s.tank_id,...opts,...key));
    }
    statements.push(db.prepare('INSERT OR IGNORE INTO field_status_receipts(shift_id,member_id,event_id) SELECT ?,?,? WHERE '+fieldStatusAssignment)
      .bind(...key,...opts));
    await db.batch(statements);
    const confirmed=await db.prepare('SELECT 1 FROM field_status_receipts WHERE shift_id=? AND member_id=? AND event_id=?')
      .bind(...key).first();
    return confirmed?json({recorded:true}):json({error:'assignment_changed'},409);
  }
  if (!rights.driver || !rights.post) return json({error:'forbidden'},403);
  if (!await fieldStatusCanShare(db,actor,s,now,zone)) return json({error:'outside_active_custody'},409);
  if (body.action==='consent') {
    const token=crypto.randomUUID(), expires=fieldStatusInstant(s.date,s.end_time,zone);
    const saved=await db.prepare(`INSERT INTO field_locations(shift_id,member_id,consent_id,expires_at)
      SELECT ?,?,?,? WHERE `+fieldStatusAssignment+' AND '+fieldStatusCustody+` ON CONFLICT(shift_id) DO UPDATE SET
      member_id=excluded.member_id,consent_id=excluded.consent_id,expires_at=excluded.expires_at,
      latitude=NULL,longitude=NULL,accuracy=NULL,observed_at=NULL RETURNING shift_id`)
      .bind(s.id,actor.id,token,expires,...opts,s.id,actor.id,s.version).first();
    return saved?json({consentId:token,expiresAt:expires}):json({error:'assignment_changed'},409);
  }
  if(body.action==='can-sample') {
    if(typeof body.consentId!=='string')return json({error:'invalid_consent'},400);
    const active=await db.prepare(`SELECT 1 FROM field_locations WHERE shift_id=? AND member_id=? AND consent_id=? AND expires_at>?
      AND `+fieldStatusAssignment+' AND '+fieldStatusCustody).bind(s.id,actor.id,body.consentId,now,...opts,s.id,actor.id,s.version).first();
    return active?json({active:true}):json({error:'consent_ended_or_stale'},409);
  }
  if(body.action!=='location') return json({error:'invalid_action'},400);
  const {latitude,longitude,accuracy,observedAt,consentId}=body;
  if (![latitude,longitude,accuracy,observedAt].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(longitude)>180||
      accuracy<0||!Number.isSafeInteger(observedAt)||observedAt<=now-15*60000||observedAt>now+60000||typeof consentId!=='string')
    return json({error:'invalid_location'},400);
  const updated=await db.prepare(`UPDATE field_locations SET latitude=?,longitude=?,accuracy=?,observed_at=?
    WHERE shift_id=? AND member_id=? AND consent_id=? AND expires_at>? AND
     (observed_at IS NULL OR observed_at<=?) AND `+fieldStatusAssignment+' AND '+fieldStatusCustody+' RETURNING shift_id')
    .bind(latitude,longitude,accuracy,observedAt,s.id,actor.id,consentId,now,observedAt,...opts,s.id,actor.id,s.version).first();
  return updated?json({recorded:true}):json({error:'consent_ended_or_stale'},409);
}

function fieldReminderWhen(row,zone,now) {
  const planned=fieldStatusInstant(row.date,row.kind==='handover'?row.end_time:row.start_time,zone);
  const timed=row.kind==='pickup'||row.kind==='handover';
  return {
    due:timed?planned-(row.kind==='pickup' && row.drive_minutes!=null?row.drive_minutes+row.lead_minutes:30)*60000:row.created_at*1000,
    late:row.acknowledged_at==null && ((timed||row.kind==='assignment') && planned<=now || row.kind==='help')
  };
}

async function fieldStatusReminders(env,actor,body,zone) {
  const db=env.DB, now=Date.now();
  if(body) {
    if(body.action!=='ack' || typeof body.id!=='string' || !/^[a-f\d]{32}$/.test(body.id)) return json({error:'invalid_acknowledgement'},400);
    const saved=await db.prepare(`UPDATE field_reminders SET acknowledged_at=COALESCE(acknowledged_at,unixepoch())
      WHERE id=? AND recipient_id=? AND cancelled_at IS NULL AND EXISTS(
        SELECT 1 FROM account_members WHERE id=? AND status='active' AND version=?) RETURNING id`)
      .bind(body.id,actor.id,actor.id,actor.version).first();
    if(!saved) return json({error:'reminder_unavailable'},404);
  }
  const roleManager=actor.role==='admin'||actor.role==='organiser';
  const rows=(await db.prepare(`SELECT r.*,p.drive_minutes,p.lead_minutes,s.date,s.start_time,s.end_time,s.tank_id,t.name AS tank_name,
      s.driver_id,t.organiser_id,COALESCE(NULLIF(m.profile_name,''),m.name) AS recipient,
      COALESCE(NULLIF(h.profile_name,''),h.name) AS source FROM field_reminders r
    JOIN field_shifts s ON s.id=r.shift_id JOIN field_tanks t ON t.id=s.tank_id
    JOIN account_members m ON m.id=r.recipient_id AND m.status='active'
    LEFT JOIN field_travel_plans p ON p.shift_id=s.id AND p.member_id=r.recipient_id
    LEFT JOIN account_members h ON h.id=r.source_id
    WHERE r.cancelled_at IS NULL AND (r.recipient_id=? OR (? AND (t.organiser_id=? OR t.id=? OR ?) AND
      r.acknowledged_at IS NULL AND r.kind IN ('assignment','pickup','handover','help')))
    ORDER BY s.date DESC,s.start_time DESC,r.created_at DESC,r.id`).bind(actor.id,roleManager?1:0,actor.id,actor.tank||'',actor.role==='admin'?1:0).all()).results;
  const personal=[],escalations=[];
  for(const r of rows) {
    const own=r.recipient_id===actor.id;
    const context=fieldTankContext({id:r.tank_id,organiser_id:r.organiser_id},r.driver_id,[],actor);
    const manage=roleManager && positionAllows(actor,'checkins','read',context);
    if(!own && !manage || r.kind==='help' && !manage)continue;
    const {due,late}=fieldReminderWhen(r,zone,now);
    if(!Number.isFinite(due)||due>now)continue;
    const item={id:r.id,shiftId:r.shift_id,kind:r.kind,tank:r.tank_name,date:r.date,time:r.kind==='handover'?r.end_time:r.start_time,
      recipient:r.recipient,source:r.source,place:r.detail_place,dueAt:new Date(due).toISOString(),acknowledgedAt:r.acknowledged_at?new Date(r.acknowledged_at*1000).toISOString():null};
    if(own) personal.push(item);
    if(manage && !own && late && r.kind!=='help') escalations.push(item);
  }
  return json({personal,escalations,channel:'in_app',refreshSeconds:60});
}

export async function fieldStatusRequest(request,env,member) {
  const path=new URL(request.url).pathname, reminder=path==='/api/field/reminders';
  const shiftPath=/^\/api\/field\/status\/([\w-]{1,80})$/.exec(path);
  if(!reminder && !shiftPath) return json({error:'not_found'},404);
  if(!['GET','POST'].includes(request.method)) return json({error:'method_not_allowed'},405,{Allow:'GET, POST'});
  if(request.method==='POST'&&crossOrigin(request)) return json({error:'origin_mismatch'},403);
  const actor=member||await currentAccount(request,env);
  if(!actor || actor.status!=='active') return json({error:'access_denied'},actor?403:401);
  const zone=fieldCommunity(env).timeZone;
  let body=null;
  if(request.method==='POST') {
    body=await accountBody(request);
    if(!body) return json({error:'invalid_request'},400);
  }
  await fieldStatusTick(env);
  if(reminder) return fieldStatusReminders(env,actor,body,zone);
  const id=shiftPath[1];
  // Stopping by owner needs no current read grant. An expired or lost assignment is safe to stop again.
  if(body?.action==='stop') {
    if(body.consentId!==undefined && typeof body.consentId!=='string')return json({error:'invalid_consent'},400);
    await env.DB.prepare('DELETE FROM field_locations WHERE shift_id=? AND member_id=? AND (? IS NULL OR consent_id=?)')
      .bind(id,actor.id,body.consentId??null,body.consentId??null).run();
    return json({stopped:true});
  }
  const link=await fieldShiftAccess(env,actor,id);
  if(!link) return json({error:'not_found'},404);
  const rights=fieldStatusRights(actor,link);
  if(!rights.read && !(body?.status==='help' && rights.help)) return json({error:'forbidden'},403);
  return body?fieldStatusPost(env.DB,actor,link,rights,body,zone):fieldStatusRead(env.DB,actor,link,rights,zone);
}
