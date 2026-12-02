// All SQL fragments passed into these two functions are fixed column expressions.
// Request data is bound as parameters by their respective callers.
function fieldHireEligible(driver,tank,day) {
  return 'NOT EXISTS(SELECT 1 FROM field_hire_bookings h WHERE h.tank_id='+tank+' AND '+day+' BETWEEN h.start_date AND h.end_date AND NOT '+
    fieldAgencyApproval('h.partner_id',driver,day)+')';
}
function fieldAgencyApproval(partner,driver,day) {
  return 'EXISTS(SELECT 1 FROM field_hire_reviews r JOIN field_media l ON l.id=r.licence_id WHERE r.partner_id='+partner+
    ' AND r.driver_id='+driver+' AND '+day+" BETWEEN r.valid_from AND r.valid_until AND l.owner_id=r.driver_id AND l.kind='licence' AND l.completed_at IS NOT NULL AND l.decision='approved' AND l.expires_on>="+day+" AND l.id=(SELECT n.id FROM field_media n WHERE n.owner_id=r.driver_id AND n.kind='licence' AND n.completed_at IS NOT NULL AND n.decision IS NOT NULL ORDER BY n.created_at DESC,n.id DESC LIMIT 1))";
}
function fieldHireDriverGuards(driver,tank,date) {
  return [fieldGuard(fieldHireEligible('?','?','?'),[tank,date,driver,date,date],'agency_approval_required')];
}
function fieldOfferEligible() {
  return "EXISTS(SELECT 1 FROM account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role) WHERE m.id=o.driver_id AND m.status='active' AND m.role='driver' AND p.base_role=m.role AND (p.tank='' OR p.tank=s.tank_id) AND (p.grants_json IS NULL OR json_extract(p.grants_json,'$.signup') LIKE 'write:%')) AND "+
    'NOT EXISTS(SELECT 1 FROM field_shifts x WHERE x.id!=s.id AND x.driver_id=o.driver_id AND x.date=s.date AND x.start_time<s.end_time AND x.end_time>s.start_time) AND '+
    "NOT EXISTS(SELECT 1 FROM field_crew c JOIN field_shifts x ON x.id=c.shift_id WHERE c.member_id=o.driver_id AND c.status!='standby' AND x.date=s.date AND x.start_time<s.end_time AND x.end_time>s.start_time) AND "+
    fieldHireEligible('o.driver_id','s.tank_id','s.date');
}
function fieldFleetRights(actor,a) {
  const activeMember=fieldManager(actor) || a.shift.driver_id===actor.id || a.crew.some(c=>c.member_id===actor.id && c.status!=='standby');
  const can=(feature,level)=>activeMember && positionAllows(actor,feature,level,a.context);
  return {stock:can('stock','read')||can('stocktake','write'),count:can('stocktake','write'),
    manageStock:fieldManager(actor)&&can('stock','write'),transfer:fieldManager(actor)&&can('transfers','write'),
    partners:fieldManager(actor)&&can('bookings','read'),book:fieldManager(actor)&&can('bookings','write'),
    reviewDriver:fieldManager(actor)&&can('approveDriver','write')&&can('bookings','read'),cover:fieldManage(actor,'schedule',a.tank)};
}
async function fieldFleetData(db,a,actor,rights) {
  const tank=a.tank.id, sid=a.shift.id;
  const find=async(sql,...vals)=>(await db.prepare(sql).bind(...vals).all()).results;
  const hasStock=rights.stock||rights.manageStock||rights.transfer;
  const [items,events,partners,bookings,reviews,drivers,covers,other]=await Promise.all([
    hasStock?find('SELECT id,name,unit,qty,version FROM field_stock_items WHERE tank_id=? ORDER BY name,unit',tank):[],
    hasStock?find("SELECT e.id,i.name,i.unit,e.type,e.before_qty AS beforeQty,e.after_qty AS afterQty,e.note,e.recorded_at AS recordedAt,e.target_tank AS targetTank,EXISTS(SELECT 1 FROM field_stock_events r WHERE r.review_of=e.id) AS reviewed FROM field_stock_events e JOIN field_stock_items i ON i.id=e.item_id WHERE e.shift_id=? ORDER BY e.recorded_at DESC,e.id",sid):[],
    rights.partners||rights.book?find('SELECT id,type,name,contact FROM field_partners WHERE tank_id=? ORDER BY name',tank):[],
    rights.partners||rights.book?find('SELECT b.id,p.name,b.start_date AS startDate,b.end_date AS endDate FROM field_hire_bookings b JOIN field_partners p ON p.id=b.partner_id WHERE b.tank_id=? ORDER BY b.start_date',tank):[],
    rights.reviewDriver?find('SELECT p.name AS agency,'+fieldPublicName('m')+' AS driver,r.valid_until AS validUntil,r.evidence FROM field_hire_reviews r JOIN field_partners p ON p.id=r.partner_id JOIN account_members m ON m.id=r.driver_id WHERE p.tank_id=? ORDER BY r.reviewed_at DESC',tank):[],
    rights.reviewDriver||rights.cover?find("SELECT m.id,"+fieldPublicName('m')+" AS name FROM account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role) WHERE m.status='active' AND m.role='driver' AND p.base_role=m.role AND (p.tank='' OR p.tank=?) ORDER BY name",tank):[],
    rights.cover?find("SELECT o.driver_id AS driverId,"+fieldPublicName('m')+" AS name,o.status,"+fieldOfferEligible()+" AS eligible FROM field_driver_offers o JOIN field_shifts s ON s.id=o.shift_id JOIN account_members m ON m.id=o.driver_id WHERE s.id=? ORDER BY name",sid):[],
    rights.transfer?find('SELECT * FROM field_tanks WHERE id!=? ORDER BY name',tank):[]
  ]);
  const targets=other.filter(t=>fieldManage(actor,'transfers',t)).map(t=>({id:t.id,name:t.name}));
  return {rights,items,events,partners,bookings,reviews,drivers,covers,targets,shiftVersion:a.shift.version,driverId:rights.cover?a.shift.driver_id:null};
}
function fieldFleetQuantity(n) {
  if (!Number.isSafeInteger(n)||n<0||n>100000000) fieldFail('invalid_quantity');
  return n;
}
const fieldFleetActions={
  partner:['type','name','contact'],booking:['partnerId','from','until'],agencyReview:['partnerId','driverId','from','until','evidence'],
  item:['name','unit','qty'],count:['itemId','version','qty','note'],transfer:['itemId','version','qty','targetTank','note'],
  reviewCount:['eventId','note']
};
async function fieldFleetPlan(db,actor,a,r,b) {
  const t=a.tank.id,s=a.shift.id, id=crypto.randomUUID(), guards=[],commands=[];
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  const right=name=>{if (!r[name]) fieldFail('forbidden',403)};
  const at=new Date().toISOString(), note=(v,len=250)=>v===''||v==null?'':fieldText(v,len);
  if (b.action==='partner') {
    right('book');
    if (!['hire_agency','supplier','sponsor'].includes(b.type)) fieldFail('invalid_partner_type');
    commands.push(q('INSERT INTO field_partners(id,tank_id,type,name,contact,created_by) VALUES(?,?,?,?,?,?)',id,t,b.type,fieldText(b.name,120),note(b.contact,160),actor.id));
  } else if (b.action==='booking' || b.action==='agencyReview') {
    right(b.action==='booking'?'book':'reviewDriver');
    if (!fieldId(b.partnerId)||!fieldDate(b.from)||!fieldDate(b.until)||b.from>b.until) fieldFail('invalid_hire_dates');
    guards.push(fieldGuard("EXISTS(SELECT 1 FROM field_partners WHERE id=? AND tank_id=? AND type='hire_agency')",[b.partnerId,t],'invalid_hire_agency',400));
    if (b.action==='booking') {
      guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_hire_bookings WHERE tank_id=? AND start_date<=? AND end_date>=?)',[t,b.until,b.from],'overlapping_hire_booking'),
        fieldGuard('NOT EXISTS(SELECT 1 FROM field_shifts s WHERE s.tank_id=? AND s.date BETWEEN ? AND ? AND s.driver_id IS NOT NULL AND NOT '+fieldAgencyApproval('?','s.driver_id','s.date')+')',
          [t,b.from,b.until,b.partnerId],'existing_driver_missing_agency_approval'));
      commands.push(q('INSERT INTO field_hire_bookings(id,tank_id,partner_id,start_date,end_date) VALUES(?,?,?,?,?)',id,t,b.partnerId,b.from,b.until));
    } else {
      if (!fieldId(b.driverId)) fieldFail('invalid_driver');
      const licence=await q("SELECT id,decision,expires_on FROM field_media WHERE kind='licence' AND owner_id=? AND completed_at IS NOT NULL AND decision IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1",b.driverId).first();
      if (licence?.decision!=='approved' || !licence.expires_on || licence.expires_on<b.until) fieldFail('approved_licence_required',409);
      guards.push(fieldGuard(fieldActiveRoleSQL,[b.driverId,'driver',t],'invalid_driver',400),
        fieldGuard("EXISTS(SELECT 1 FROM field_media WHERE id=? AND decision='approved')",[licence.id],'approved_licence_required'));
      commands.push(q('INSERT INTO field_hire_reviews(id,partner_id,driver_id,reviewer_id,licence_id,evidence,valid_from,valid_until,reviewed_at) VALUES(?,?,?,?,?,?,?,?,?)',
        id,b.partnerId,b.driverId,actor.id,licence.id,fieldText(b.evidence,250),b.from,b.until,at));
    }
  } else if (b.action==='reviewCount') {
    right('manageStock');
    if (!fieldId(b.eventId)) fieldFail('invalid_event');
    const event=await q("SELECT * FROM field_stock_events WHERE id=? AND shift_id=? AND type='count' AND before_qty!=after_qty",b.eventId,s).first();
    if (!event) fieldFail('not_found',404);
    guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_stock_events WHERE review_of=?)',[event.id],'count_already_reviewed'));
    commands.push(q("INSERT INTO field_stock_events(id,shift_id,item_id,actor_id,type,before_qty,after_qty,review_of,note,recorded_at) VALUES(?,?,?,?,'review',?,?,?,?,?)",
      id,s,event.item_id,actor.id,event.before_qty,event.after_qty,event.id,fieldText(b.note,250),at));
  } else {
    right(b.action==='item'?'manageStock':b.action==='count'?'count':'transfer');
    const qty=fieldFleetQuantity(b.qty);
    let itemId=b.itemId, before=0, after=qty, target=null;
    if (b.action==='item') {
      itemId=id;
      const name=fieldText(b.name,100), unit=fieldText(b.unit,40);
      guards.push(fieldGuard('NOT EXISTS(SELECT 1 FROM field_stock_items WHERE tank_id=? AND name=? AND unit=?)',[t,name,unit],'item_exists'));
      commands.push(q('INSERT INTO field_stock_items(id,tank_id,name,unit,qty) VALUES(?,?,?,?,?)',id,t,name,unit,qty));
    } else {
      if (!fieldId(itemId)||!Number.isSafeInteger(b.version)||b.version<1) fieldFail('invalid_item');
      const item=await q('SELECT * FROM field_stock_items WHERE id=? AND tank_id=?',itemId,t).first();
      if (!item) fieldFail('not_found',404);
      guards.push(fieldGuard('EXISTS(SELECT 1 FROM field_stock_items WHERE id=? AND version=?)',[itemId,b.version],'stock_changed'));
      before=item.qty;
      if (b.action==='transfer') {
        if (!fieldId(b.targetTank)||b.targetTank===t||!qty||qty>item.qty) fieldFail('invalid_transfer');
        const dest=await q('SELECT * FROM field_tanks WHERE id=?',b.targetTank).first();
        if (!dest||!fieldManage(actor,'transfers',dest)) fieldFail('forbidden',403);
        after=item.qty-qty;target=dest.id;
        commands.push(q('INSERT INTO field_stock_items(id,tank_id,name,unit,qty) VALUES(?,?,?,?,?) ON CONFLICT(tank_id,name,unit) DO UPDATE SET qty=qty+excluded.qty,version=version+1',crypto.randomUUID(),target,item.name,item.unit,qty));
      }
      commands.push(q('UPDATE field_stock_items SET qty=?,version=version+1 WHERE id=?',after,itemId));
    }
    commands.push(q('INSERT INTO field_stock_events(id,shift_id,item_id,actor_id,type,before_qty,after_qty,target_tank,note,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      id,s,itemId,actor.id,b.action==='item'?'initial':b.action,before,after,target,note(b.note),at));
  }
  return {id,guards,commands};
}

export async function fieldFleetRequest(req,env,account) {
  let duplicate=async()=>null;
  try {
    const url=new URL(req.url), db=env.DB;
    if (req.method!=='GET' && crossOrigin(req)) return json({error:'origin_mismatch'},403);
    const actor=account??await currentAccount(req,env);
    if (!actor) return json({error:'sign_in_required'},401);
    if (actor.status!=='active') return json({error:'access_denied'},403);
    if (url.pathname==='/api/field/cover') {
      if (req.method!=='GET') return json({error:'method_not_allowed'},405,{Allow:'GET'});
      if (actor.role!=='driver') return json({error:'forbidden'},403);
      const rows=await db.prepare("SELECT s.id AS shiftId,s.version,s.date,s.start_time AS start,s.end_time AS end,s.pickup,s.destination,t.name AS tank FROM field_driver_offers o JOIN field_shifts s ON s.id=o.shift_id JOIN field_tanks t ON t.id=s.tank_id WHERE o.driver_id=? AND o.status='offered' AND s.driver_id IS NULL AND "+fieldOfferEligible()+' ORDER BY s.date,s.start_time').bind(actor.id).all();
      return json({offers:rows.results});
    }
    if (url.pathname!=='/api/field/fleet') return json({error:'not_found'},404);
    if (!['GET','POST'].includes(req.method)) return json({error:'method_not_allowed'},405,{Allow:'GET, POST'});
    const b=req.method==='POST'?await accountBody(req):null;
    const sid=req.method==='GET'?url.searchParams.get('shiftId'):b?.shiftId;
    if (!fieldId(sid)) fieldFail('invalid_shift');
    const stamp=await db.prepare('SELECT version FROM account_positions WHERE id=?').bind(actor.positionId).first();
    const fresh=await currentAccount(req,env);
    if (!stamp || fresh?.status!=='active' || fresh.version!==actor.version || fresh.positionId!==actor.positionId) fieldFail('membership_changed',409);
    const a=await fieldShiftAccess(env,fresh,sid);
    if (!a) fieldFail('not_found',404);
    const rights=fieldFleetRights(fresh,a);
    if (!Object.values(rights).some(Boolean)) fieldFail('forbidden',403);
    if (req.method==='GET') return json(await fieldFleetData(db,a,fresh,rights));
    if (!Object.hasOwn(fieldFleetActions,b.action) || !fieldId(b.requestId) || b.requestId.length<16 || Object.keys(b).some(k=>!['action','requestId','shiftId',...fieldFleetActions[b.action]].includes(k))) fieldFail('invalid_request');
    const payload=fieldCanon(b);
    duplicate=()=>fieldReplay(db,actor,b.requestId,payload);
    const prior=await duplicate();if(prior)return json(prior);
    const plan=await fieldFleetPlan(db,fresh,a,rights,b);
    plan.guards.push(fieldGuard("EXISTS(SELECT 1 FROM field_shifts s JOIN account_members m JOIN account_positions p ON p.id=COALESCE(m.position_id,m.role) WHERE s.id=? AND s.version=? AND m.id=? AND m.status='active' AND m.version=? AND p.version=?)",
      [sid,a.shift.version,actor.id,fresh.version,stamp.version],'access_changed'));
    const clauses=plan.guards.map(g=>'('+g.sql+')'), values=plan.guards.flatMap(g=>g.values);
    const check=async()=>{const row=await db.prepare('SELECT '+clauses.map((c,i)=>c+' AS c'+i).join(',')).bind(...values).first();
      for(let i=0;i<clauses.length;i++) if(!row['c'+i]) fieldFail(plan.guards[i].code,plan.guards[i].status);};
    await check();
    try {
      await db.batch([db.prepare('INSERT INTO field_roster_requests(actor_id,request_id,payload,result_id,guard) VALUES(?,?,?,?,CASE WHEN '+clauses.join(' AND ')+' THEN 1 ELSE 0 END)')
        .bind(actor.id,b.requestId,payload,plan.id,...values),...plan.commands]);
    } catch(err) { const done=await duplicate();if(done)return json(done);await check();throw err; }
    return json({id:plan.id},201);
  } catch(err) {
    if (err.message!=='request_id_reused') {
      try {const done=await duplicate();if(done)return json(done);} catch(replayError){err=replayError;}
    }
    return err.fieldStatus?json({error:err.message},err.fieldStatus):json({error:'field_fleet_unavailable'},503);
  }
}
