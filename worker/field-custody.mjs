// Every transfer has two independently authenticated events. A custody interval
// begins at receipt (inclusive) and ends at release (exclusive).
const custodyIdOK = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const custodyAt = () => new Date().toISOString();
const custodyPreviousShift = `SELECT id FROM field_shifts WHERE tank_id=? AND driver_id IS NOT NULL
 AND (date<? OR (date=? AND start_time<?)) ORDER BY date DESC,start_time DESC,id DESC LIMIT 1`;
const custodyRecord = (db,id) => db.prepare('SELECT * FROM field_custody WHERE shift_id=?').bind(id).first();
const custodyLast = (db,tank) => db.prepare('SELECT * FROM field_custody WHERE tank_id=? ORDER BY sequence DESC LIMIT 1').bind(tank).first();

function custodyReviewer(actor,tank) {
  return ['admin','organiser'].includes(actor.role) && positionAllows(actor,'custody','read',fieldTankContext(tank,null,[],actor));
}
function custodyPublic(row,conditions) {
  if (!row) return null;
  const {sequence,shift_id,tank_id,driver_id,driver_name,received_at,released_at,mode}=row;
  const summary={sequence,shift_id,tank_id,driver_id,driver_name,received_at,released_at,mode};
  if (row.return_recipient) summary.hire_return={recipient:row.return_recipient,at:released_at,mode:row.return_mode};
  if (!conditions) return summary;
  if(row.return_recipient)Object.assign(summary.hire_return,{odometer:row.return_odometer,fuel:row.return_fuel,note:row.return_condition,media_id:row.return_media_id,media_sha256:row.return_media_sha256,captured_at:row.return_captured_at,uploaded_at:row.return_uploaded_at});
  summary.stock=JSON.parse(row.stock_snapshot);summary.report_id=row.report_id??('receipt:'+row.shift_id);summary.prior_report_id=row.prior_report_id;
  const {prior_shift_id,inspection_shift_id,inspection_driver_name,inspection_recorded_at,media_captured_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256,dispute_note}=row;
  return {...summary,prior_shift_id,inspection_shift_id,inspection_driver_name,inspection_recorded_at,media_captured_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256,dispute_note};
}
function custodyLastCondition(row) {
  if(!row || !row.return_recipient)return row;
  return {...row,report_id:'return:'+row.shift_id,inspection_shift_id:row.return_mode==='inspect'?row.shift_id:row.inspection_shift_id,
    inspection_driver_name:row.return_mode==='inspect'?row.driver_name:row.inspection_driver_name,
    inspection_recorded_at:row.return_mode==='inspect'?row.released_at:row.inspection_recorded_at,
    condition_note:row.return_condition,odometer:row.return_odometer,fuel:row.return_fuel,media_id:row.return_media_id,
    media_sha256:row.return_media_sha256,media_captured_at:row.return_captured_at,media_uploaded_at:row.return_uploaded_at};
}
async function custodyState(env,actor,id) {
  if (!custodyIdOK(id)) return null;
  const access=await fieldShiftAccess(env,actor,id);
  if (!access) return null;
  const {shift,tank,context}=access;
  const driver=actor.role==='driver' && actor.id===shift.driver_id;
  const review=custodyReviewer(actor,tank);
  if ((!review && !driver) || !positionAllows(actor,'custody','read',driver?{...context,ownerId:shift.driver_id}:context)) return null;
  const scope=driver?{...context,ownerId:shift.driver_id}:context;
  const conditions=positionAllows(actor,'condition','read',scope);
  const writable=driver && shift.driver_status==='accepted' && positionAllows(actor,'custody','write',scope);
  const record=await custodyRecord(env.DB,id);
  const prior=record ? (record.prior_shift_id ? await custodyRecord(env.DB,record.prior_shift_id) : null) : await custodyLast(env.DB,tank.id);
  const before=await env.DB.prepare(custodyPreviousShift).bind(tank.id,shift.date,shift.date,shift.start_time).first();
  const released=!prior || Boolean(prior.released_at);
  const inOrder=(before?.id??null)===(prior?.shift_id??null);
  const potential=!record && writable && released && inOrder && positionAllows(actor,'condition','write',scope);
  const canCount=positionAllows(actor,'stocktake','write',scope);
  const stock=potential?(await env.DB.prepare('SELECT id,name,unit,qty,version FROM field_stock_items WHERE tank_id=? ORDER BY id').bind(tank.id).all()).results:[];
  const canReceive=potential && (!stock.length || canCount);
  const canRelease=!!record && !record.released_at && writable && actor.id===record.driver_id;
  let reason='';
  if (!record && driver && !canReceive) {
    if (shift.driver_status!=='accepted') reason='Accept this driving assignment before collecting keys.';
    else if (!released || !inOrder) reason='The previous assigned driver must record receipt and release before this pickup.';
    else if(stock.length && !canCount)reason='Your position requires stocktake permission to confirm the on-board quantities.';
    else reason='Your position does not have permission to record this inspection and key receipt.';
  }
  return {shift,tank,record,prior:(record || inOrder || review) ? custodyLastCondition(prior) : null,stock:canCount?stock:[],conditions,canReceive,canRelease,review,reason};
}
function custodyResult(s) {
  return {shiftId:s.shift.id,tankId:s.tank.id,record:custodyPublic(s.record,s.conditions),prior:custodyPublic(s.prior,s.conditions),
    stockItems:s.stock,canReceive:s.canReceive,canRelease:s.canRelease,canReadCondition:s.conditions,canReviewHistory:s.review,reason:s.reason};
}
// The transfer recipient may review the preceding inspection, including a
// previously accepted chain. The original remains in its own media namespace.
export async function fieldCustodyClipAllowed(env,actor,sourceShiftId,mediaId) {
  if (actor?.role!=='driver' || !custodyIdOK(sourceShiftId) || !custodyIdOK(mediaId)) return false;
  const origin=await custodyRecord(env.DB,sourceShiftId);
  if (!origin || !((origin.mode==='inspect' && origin.media_id===mediaId) || (origin.return_mode==='inspect' && origin.return_media_id===mediaId))) return false;
  const rows=await env.DB.prepare(`SELECT s.id FROM field_shifts s LEFT JOIN field_custody c ON c.shift_id=s.id
    WHERE s.tank_id=? AND s.driver_id=? AND s.driver_status='accepted'
    AND (c.media_id=? OR c.shift_id IS NULL) ORDER BY s.date,s.start_time`).bind(origin.tank_id,actor.id,mediaId).all();
  for (const {id} of rows.results) {
    const s=await custodyState(env,actor,id);
    if (!s?.conditions) continue;
    if (s.record?.media_id===mediaId || (!s.record && s.prior?.media_id===mediaId)) return true;
  }
  return false;
}

