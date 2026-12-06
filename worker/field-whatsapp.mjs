// Signed-in settings and scheduled local device queue. These handlers never contact a message service.
async function fieldWAOptOut(db,actorId) {
  await db.prepare(`UPDATE field_wa_subscriptions SET state='off',phone='',code_hash=NULL,verify_until=NULL,
    version=version+1 WHERE member_id=? AND state<>'off'`).bind(actorId).run();
}
async function fieldWASettings(req,env,member) {
  const actor=member||await currentAccount(req,env);
  if(!actor||actor.status!=='active') return json({error:'access_denied'},actor?403:401);
  const config=fieldWAConfig(env), db=env.DB;
  if(req.method==='POST') {
    if(crossOrigin(req))return json({error:'origin_mismatch'},403);
    const body=await accountBody(req);
    if(body?.action==='stop') {await fieldWAOptOut(db,actor.id);return json({stopped:true});}
    if(body?.action==='alert-preference') {
      if(!['admin','organiser'].includes(actor.role)||typeof body.organiserAlerts!=='boolean')return json({error:'invalid_preference'},400);
      const result=await db.prepare("UPDATE field_wa_subscriptions SET organiser_alerts=? WHERE member_id=? AND state='active' RETURNING member_id")
        .bind(body.organiserAlerts?1:0,actor.id).first();
      return result?json({saved:true}):json({error:'verify_number_first'},409);
    }
    // People type numbers with spaces, dashes, dots or brackets; only those are removed, anything else still fails.
    const phone=fieldWANumber(typeof body?.phone==='string'?body.phone.replace(/[\s().-]/g,''):body?.phone);
    if(!config.enabled)return json({error:'whatsapp_unconfigured'},503);
    if(body?.action!=='pair'||body.consent!==true||!phone)return json({error:'explicit_opt_in_required'},400);
    if(!config.allowed.has(phone))return json({error:'number_not_approved'},403);
    const code=fieldWAHex(crypto.getRandomValues(new Uint8Array(12)));
    const now=Math.floor(Date.now()/1000);
    const saved=await db.prepare(`INSERT INTO field_wa_subscriptions(member_id,phone,state,code_hash,verify_until,consent_at,organiser_alerts)
      SELECT ?,?,'pending',?,?,?,? WHERE EXISTS(SELECT 1 FROM account_members WHERE id=? AND status='active')
      ON CONFLICT(member_id) DO UPDATE SET phone=excluded.phone,state='pending',code_hash=excluded.code_hash,
      verify_until=excluded.verify_until,consent_at=excluded.consent_at,organiser_alerts=excluded.organiser_alerts,activated_at=NULL,version=version+1
      WHERE field_wa_subscriptions.state<>'pending' OR field_wa_subscriptions.consent_at<=? RETURNING member_id`)
      .bind(actor.id,phone,await fieldWAHash(code),now+600,now,['admin','organiser'].includes(actor.role)&&body.organiserAlerts===true?1:0,actor.id,now-30).first();
    if(!saved)return json({error:'wait_before_pairing_again'},429);
    return json({verificationText:'VERIFY '+code,businessNumber:'+'+fieldWANumber(env.FIELD_WA_BUSINESS_NUMBER),expiresIn:600});
  }
  if(req.method!=='GET')return json({error:'method_not_allowed'},405,{Allow:'GET, POST'});
  const sub=await db.prepare('SELECT state,organiser_alerts AS organiserAlerts,substr(phone,-4) AS lastFour,verify_until AS verifyUntil FROM field_wa_subscriptions WHERE member_id=?').bind(actor.id).first();
  const deliveries=(await db.prepare(`SELECT w.state,w.updated_at AS at,r.kind FROM field_wa_outbox w
    JOIN field_reminders r ON r.id=w.reminder_id WHERE w.recipient_id=? ORDER BY w.updated_at DESC LIMIT 20`).bind(actor.id).all()).results;
  const replies=(await db.prepare(`SELECT body,received_at AS at FROM field_wa_incoming WHERE member_id=? AND processed=1
    ORDER BY received_at DESC LIMIT 20`).bind(actor.id).all()).results;
  const operation=actor.role==='admin'&&actor.positionId==='admin'?{bindings:config.readiness,relay:await fieldWARelayStatus(db,Math.floor(Date.now()/1000)),events:
    (await db.prepare('SELECT state,COUNT(*) AS count FROM field_wa_outbox GROUP BY state ORDER BY state').all()).results}:null;
  return json({enabled:config.enabled,canReceiveOrganiserAlerts:['organiser','admin'].includes(actor.role),operation,subscription:sub||{state:'off'},deliveries,replies});
}

export async function fieldWhatsAppRequest(req,env,member) {
  if(new URL(req.url).pathname!=='/api/field/whatsapp')return json({error:'not_found'},404);
  return fieldWASettings(req,env,member);
}

