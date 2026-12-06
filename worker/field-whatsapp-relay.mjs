// Private fieldbook protocol for a local linked-device relay. This module contains no send transport.
const fieldWANumber=value=>typeof value==='string'&&/^\+?[1-9]\d{7,14}$/.test(value)?value.replace(/^\+/,''):'';
const fieldWAHex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
async function fieldWAHash(v){return fieldWAHex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)));}
const fieldWAAllowed=env=>new Set(String(env.FIELD_WA_APPROVED_NUMBERS||'').split(',').map(s=>fieldWANumber(s.trim())).filter(Boolean));
function fieldWAConfig(env) {
  const allowed=fieldWAAllowed(env);
  const readiness={sendingEnabled:env.FIELD_WA_ENABLE_SEND==='true',approvedNumbers:allowed.size>0,
    businessNumber:!!fieldWANumber(env.FIELD_WA_BUSINESS_NUMBER),relayToken:typeof env.FIELD_WA_RELAY_TOKEN==='string'&&env.FIELD_WA_RELAY_TOKEN.length>=32};
  return {allowed,readiness,enabled:Object.values(readiness).every(Boolean)};
}

async function fieldWAInbound(env,msg,config) {
  const phone=fieldWANumber(msg.from),id=msg.id;
  if(!phone||typeof id!=='string'||id.length>512||!id)return;
  const raw=msg.body;
  if(typeof raw!=='string'||!raw.trim())return;
  const body=raw.trim().slice(0,1000), now=Math.floor(Date.now()/1000), db=env.DB;
  if(/^VERIFY [a-f0-9]{24}$/i.test(body)) {
    if(!config.enabled||!config.allowed.has(phone))return;
    // activated_at must share created_at's clock (the database), or a first alert can be judged older than consent.
    await db.prepare(`UPDATE field_wa_subscriptions SET state='active',code_hash=NULL,verify_until=NULL,activated_at=unixepoch(),version=version+1
      WHERE phone=? AND state='pending' AND verify_until>=? AND code_hash=? AND EXISTS(
         SELECT 1 FROM account_members a WHERE a.id=member_id AND a.status='active')
      AND NOT EXISTS(SELECT 1 FROM field_wa_subscriptions q WHERE q.phone=? AND q.state='active' AND q.member_id<>field_wa_subscriptions.member_id)`)
      .bind(phone,now,await fieldWAHash(body.slice(7).toLowerCase()),phone).run();
    return;
  }
  const sub=await db.prepare(`SELECT sub.member_id,sub.version,sub.activated_at FROM field_wa_subscriptions sub JOIN account_members m ON m.id=sub.member_id
    WHERE sub.phone=? AND sub.state='active' AND m.status='active'`).bind(phone).first();
  if(!sub || !Number.isSafeInteger(Number(msg.timestamp)) || Number(msg.timestamp)<sub.activated_at)return;
  if(/^(stop|unsubscribe|cancel)$/i.test(body)) {
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO field_wa_incoming(message_id,member_id,body,received_at)
        VALUES(?,?,?,?)`).bind(id,sub.member_id,'STOP',now),
      db.prepare(`UPDATE field_wa_subscriptions SET state='off',phone='',code_hash=NULL,verify_until=NULL,version=version+1
        WHERE member_id=? AND version=? AND state='active' AND EXISTS(
          SELECT 1 FROM field_wa_incoming WHERE message_id=? AND member_id=? AND processed=0)`)
        .bind(sub.member_id,sub.version,id,sub.member_id),
      db.prepare('UPDATE field_wa_incoming SET processed=1 WHERE message_id=? AND member_id=? AND processed=0').bind(id,sub.member_id)
    ]);
    return;
  }
  if(!config.enabled||!config.allowed.has(phone))return;
  const contextId=typeof msg.replyTo==='string'?msg.replyTo:'';
  const dbGuard=`EXISTS(SELECT 1 FROM field_wa_subscriptions WHERE member_id=? AND version=? AND state='active')`;
  const insert=db.prepare(`INSERT OR IGNORE INTO field_wa_incoming(message_id,member_id,reminder_id,body,received_at)
    SELECT ?,?,(SELECT w.reminder_id FROM field_wa_outbox w JOIN field_reminders r ON r.id=w.reminder_id
    WHERE w.provider_id=? AND w.recipient_id=? AND w.subscription_version=? AND r.cancelled_at IS NULL),?,? WHERE `+dbGuard)
    .bind(id,sub.member_id,contextId,sub.member_id,sub.version,body,now,sub.member_id,sub.version);
  const steps=[insert];
  if(/^(ack|acknowledge|acknowledged|yes|confirmed)$/i.test(body))steps.push(db.prepare(`UPDATE field_reminders SET acknowledged_at=COALESCE(acknowledged_at,?)
    WHERE id=(SELECT reminder_id FROM field_wa_incoming WHERE message_id=? AND processed=0) AND recipient_id=? AND cancelled_at IS NULL`).bind(now,id,sub.member_id));
  steps.push(db.prepare('UPDATE field_wa_incoming SET processed=1 WHERE message_id=? AND processed=0').bind(id));
  await db.batch(steps);
}

const fieldWALeaseJoins=`FROM field_wa_outbox w JOIN field_reminders r ON r.id=w.reminder_id
 JOIN field_shifts s ON s.id=r.shift_id JOIN field_tanks t ON t.id=s.tank_id
 JOIN field_wa_subscriptions sub ON sub.member_id=w.recipient_id AND sub.version=w.subscription_version AND sub.state='active'
 JOIN account_members m ON m.id=w.recipient_id AND m.status='active'
 LEFT JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role)
 WHERE r.cancelled_at IS NULL AND r.acknowledged_at IS NULL AND w.valid_until>=? AND sub.phone IN (
   SELECT value FROM json_each(?)) AND (r.kind='removed' OR
  (r.kind='help' AND sub.organiser_alerts=1 AND t.organiser_id=m.id AND m.role IN ('admin','organiser')
    AND (m.role='admin' OR ((p.tank='' OR p.tank=s.tank_id) AND
      COALESCE(json_extract(p.grants_json,'$.checkins'),CASE WHEN p.grants_json IS NULL THEN 'read:assigned' ELSE 'none' END)
      IN ('read:assigned','write:assigned','read:own','write:own','read:fleet','write:fleet')))
    AND EXISTS(SELECT 1 FROM account_members reporter WHERE reporter.id=r.source_id AND reporter.status='active' AND
      ((reporter.role='driver' AND s.driver_id=reporter.id) OR (reporter.role='bochur' AND EXISTS(
        SELECT 1 FROM field_crew c WHERE c.shift_id=s.id AND c.member_id=reporter.id AND c.status IN ('assigned','accepted'))))))
  OR (r.kind IN ('assignment','pickup','handover') AND ((m.role='driver' AND s.driver_id=m.id) OR
     (m.role='bochur' AND EXISTS(SELECT 1 FROM field_crew c WHERE c.shift_id=s.id AND c.member_id=m.id AND c.status IN ('assigned','accepted'))))))`;

async function fieldWALease(env,config,seconds) {
  if(!config.enabled)return null;
  const allowed=JSON.stringify([...config.allowed]),db=env.DB;
  // Claim once, and never automatically lease a sending or unknown record again.
  const row=await db.prepare(`UPDATE field_wa_outbox SET state='sending',lease_id=lower(hex(randomblob(16))),started_at=?,updated_at=?,attempts=attempts+1
    WHERE id=(SELECT w.id `+fieldWALeaseJoins+` AND w.state IN ('pending','retry') AND w.next_at<=?
      ORDER BY CASE WHEN r.kind='help' THEN 0 ELSE 1 END,w.next_at,w.id LIMIT 1) RETURNING id AS jobId,lease_id AS id,body AS text,recipient_id`)
    .bind(seconds,seconds,seconds,allowed,seconds).first();
  if(!row)return null;
  const info=await db.prepare('SELECT sub.phone,r.kind '+fieldWALeaseJoins+" AND w.id=? AND w.state='sending'")
    .bind(seconds,allowed,row.jobId).first();
  return info?{id:row.id,jobId:row.jobId,phone:info.phone,text:row.text,kind:info.kind}:null;
}
async function fieldWAResult(db,body,seconds) {
  if(!/^[a-f0-9]{32}$/.test(body.id||'')||!['accepted','failed','unknown','retry'].includes(body.state))return json({error:'invalid_result'},400);
  const providerId=body.state==='accepted'?body.providerId:null;
  if(body.state==='accepted' && (typeof providerId!=='string'||!providerId||providerId.length>512))return json({error:'invalid_message_id'},400);
  const attempt=await db.prepare("SELECT state,attempts,provider_id,body<>'' AS awaiting_report FROM field_wa_outbox WHERE lease_id=?").bind(body.id).first();
  // A lost HTTP response can be replayed after the next attempt has received a fresh lease.
  // Its durable retry receipt identifies the old result without touching the current attempt.
  if(!attempt) {
    const prior=await db.prepare('SELECT 1 FROM field_wa_retry_receipts WHERE lease_id=?').bind(body.id).first();
    if(!prior)return json({error:'unknown_job'},404);
    return body.state==='retry'?json({recorded:true}):json({error:'different_result'},409);
  }
  if(attempt.state==='retry'&&body.state!=='retry')return json({error:'different_result'},409);
  if(attempt.state==='unknown'&&!attempt.awaiting_report&&body.state==='retry')return json({error:'outcome_unknown'},409);
  if(providerId && attempt.provider_id && attempt.provider_id!==providerId)return json({error:'different_message_id'},409);
  const state=body.state==='retry'&&attempt.attempts>=5?'failed':body.state;
  const later=seconds+Math.min(86400,Math.max(60*2**Math.min(5,attempt.attempts),Number.isSafeInteger(body.retryAfterSeconds)?body.retryAfterSeconds:0));
  await db.prepare(`UPDATE field_wa_outbox SET state=?,provider_id=COALESCE(provider_id,?),updated_at=?,next_at=?,
    body=CASE WHEN ?='retry' THEN body ELSE '' END WHERE lease_id=? AND
    (state='sending' OR (state='unknown' AND (body<>'' OR ? IN ('accepted','failed'))))`)
    .bind(state,providerId,seconds,later,state,body.id,state).run();
  return json({recorded:true});
}
async function fieldWAAck(db,event,seconds) {
  const phone=fieldWANumber(event.to),map={'-1':'failed',1:'sent',2:'delivered',3:'read',4:'read'};
  if(!phone||typeof event.id!=='string'||!event.id||event.id.length>512||!Number.isInteger(event.ack))return false;
  const next=map[event.ack];
  if(!next)return true;
  const w=await db.prepare(`SELECT w.id,sub.phone FROM field_wa_outbox w JOIN field_wa_subscriptions sub ON sub.member_id=w.recipient_id
    WHERE w.provider_id=?`).bind(event.id).first();
  if(!w)return false;
  if(w.phone!==phone)return true;
  await db.prepare(`UPDATE field_wa_outbox SET state=?,updated_at=? WHERE id=? AND (state IN ('sending','unknown','accepted')
    OR (state='sent' AND ? IN ('delivered','read','failed')) OR (state='delivered' AND ?='read') OR (state='failed' AND ? IN ('delivered','read')))`)
    .bind(next,seconds,w.id,next,next,next).run();
  return true;
}
async function fieldWARelayBody(req){
  if(!(req.headers.get('Content-Type')||'').startsWith('application/json')||!req.body)return null;
  const reader=req.body.getReader(),chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>131072){await reader.cancel();return null;}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return null;}
}
async function fieldWARelayAuthorized(req,secret) {
  const provided=(req.headers.get('Authorization')||'').match(/^Bearer ([^\s]{32,512})$/);
  if(!provided||typeof secret!=='string'||secret.length<32)return false;
  const [left,right]=await Promise.all([fieldWAHash(secret),fieldWAHash(provided[1])]);
  let diff=0;for(let i=0;i<left.length;i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);
  return diff===0;
}
// The host checks in every 30 seconds. Two missed check-in times expire a previously verified link.
const fieldWAHeartbeatInterval=30;
async function fieldWARelayStatus(db,now) {
  const row=await db.prepare('SELECT state,engine,seen_at AS lastSeen FROM field_wa_heartbeat WHERE singleton=1').first();
  if(!row)return null;
  const freshForSeconds=Math.max(0,Math.min(2*fieldWAHeartbeatInterval,row.lastSeen+2*fieldWAHeartbeatInterval-now));
  return {...row,online:freshForSeconds>0,freshForSeconds};
}
async function fieldWAHeartbeat(db,body,now) {
  if(Object.keys(body).some(k=>!['action','state','engine','codes'].includes(k))||(body.codes!==undefined&&typeof body.codes!=='boolean')||
    !['paired','unpaired','unavailable'].includes(body.state)||
    !(body.engine===null||body.engine==='GOWS')||(body.state==='paired'&&body.engine!=='GOWS'))
    return json({error:'invalid_heartbeat'},400);
  // good_at: the last check-in that was paired and reported codes (authWhatsAppOut in auth.mjs). It has its own
  // throttle, so bad check-ins can neither change it nor, by using up the one below, keep good ones out.
  const good=body.state==='paired'&&body.codes===true;
  const [saved]=await db.batch([db.prepare(`INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes,good_at) VALUES(1,?,?,?,?,?)
    ON CONFLICT(singleton) DO UPDATE SET state=excluded.state,engine=excluded.engine,seen_at=excluded.seen_at,codes=excluded.codes
    WHERE seen_at<=excluded.seen_at-? OR (seen_at<=excluded.seen_at-5 AND
      (state<>excluded.state OR engine IS NOT excluded.engine OR codes<>excluded.codes)) RETURNING singleton`)
    .bind(body.state,body.engine,now,body.codes===true?1:0,good?now:null,fieldWAHeartbeatInterval),
    ...(good?[db.prepare('UPDATE field_wa_heartbeat SET good_at=? WHERE singleton=1 AND (good_at IS NULL OR good_at<=?)').bind(now,now-fieldWAHeartbeatInterval)]:[])]);
  return json({recorded:!!saved.results?.length});
}
export async function fieldWARelayRequest(req,env) {
  const url=new URL(req.url);
  if(url.pathname!=='/api/linked-device/relay'||url.protocol!=='https:'||
    (env.FIELD_WA_RELAY_ORIGIN&&env.FIELD_WA_RELAY_ORIGIN!==url.origin))return json({error:'not_found'},404);
  if(req.method!=='POST')return json({error:'method_not_allowed'},405,{Allow:'POST'});
  // Browsers send Origin; the relay never does. Say so apart from a wrong token, so a host that adds the header shows up.
  if(req.headers.has('Origin'))return json({error:'origin_refused'},403);
  const reminderAuthorized=await fieldWARelayAuthorized(req,env.FIELD_WA_RELAY_TOKEN);
  const codeAuthorized=await authRelayAuthorized(req,env);
  if(!reminderAuthorized&&!codeAuthorized)return json({error:'unauthorised_relay'},403);
  const body=await fieldWARelayBody(req);
  if(!body || typeof body!=='object')return json({error:'invalid_payload'},400);
  const config=fieldWAConfig(env),seconds=Math.floor(Date.now()/1000),db=env.DB;
  // The sign-in code queue has its own token: neither token opens the other's actions.
  if(body.action==='claim-code')return codeAuthorized?json({job:await authClaimCode(env,Date.now())}):json({error:'unauthorised_relay'},403);
  if(!reminderAuthorized)return json({error:'unauthorised_relay'},403);
  if(body.action==='heartbeat')return fieldWAHeartbeat(db,body,seconds);
  if(body.action==='claim')return json({job:await fieldWALease(env,config,seconds)});
  if(body.action==='validate'){
    if(!config.enabled||typeof body.id!=='string')return json({valid:false});
    const valid=await db.prepare('SELECT 1 '+fieldWALeaseJoins+" AND w.state='sending' AND w.lease_id=? AND w.started_at>?")
      .bind(seconds,JSON.stringify([...config.allowed]),body.id,seconds-120).first();
    return json({valid:!!valid});
  }
  if(body.action==='result')return fieldWAResult(db,body,seconds);
  if(body.action!=='events'||!Array.isArray(body.events)||body.events.length>50)return json({error:'invalid_events'},400);
  for(const event of body.events){
    if(event?.type==='message'){
      if(!(typeof event.id==='string'&&event.id.length>0&&event.id.length<=512&&fieldWANumber(event.from)&&typeof event.body==='string'&&
        event.body.length<=1000&&(event.replyTo==null||(typeof event.replyTo==='string'&&event.replyTo.length<=512))&&Number.isSafeInteger(event.timestamp)&&event.timestamp<=seconds+60))return json({error:'invalid_message'},400);
      // A reply can precede the accepted-result report. Keep the relay's durable event queued until the message ID is known.
      if(event.replyTo&&/^(ack|acknowledge|acknowledged|yes|confirmed)$/i.test(event.body.trim()) &&
        !await db.prepare('SELECT 1 FROM field_wa_outbox WHERE provider_id=?').bind(event.replyTo).first())return json({error:'message_id_pending'},409);
      await fieldWAInbound(env,event,config);
    }else if(event?.type==='ack'){
      if(typeof event.id!=='string'||!event.id||event.id.length>512||!fieldWANumber(event.to)||![-1,0,1,2,3,4].includes(event.ack))return json({error:'invalid_ack'},400);
      if(!await fieldWAAck(db,event,seconds))return json({error:'message_id_pending'},409);
    }else return json({error:'invalid_event_type'},400);
  }
  return json({recorded:true});
}