// Recheck the role and position revision inside the same SQL statement as the
// event. Membership or grant changes during a media operation invalidate it.
async function custodyPositionStamp(db,actor) {
  const p=await db.prepare(`SELECT version,base_role,tank,grants_json FROM account_positions WHERE id=?`).bind(actor.positionId).first();
  if(!p || p.base_role!==actor.role || p.tank!==actor.tank)return null;
  const grants=p.grants_json?JSON.parse(p.grants_json):accountDefaultGrants(actor.role);
  return Object.keys(grants).length===Object.keys(actor.effectiveGrants).length && Object.entries(grants).every(([k,v])=>actor.effectiveGrants[k]===v)?p.version:null;
}
const custodyPositionGuard=`EXISTS(SELECT 1 FROM account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role)
 WHERE m.id=? AND m.status='active' AND m.version=? AND p.base_role=m.role AND p.id=? AND p.version=?)`;
const custodyStampArgs=(actor,stamp)=>[actor.id,actor.version,actor.positionId,stamp];

const custodyActiveDriver=`EXISTS(SELECT 1 FROM field_shifts s JOIN account_members m ON m.id=s.driver_id
 WHERE s.id=? AND s.tank_id=? AND s.driver_status='accepted' AND m.id=? AND m.status='active' AND m.role='driver' AND m.version=?)`;