function fieldWAMessage(row,env,zone) {
  const format=stamp=>new Intl.DateTimeFormat(fieldCommunity(env).locale,{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(stamp);
  const when=fieldStatusInstant(row.date,row.kind==='handover'?row.end_time:row.start_time,zone);
  const tank=row.tank_name;
  if(row.kind==='help')return [row.source_name+' needs help on '+tank+'.',format(row.created_at*1000),
    'Meeting point: '+(row.detail_place||'Not supplied'),'Reply to this alert with ACK to acknowledge.'].join('\n');
  if(row.kind==='removed'||row.kind==='assignment')return [(row.kind==='removed'?'Assignment removed':'Shift assigned')+' · '+tank,
    format(when),'Open your Fieldbook for current details.'].join('\n');
  const place=row.kind==='handover'?row.return_to:row.travel==='meet'?row.destination:row.pickup;
  const hasPlan=row.kind==='pickup' && row.drive_minutes!=null;
  return [tank+' · '+(row.kind==='handover'?'Key handover':'Pickup'),format(when),'Meeting point: '+place,
    'Travel: '+(hasPlan?row.drive_minutes+' minutes (your estimate)':'Estimate not supplied'),
    'Leave by: '+(hasPlan?format(when-row.drive_minutes*60000):'Check your departure time'),
    'Directions: https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(place),
    'Reply to this reminder with ACK to acknowledge.'].join('\n');
}

export async function fieldWhatsAppTick(env,clock=Date.now()) {
  const db=env.DB,config=fieldWAConfig(env);
  if(!db||!config.enabled)return {enabled:false,queued:0};
  const seconds=Math.floor(clock/1000), zone=fieldCommunity(env).timeZone;
  // A leased job may have reached the linked phone; only the private relay can reconcile it.
  await db.prepare("UPDATE field_wa_outbox SET state='unknown',updated_at=? WHERE state='sending' AND started_at<?")
    .bind(seconds,seconds-120).run();
  const recipients=(await db.prepare(`SELECT r.id AS reminder_id,r.kind,r.created_at,r.recipient_id,r.acknowledged_at,
      s.date,s.start_time,s.end_time,s.tank_id,s.driver_id,s.pickup,s.destination,s.return_to,c.travel,c.status AS crew_status,
      t.organiser_id,t.name AS tank_name,r.source_id,r.detail_place,p.drive_minutes,p.lead_minutes,
      COALESCE(NULLIF(reporter.profile_name,''),reporter.name) AS source_name,m.role,m.position_id,m.status,
      sub.organiser_alerts,sub.version,sub.phone,sub.activated_at
    FROM field_reminders r JOIN field_shifts s ON s.id=r.shift_id JOIN field_tanks t ON t.id=s.tank_id
    JOIN account_members m ON m.id=r.recipient_id AND m.status='active'
    JOIN field_wa_subscriptions sub ON sub.member_id=r.recipient_id AND sub.state='active'
    LEFT JOIN account_members reporter ON reporter.id=r.source_id
    LEFT JOIN field_travel_plans p ON p.shift_id=s.id AND p.member_id=m.id
    LEFT JOIN field_crew c ON c.shift_id=s.id AND c.member_id=m.id
    LEFT JOIN field_wa_outbox w ON w.reminder_id=r.id AND w.subscription_version=sub.version
    WHERE r.cancelled_at IS NULL AND r.acknowledged_at IS NULL AND
      w.id IS NULL
    ORDER BY r.created_at,r.id`).all()).results;
  let queued=0;
  for(const row of recipients) {
    if(row.kind==='help') {
      if(!row.organiser_alerts||row.recipient_id!==row.organiser_id||!['organiser','admin'].includes(row.role))continue;
      const source=row.source_id;
      const present=await db.prepare(`SELECT 1 FROM field_reminders r JOIN field_shifts s ON s.id=r.shift_id
        WHERE r.id=? AND (s.driver_id=? OR EXISTS(SELECT 1 FROM field_crew c WHERE c.shift_id=s.id AND c.member_id=? AND c.status IN ('assigned','accepted')))`)
        .bind(row.reminder_id,source,source).first();
      if(!present)continue;
      const position=await resolveAccountPosition(env,row.position_id||row.role);
      if(!position||!positionAllows({id:row.recipient_id,status:row.status,role:row.role,positionId:position.id,
        tank:position.tank,effectiveGrants:position.grants},'checkins','read',{tankId:row.tank_id,ownerId:row.organiser_id,assignedIds:[row.organiser_id]}))continue;
    }else if(row.kind!=='removed' && !(row.role==='driver' && row.recipient_id===row.driver_id) &&
      !(row.role==='bochur' && ['assigned','accepted'].includes(row.crew_status)))continue;
    const {due}=fieldReminderWhen(row,zone,clock);
    const end=fieldStatusInstant(row.date,row.end_time,zone);
    if(!Number.isFinite(due)||due>clock||due<row.activated_at*1000||!config.allowed.has(row.phone)||
       clock-due>86400000 || (['pickup','assignment'].includes(row.kind) && clock>=end))continue;
    if(queued>=50)break;
    const validUntil=Math.floor(Math.min(due+86400000,['pickup','assignment'].includes(row.kind)?end:Infinity)/1000);
    const saved=await db.prepare(`INSERT OR IGNORE INTO field_wa_outbox(reminder_id,recipient_id,subscription_version,body,valid_until)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM field_reminders WHERE id=? AND cancelled_at IS NULL AND acknowledged_at IS NULL)`)
      .bind(row.reminder_id,row.recipient_id,row.version,fieldWAMessage(row,env,zone),validUntil,row.reminder_id).run();
    if(saved.meta?.changes!==0)queued++;
  }
  return {enabled:true,queued};
}
