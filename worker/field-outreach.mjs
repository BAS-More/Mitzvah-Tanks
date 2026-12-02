const outreachKinds = ['Tefillin', 'Conversation', 'Torah learning', 'Other outreach'];
const outreachMeetings = ['Conversation', 'Tefillin', 'Chanukah kit', 'Torah learning', 'Shabbos candles', 'Other'];
const outreachStates = ['New', 'In progress', 'Contacted', 'Closed'];
const outreachBad = () => json({error:'invalid_outreach_request'}, 400);
const outreachDenied = () => json({error:'forbidden'}, 403);
const outreachConflict = () => json({error:'record_changed'}, 409);
const outreachWriteId = value => typeof value === 'string' && /^[a-f\d-]{36}$/.test(value);

function outreachPermissions(actor, access) {
  const onCrew = access.crew.some(row => row.member_id === actor.id && ['assigned','accepted'].includes(row.status));
  const isBochur = actor.role === 'bochur' && onCrew;
  const assignedIds = actor.role === 'organiser'
    ? [access.tank.organiser_id, ...(actor.tank === access.tank.id ? [actor.id] : [])]
    : access.context.assignedIds;
  const can = (feature, level, ownerId = access.tank.organiser_id) =>
    positionAllows(actor, feature, level, {...access.context, ownerId, assignedIds});
  return {
    record: isBochur && can('activities','write',actor.id),
    invite: isBochur && can('invites','write',actor.id),
    totals: actor.role !== 'driver' && (actor.role !== 'bochur' || onCrew) && can('activities','read',actor.id),
    followups: (isBochur || actor.role === 'admin' || actor.role === 'organiser') && can('followup','read',actor.id),
    update: can('followup','write',actor.id),
    reassign: ['admin','organiser'].includes(actor.role) && can('reassignFollowup','write')
  };
}

const outreachMemberGuard = `EXISTS (SELECT 1 FROM field_crew c JOIN account_members m ON m.id=c.member_id
  WHERE c.shift_id=? AND c.member_id=? AND c.status IN ('assigned','accepted') AND m.status='active' AND m.role='bochur')`;

async function outreachSummary(db, actor, access, from, to) {
  const validDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
  if (!validDate(from) || !validDate(to) || from > to) return outreachBad();
  // All dates are operator-entered local shift dates. This query remains bounded
  // to the authorised tank, with an extra member check on every Bochur shift.
  let filter='',args=[access.tank.id,from,to];
  if (actor.role==='bochur') {
    filter+=" AND EXISTS(SELECT 1 FROM field_crew c WHERE c.shift_id=s.id AND c.member_id=? AND c.status IN ('assigned','accepted'))";
    args.push(actor.id);
  }
  if (actor.role==='bochur' || actor.effectiveGrants?.activities?.endsWith(':own')) {filter+=' AND a.member_id=?';args.push(actor.id);}
  const {results}=await db.prepare('SELECT a.kind,SUM(a.quantity) AS quantity,SUM(a.first_time) AS firstTime FROM field_outreach_activities a JOIN field_shifts s ON s.id=a.shift_id WHERE s.tank_id=? AND s.date BETWEEN ? AND ?'+filter+' GROUP BY a.kind ORDER BY a.kind').bind(...args).all();
  return json({from,to,tank:access.tank.name,totals:Object.fromEntries(results.map(row=>[row.kind,row.quantity])),firstTime:results.reduce((n,row)=>n+row.firstTime,0)});
}

async function outreachContacts(db, actor, shiftId) {
  const own = actor.role === 'bochur' || actor.effectiveGrants?.followup?.endsWith(':own');
  const sql = `SELECT f.invite_id AS id, f.name, f.channel, f.contact, f.request, f.note, f.status, f.consent_at AS consentAt,
    f.owner_id AS ownerId, ${outreachOwnerName} AS ownerName, f.version, i.stop, i.meeting FROM field_followups f
    JOIN field_visitor_invites i ON i.id=f.invite_id JOIN account_members m ON m.id=f.owner_id WHERE i.shift_id=?`;
  return (await db.prepare(sql+(own?' AND f.owner_id=?':'')+' ORDER BY f.consent_at DESC').bind(...(own?[shiftId,actor.id]:[shiftId])).all()).results;
}