function custodyStockMatch(record,body) {
  if(body.stockConfirmed!==true || !Array.isArray(body.stock))return false;
  const saved=JSON.parse(record.stock_snapshot),pairs=new Map(body.stock.map(x=>[x?.id,x]));
  return saved.length===body.stock.length && saved.every(i=>pairs.get(i.id)?.version===i.version && pairs.get(i.id)?.counted===i.counted);
}
function custodyRetry(record,body,actor) {
  if (!custodyStockMatch(record,body) || record.driver_id!==actor.id || record.mode!==body.mode || record.dispute_note!==(body.disputeNote??'').trim()) return false;
  return body.mode==='accept' ? (body.priorShiftId===record.prior_shift_id && (body.priorReportId??('receipt:'+body.priorShiftId))===record.prior_report_id) :
    body.mediaId===record.media_id && body.odometer===record.odometer && typeof body.fuel==='string' && body.fuel.trim()===record.fuel && typeof body.note==='string' && body.note.trim()===record.condition_note;
}
async function custodyReceive(env,actor,s,body) {
  if (body.confirmed!==true || !['inspect','accept'].includes(body.mode) || typeof (body.disputeNote??'')!=='string' || (body.disputeNote??'').length>1200) return json({error:'confirmed_receipt_required'},400);
  if (actor.role!=='driver' || s.shift.driver_id!==actor.id) return json({error:'access_denied'},403);
  if (s.record) return custodyRetry(s.record,body,actor) ? json(custodyResult(s)) : json({error:'receipt_already_recorded'},409);
  if (!s.canReceive) return json({error:'receipt_not_available',message:s.reason},409);
  if(body.stockConfirmed!==true || !Array.isArray(body.stock) || body.stock.length!==s.stock.length) return json({error:'confirm_current_onboard_stock'},409);
  const items=new Map(body.stock.map(x=>[x?.id,x]));
  const snapshot=[];
  for(const item of s.stock) {
    const count=items.get(item.id);
    if(!count || count.version!==item.version || !Number.isSafeInteger(count.counted) || count.counted<0 || count.counted>9999999) return json({error:'stock_changed_or_invalid_reload_counts'},409);
    snapshot.push({id:item.id,name:item.name,unit:item.unit,version:item.version,expected:item.qty,counted:count.counted});
  }
  const stock=JSON.stringify(snapshot);
  const now=custodyAt();
  let inspection,reporter=actor.name,reported=now,captured,uploaded,odometer,fuel,note,mediaId,digest;
  if (body.mode==='accept') {
    if (!s.prior || !custodyIdOK(body.priorShiftId) || body.priorShiftId!==s.prior.shift_id || (body.priorReportId??('receipt:'+body.priorShiftId))!==(s.prior.report_id??('receipt:'+s.prior.shift_id))) return json({error:'review_current_prior_condition'},409);
    ({inspection_shift_id:inspection,inspection_driver_name:reporter,inspection_recorded_at:reported,media_captured_at:captured,media_uploaded_at:uploaded,odometer,fuel,condition_note:note,media_id:mediaId,media_sha256:digest}=s.prior);
  } else {
    if (!Number.isSafeInteger(body.odometer) || body.odometer<0 || body.odometer>9999999 || typeof body.fuel!=='string' || !body.fuel.trim() || body.fuel.length>40 || typeof body.note!=='string' || !body.note.trim() || body.note.length>1200 || !custodyIdOK(body.mediaId)) return json({error:'inspection_and_original_clip_required'},400);
    const media=await fieldMediaWalkaround(env,actor,s.shift.id,body.mediaId);
    if (!media) return json({error:'verified_original_clip_required'},400);
    inspection=s.shift.id;odometer=body.odometer;fuel=body.fuel.trim();note=body.note.trim();mediaId=media.id;digest=media.sha256;captured=media.capturedAt;uploaded=media.uploadedAt;
  }
  const priorId=s.prior?.shift_id??null,priorReport=priorId?(s.prior.report_id??('receipt:'+priorId)):null;
  // The last event and roster predecessor must still match the condition that was reviewed.
  // The unique open-interval index serialises concurrent acquisitions of the same tank.
  const result=await env.DB.prepare(`INSERT INTO field_custody
    (shift_id,tank_id,driver_id,driver_name,received_at,mode,prior_shift_id,prior_report_id,stock_snapshot,inspection_shift_id,inspection_driver_name,inspection_recorded_at,media_captured_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256,dispute_note)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${custodyActiveDriver} AND ${custodyPositionGuard}
    AND (SELECT shift_id FROM field_custody WHERE tank_id=? ORDER BY sequence DESC LIMIT 1) IS ?
    AND NOT EXISTS(SELECT 1 FROM field_custody WHERE tank_id=? AND (released_at IS NULL OR released_at>?))
    AND (${custodyPreviousShift}) IS ? AND (SELECT count(*) FROM field_stock_items WHERE tank_id=?)=json_array_length(?)
    AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN field_stock_items i ON i.id=json_extract(j.value,'$.id') AND i.tank_id=?
      WHERE i.id IS NULL OR i.version<>json_extract(j.value,'$.version') OR i.qty<>json_extract(j.value,'$.expected')) ON CONFLICT DO NOTHING RETURNING shift_id`).bind(
    s.shift.id,s.tank.id,actor.id,actor.name,now,body.mode,priorId,priorReport,stock,inspection,reporter,reported,captured,uploaded,note,odometer,fuel,mediaId,digest,(body.disputeNote??'').trim(),
    s.shift.id,s.tank.id,actor.id,actor.version,...custodyStampArgs(actor,s.positionVersion),s.tank.id,priorId,s.tank.id,now,s.tank.id,s.shift.date,s.shift.date,s.shift.start_time,priorId,s.tank.id,stock,stock,s.tank.id
  ).first();
  const fresh=await custodyState(env,actor,s.shift.id);
  if (!fresh) return json({error:'access_denied'},403);
  return result || (fresh.record && custodyRetry(fresh.record,body,actor)) ? json(custodyResult(fresh)) : json({error:'custody_changed_review_again'},409);
}
async function custodyRelease(env,actor,s,body) {
  if (body.confirmed!==true) return json({error:'confirmed_release_required'},400);
  if (actor.role!=='driver'||s.shift.driver_id!==actor.id) return json({error:'access_denied'},403);
  if (s.record?.released_at) return s.record.return_recipient?json({error:'hire_return_already_recorded'},409):json(custodyResult(s));
  if (!s.canRelease) return json({error:'release_not_available'},409);
  const now=custodyAt();
  await env.DB.prepare(`UPDATE field_custody SET released_at=? WHERE shift_id=? AND driver_id=? AND released_at IS NULL AND received_at<=? AND ${custodyActiveDriver} AND ${custodyPositionGuard}`)
    .bind(now,s.shift.id,actor.id,now,s.shift.id,s.tank.id,actor.id,actor.version,...custodyStampArgs(actor,s.positionVersion)).run();
  const fresh=await custodyState(env,actor,s.shift.id);
  return fresh?.record?.released_at && !fresh.record.return_recipient ? json(custodyResult(fresh)) : json({error:'custody_changed_review_again'},409);
}
async function custodyReturn(env,actor,s,body) {
  const recipient=typeof body.recipient==='string'?body.recipient.trim():'', fuel=typeof body.fuel==='string'?body.fuel.trim():'';
  const mode=body.mode, note=mode==='accept'?s.record?.condition_note:(typeof body.note==='string'?body.note.trim():'');
  if(actor.role!=='driver' || s.shift.driver_id!==actor.id || !s.conditions || !s.record)return json({error:'access_denied'},403);
  if(body.confirmed!==true || !['inspect','accept'].includes(mode) || !recipient || recipient.length>120 || !fuel || fuel.length>40 ||
    !Number.isSafeInteger(body.odometer) || body.odometer<s.record.odometer || body.odometer>9999999 || !note || note.length>1200)return json({error:'confirm_recipient_odometer_fuel_and_return_condition'},400);
  const same=row=>row?.return_recipient===recipient && row.return_mode===mode && row.return_fuel===fuel && row.return_odometer===body.odometer && row.return_condition===note && (mode==='accept'||row.return_media_id===body.mediaId);
  if(s.record.released_at)return same(s.record)?json(custodyResult(s)):json({error:'key_release_already_recorded'},409);
  if(!s.canRelease || !positionAllows(actor,'condition','write',{tankId:s.tank.id,ownerId:actor.id,assignedIds:[actor.id]}))return json({error:'release_not_available'},403);
  const clip=mode==='inspect'?await fieldMediaWalkaround(env,actor,s.shift.id,body.mediaId):{
    id:s.record.media_id,sha256:s.record.media_sha256,capturedAt:s.record.media_captured_at,uploadedAt:s.record.media_uploaded_at};
  if(!clip || (mode==='inspect'&&clip.id===s.record.media_id))return json({error:'new_return_inspection_clip_required'},400);
  const now=custodyAt();
  await env.DB.prepare(`UPDATE field_custody SET released_at=?,return_recipient=?,return_mode=?,return_odometer=?,return_fuel=?,return_condition=?,
    return_media_id=?,return_media_sha256=?,return_captured_at=?,return_uploaded_at=? WHERE shift_id=? AND received_at<=? AND released_at IS NULL AND ${custodyActiveDriver} AND ${custodyPositionGuard}`)
    .bind(now,recipient,mode,body.odometer,fuel,note,clip.id,clip.sha256,clip.capturedAt,clip.uploadedAt,s.shift.id,now,s.shift.id,s.tank.id,actor.id,actor.version,...custodyStampArgs(actor,s.positionVersion)).run();
  const fresh=await custodyState(env,actor,s.shift.id);
  return same(fresh?.record)?json(custodyResult(fresh)):json({error:'custody_changed_review_again'},409);
}

async function custodyHistory(env,actor,params) {
  const id=params.get('tank'), value=params.get('at'), before=params.get('before');
  if (!custodyIdOK(id) || (before!==null && (!/^\d{1,16}$/.test(before) || !Number.isSafeInteger(Number(before))))) return json({error:'invalid_query'},400);
  if (value!==null && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))) return json({error:'timestamp_with_zone_required'},400);
  const now=custodyAt(),at=value===null ? now : new Date(value).toISOString();
  if(at>now)return json({error:'choose_a_past_or_current_time'},400);
  const tank=await env.DB.prepare('SELECT * FROM field_tanks WHERE id=?').bind(id).first();
  if (!tank || !custodyReviewer(actor,tank)) return json({error:'access_denied'},403);
  const condition=positionAllows(actor,'condition','read',fieldTankContext(tank,null,[],actor));
  const event=await env.DB.prepare('SELECT * FROM field_custody WHERE tank_id=? AND received_at<=? ORDER BY received_at DESC,sequence DESC LIMIT 1').bind(id,at).first();
  const holder=event && (!event.released_at || event.released_at>at) ? custodyPublic(event,condition) : null;
  const {results}=await env.DB.prepare('SELECT * FROM field_custody WHERE tank_id=? AND sequence<? ORDER BY sequence DESC LIMIT 51').bind(id,before===null?Number.MAX_SAFE_INTEGER:Number(before)).all();
  return json({tankId:id,at,holder,status:holder?'in_custody':event?.return_recipient?'with_hire_desk':event?'between_drivers':'no_record',recipient:!holder?event?.return_recipient??null:null, records:results.slice(0,50).map(row=>custodyPublic(row,condition)),nextBefore:results.length>50?results[49].sequence:null});
}
const custodyOutcomes=['report_confirmed','further_inspection_required','insufficient_evidence','correction_recorded'];
const custodyPolicy=env=>typeof env.FIELD_CUSTODY_RETENTION_POLICY==='string' ? env.FIELD_CUSTODY_RETENTION_POLICY.trim().slice(0,1500) : '';
function custodyCanDecide(actor,state) {
  const tank=state.tank;
  return state.review && state.conditions && positionAllows(actor,'handover','write',fieldTankContext(tank,null,[],actor));
}
async function custodyCaseFile(env,actor,s) {
  const {results}=await env.DB.prepare('SELECT * FROM field_custody_events WHERE shift_id=? ORDER BY sequence').bind(s.shift.id).all();
  const responses=new Set(results.map(row=>row.parent_id).filter(Boolean));
  return {events:results.map(row=>({...row,status:row.kind==='dispute'?(responses.has(row.id)?'decided':'open'):
    row.kind==='hold'?(responses.has(row.id)?'lifted':'active'):'recorded'})),policy:custodyPolicy(env),
    canFile:!!s.record && s.conditions && (custodyCanDecide(actor,s) || (actor.role==='driver' && s.record.driver_id===actor.id && positionAllows(actor,'custody','write',{tankId:s.tank.id,ownerId:s.record.driver_id,assignedIds:[s.record.driver_id]}))),
    canDecide:custodyCanDecide(actor,s),canExport:s.review && s.conditions};
}
async function custodyAddEvent(env,actor,s,body) {
  if (!s.record || !s.conditions) return json({error:'access_denied'},403);
  const {kind,id}=body, parent=body.parentId??null, note=typeof body.note==='string'?body.note.trim():'',outcome=body.outcome??null;
  const reviewer=custodyCanDecide(actor,s), driver=actor.role==='driver' && s.record.driver_id===actor.id && positionAllows(actor,'custody','write',{
    tankId:s.tank.id,ownerId:s.shift.driver_id,assignedIds:[s.shift.driver_id,s.tank.organiser_id]});
  if (!reviewer && !(kind==='dispute' && driver)) return json({error:'access_denied'},403);
  if (!['dispute','decision','hold','lift_hold'].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id||'') || !note || note.length>2000 ||
      (['decision','lift_hold'].includes(kind)?typeof parent!=='string'||parent.length>100:parent!==null) ||
      (kind==='decision'?!custodyOutcomes.includes(outcome):outcome!==null)) return json({error:'invalid_evidence_event'},400);
  const evidence=body.evidenceId??s.record.media_id;
  if(!custodyIdOK(evidence))return json({error:'invalid_original'},400);
  let digest=s.record.media_sha256;
  if (evidence===s.record.return_media_id) digest=s.record.return_media_sha256;
  else if (evidence!==s.record.media_id) {
    // A reviewer can cite a supplemental original already on this transfer.
    const linked=await env.DB.prepare('SELECT evidence_sha256 FROM field_custody_events WHERE shift_id=? AND evidence_id=? LIMIT 1').bind(s.shift.id,evidence).first();
    const original=linked?null:await fieldMediaWalkaround(env,actor,s.shift.id,evidence);
    if (!linked && !original) return json({error:'original_not_attached_to_this_transfer'},400);
    digest=linked?.evidence_sha256??original.sha256;
  }
  const identical=row=>row && row.actor_id===actor.id && row.shift_id===s.shift.id && row.kind===kind && row.parent_id===parent && row.note===note && row.outcome===outcome && row.evidence_id===evidence;
  const lookup=()=>env.DB.prepare('SELECT * FROM field_custody_events WHERE id=?').bind(id).first();
  const existing=await lookup();
  if(existing)return identical(existing)?json(existing):json({error:'event_id_conflict'},409);
  const now=custodyAt();
  const put=await env.DB.prepare(`INSERT INTO field_custody_events(id,shift_id,kind,parent_id,actor_id,actor_name,recorded_at,note,outcome,evidence_id,evidence_sha256)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${custodyPositionGuard}
    AND (? IS NULL OR EXISTS(SELECT 1 FROM field_custody_events WHERE id=? AND shift_id=? AND kind=? AND recorded_at<=?))
    AND (?<>'hold' OR NOT EXISTS(SELECT 1 FROM field_custody_events h WHERE h.shift_id=? AND h.kind='hold' AND NOT EXISTS(SELECT 1 FROM field_custody_events l WHERE l.parent_id=h.id)))
    ON CONFLICT DO NOTHING RETURNING *`).bind(id,s.shift.id,kind,parent,actor.id,actor.name,now,note,outcome,evidence,digest,...custodyStampArgs(actor,s.positionVersion),
      parent,parent,s.shift.id,kind==='decision'?'dispute':'hold',now,kind,s.shift.id).first();
  if(put)return json(put,201);
  const retry=await lookup();return identical(retry)?json(retry):json({error:'evidence_state_changed'},409);
}
async function custodyExport(env,actor,params) {
  const shiftId=params.get('shift'),tankId=params.get('tank');
  if (!custodyIdOK(shiftId??tankId) || (!!shiftId===!!tankId)) return json({error:'choose_one_transfer_or_tank'},400);
  const s=shiftId?await custodyState(env,actor,shiftId):null;
  const tank=s?.tank || (tankId?await env.DB.prepare('SELECT * FROM field_tanks WHERE id=?').bind(tankId).first():null);
  if(!tank || !custodyReviewer(actor,tank) || !positionAllows(actor,'condition','read',fieldTankContext(tank,null,[],actor)))return json({error:'access_denied'},403);
  if (shiftId && !s.record) return json({error:'no_receipt_recorded'},404);
  // A D1 batch reads one consistent snapshot, including active holds and all responses.
  const filter=shiftId?'c.shift_id=?':'c.tank_id=?', target=shiftId??tankId;
  const [receipts,events]=await env.DB.batch([
    env.DB.prepare(`SELECT c.* FROM field_custody c WHERE ${filter} ORDER BY c.sequence`).bind(target),
    env.DB.prepare(`SELECT v.* FROM field_custody_events v JOIN field_custody c ON c.shift_id=v.shift_id WHERE ${filter} ORDER BY v.sequence`).bind(target)
  ]);
  const originals=new Map();
  for(const row of [...receipts.results,...events.results]) {
    const id=row.media_id??row.evidence_id;
    originals.set(id,{id,sha256:row.media_sha256??row.evidence_sha256,download:'/api/field/media/'+encodeURIComponent(id)+'/original'});
  }
  for(const r of receipts.results){if(r.return_media_id) originals.set(r.return_media_id,{id:r.return_media_id,sha256:r.return_media_sha256,download:'/api/field/media/'+encodeURIComponent(r.return_media_id)+'/original'});}
  const responses=new Set(events.results.map(row=>row.parent_id).filter(Boolean));
  const data={format:'mitzvah-custody-evidence-v1',exportedAt:custodyAt(),exportedBy:{id:actor.id,name:actor.name},tank:{id:tank.id,name:tank.name},
    retentionPolicy:custodyPolicy(env),activeHolds:events.results.filter(row=>row.kind==='hold'&&!responses.has(row.id)).map(row=>row.id),
    receipts:receipts.results.map(row=>custodyPublic(row,true)),events:events.results,originals:[...originals.values()]};
  return json(data,200,{'Content-Disposition':'attachment; filename="custody-'+(shiftId?'transfer-':'tank-')+target+'.json"'});
}