async function outreachRead(db, actor, access, rights) {
  const shiftId = access.shift.id;
  const own = actor.role === 'bochur' || actor.effectiveGrants?.activities?.endsWith(':own');
  const activities = rights.totals ? (await db.prepare('SELECT kind,quantity,first_time AS firstTime,stop,note,recorded_at AS recordedAt FROM field_outreach_activities WHERE shift_id=?'+(own?' AND member_id=?':'')+' ORDER BY recorded_at DESC').bind(...(own?[shiftId,actor.id]:[shiftId])).all()).results : [];
  const invites = rights.invite ? (await db.prepare(`SELECT i.id,i.stop,i.meeting,i.expires_at AS expiresAt,CASE WHEN f.invite_id IS NOT NULL THEN 'Used' WHEN i.revoked_at IS NOT NULL THEN 'Revoked' WHEN i.expires_at<=? THEN 'Expired' ELSE 'Open' END AS status FROM field_visitor_invites i LEFT JOIN field_followups f ON f.invite_id=i.id WHERE i.shift_id=? AND i.issuer_id=? ORDER BY i.created_at DESC`)
    .bind(new Date().toISOString(),shiftId,actor.id).all()).results : [];
  const owners = rights.reassign ? (await db.prepare(`SELECT m.id,${outreachOwnerName} AS name FROM field_crew c JOIN account_members m ON m.id=c.member_id WHERE c.shift_id=? AND c.status IN ('assigned','accepted') AND m.role='bochur' AND m.status='active' ORDER BY name`).bind(shiftId).all()).results : [];
  const contacts = rights.followups ? await outreachContacts(db,actor,shiftId) : [];
  return json({rights,activities,invites,contacts,owners});
}

// Recheck the membership and exact authorised feature at the point of mutation.
const outreachGrantGuard = `EXISTS(SELECT 1 FROM account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role)
  WHERE m.id=? AND m.version=? AND m.status='active' AND m.role=? AND p.id=? AND p.base_role=m.role AND (p.tank='' OR p.tank=?)
  AND (p.grants_json IS NULL OR json_extract(p.grants_json,?)=?))`;
function outreachGrantArgs(actor,access,feature) {
  return [actor.id,actor.version,actor.role,actor.positionId,access.shift.tank_id,'$.'+feature,actor.effectiveGrants[feature]];
}