export async function fieldCustodyRequest(req,env,actor) {
  if (!actor || actor.status!=='active') return json({error:'access_denied'},actor?403:401);
  const url=new URL(req.url), route=url.pathname;
  if (route==='/api/field/custody/export' && req.method==='GET') return custodyExport(env,actor,url.searchParams);
  if (route==='/api/field/custody/events' && req.method==='GET') {
    const s=await custodyState(env,actor,url.searchParams.get('shift'));
    return s?.record && s.conditions ? json(await custodyCaseFile(env,actor,s)) : json({error:'access_denied'},403);
  }
  if (route==='/api/field/custody/history' && req.method==='GET') return custodyHistory(env,actor,url.searchParams);
  if (route==='/api/field/custody' && req.method==='GET') {
    const state=await custodyState(env,actor,url.searchParams.get('shift'));
    return state ? json(custodyResult(state)) : json({error:'access_denied'},403);
  }
  if (!['/api/field/custody/receive','/api/field/custody/release','/api/field/custody/return','/api/field/custody/events'].includes(route)) return json({error:'not_found'},404);
  if (req.method!=='POST') return json({error:'method_not_allowed'},405,{Allow:'POST'});
  if (crossOrigin(req)) return json({error:'origin_mismatch'},403);
  if (req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json') return json({error:'expected_json'},415);
  const {value:body}=await readJSON(req);
  if (!body || !custodyIdOK(body.shift)) return json({error:'invalid_shift'},400);
  const state=await custodyState(env,actor,body.shift);
  if (!state) return json({error:'access_denied'},403);
  state.positionVersion=await custodyPositionStamp(env.DB,actor);
  if(state.positionVersion===null)return json({error:'membership_changed'},403);
  if(route.endsWith('/return')) return custodyReturn(env,actor,state,body);
  if(route.endsWith('/events')) return custodyAddEvent(env,actor,state,body);
  return route.endsWith('/receive') ? custodyReceive(env,actor,state,body) : custodyRelease(env,actor,state,body);
}