async function outreachWrite(db, actor, access, rights, b) {
  const shiftId = access.shift.id, now = new Date().toISOString();
  if (b.action === 'activity') {
    if (!rights.record) return outreachDenied();
    if (!outreachWriteId(b.id) || !outreachKinds.includes(b.kind) || !Number.isInteger(b.quantity) || b.quantity<1 || b.quantity>9999 || !Number.isInteger(b.firstTime) || b.firstTime<0 || b.firstTime>b.quantity || (b.kind!=='Tefillin' && b.firstTime!==0) || !outreachText(b.stop,100) || !outreachText(b.note,500,true)) return outreachBad();
    const fields=[shiftId,actor.id,b.kind,b.quantity,b.firstTime,b.stop.trim(),b.note.trim()];
    await db.prepare(`INSERT INTO field_outreach_activities(id,shift_id,member_id,kind,quantity,first_time,stop,note,recorded_at) SELECT ?,?,?,?,?,?,?,?,? WHERE ${outreachMemberGuard} AND ${outreachGrantGuard} ON CONFLICT(id) DO NOTHING`).bind(b.id,...fields,now,shiftId,actor.id,...outreachGrantArgs(actor,access,'activities')).run();
    const saved=await db.prepare('SELECT id FROM field_outreach_activities WHERE id=? AND shift_id=? AND member_id=? AND kind=? AND quantity=? AND first_time=? AND stop=? AND note=?').bind(b.id,...fields).first();
    return saved ? json({id:b.id}) : outreachConflict();
  }
  if (b.action === 'invite') {
    if (!rights.invite) return outreachDenied();
    if (!outreachText(b.stop,100) || !outreachMeetings.includes(b.meeting)) return outreachBad();
    if ((b.id!==undefined || b.token!==undefined) && (!outreachWriteId(b.id) || typeof b.token!=='string' || !/^[a-f0-9]{64}$/.test(b.token))) return outreachBad();
    const id=b.id??crypto.randomUUID(), token=b.token??(crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-',''));
    const hash=await visitorTokenHash(token);
    const expiresAt=new Date(Date.now()+24*3600*1000).toISOString();
    await db.prepare(`INSERT INTO field_visitor_invites(id,token_hash,shift_id,issuer_id,stop,meeting,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE ${outreachMemberGuard} AND ${outreachGrantGuard} ON CONFLICT DO NOTHING`).bind(id,hash,shiftId,actor.id,b.stop.trim(),b.meeting,now,expiresAt,shiftId,actor.id,...outreachGrantArgs(actor,access,'invites')).run();
    const saved=await db.prepare(`SELECT expires_at AS expiresAt FROM field_visitor_invites i WHERE id=? AND token_hash=? AND shift_id=? AND issuer_id=? AND stop=? AND meeting=? AND ${outreachActiveInvite}`).bind(id,hash,shiftId,actor.id,b.stop.trim(),b.meeting,now).first();
    return saved ? json({id,path:'/visit/'+token,expiresAt:saved.expiresAt},201) : outreachConflict();
  }
  if (b.action === 'revoke') {
    if (!rights.invite || !outreachWriteId(b.id)) return outreachDenied();
    const saved=await db.prepare(`UPDATE field_visitor_invites SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND issuer_id=? AND shift_id=? AND NOT EXISTS(SELECT 1 FROM field_followups WHERE invite_id=?) AND ${outreachGrantGuard} RETURNING id`).bind(now,b.id,actor.id,shiftId,b.id,...outreachGrantArgs(actor,access,'invites')).first();
    return saved ? json({id:b.id}) : outreachConflict();
  }
  if (b.action === 'followup') {
    if (!rights.followups || !rights.update) return outreachDenied();
    if (!outreachWriteId(b.id) || !Number.isInteger(b.version) || !outreachStates.includes(b.status)) return outreachBad();
    const ownerRequested = b.ownerId!==undefined;
    if (ownerRequested && (!rights.reassign || !outreachWriteId(b.ownerId))) return outreachDenied();
    const own = actor.role==='bochur' || actor.effectiveGrants?.followup?.endsWith(':own');
    let conditions='invite_id=? AND version=? AND EXISTS(SELECT 1 FROM field_visitor_invites i WHERE i.id=invite_id AND i.shift_id=?)';
    const args=[b.id,b.version,shiftId];
    conditions+=' AND '+outreachGrantGuard;args.push(...outreachGrantArgs(actor,access,'followup'));
    if (actor.role==='bochur') {conditions+=' AND '+outreachMemberGuard;args.push(shiftId,actor.id);}
    if (own) {conditions+=' AND owner_id=?';args.push(actor.id);}
    if (ownerRequested) {conditions+=' AND '+outreachMemberGuard+' AND '+outreachGrantGuard;args.push(shiftId,b.ownerId,...outreachGrantArgs(actor,access,'reassignFollowup'));}
    const saved=await db.prepare('UPDATE field_followups SET status=?, owner_id=COALESCE(?,owner_id), version=version+1 WHERE '+conditions+' RETURNING invite_id').bind(b.status,b.ownerId??null,...args).first();
    return saved ? json({id:b.id}) : outreachConflict();
  }
  return outreachBad();
}

export async function fieldOutreachRequest(req,env,actor) {
  if (!actor || actor.status!=='active') return outreachDenied();
  if (!['GET','POST'].includes(req.method)) return json({error:'method_not_allowed'},405,{Allow:'GET, POST'});
  if (req.method==='POST' && crossOrigin(req)) return outreachDenied();
  const u=new URL(req.url), summary=u.pathname==='/api/field/outreach/summary';
  if ((!summary && u.pathname!=='/api/field/outreach') || (summary && req.method!=='GET')) return json({error:'not_found'},404);
  const b=req.method==='POST'?await accountBody(req):null;
  const shiftId=req.method==='POST'?b?.shiftId:u.searchParams.get('shiftId');
  if (!shiftId || typeof shiftId!=='string' || shiftId.length>128) return outreachBad();
  const access=await fieldShiftAccess(env,actor,shiftId);
  if (!access) return outreachDenied();
  const rights=outreachPermissions(actor,access);
  if (!rights.totals && !rights.invite && !rights.followups && !rights.record) return outreachDenied();
  if (summary) return rights.totals ? outreachSummary(env.DB,actor,access,u.searchParams.get('from'),u.searchParams.get('to')) : outreachDenied();
  return req.method==='GET' ? outreachRead(env.DB,actor,access,rights) : outreachWrite(env.DB,actor,access,rights,b);
}
