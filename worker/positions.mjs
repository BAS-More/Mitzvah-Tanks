// Feature IDs are stable even when a position or feature label changes.
const accountFeatureGroups = {
  'Fleet and shifts': [
    ['overview', 'Fleet overview and dispatch', 'read:fleet', 'view:assigned', 'view:assigned'],
    ['tanks', 'Tank details and capacity', 'read:fleet', 'read:assigned', 'read:assigned'],
    ['bookings', 'Organisation bookings', 'read:fleet', 'view:assigned', 'view:assigned'],
    ['cutoff', 'Fleet return deadline', 'read:fleet', 'read:assigned', 'read:assigned'],
    ['roster', 'Weekly roster and shift details', 'read:fleet', 'read:fleet', 'read:fleet'],
    ['schedule', 'Schedule shifts and assign drivers', 'write:assigned', 'none', 'none'],
    ['crew', 'Assign crew and review standby', 'write:assigned', 'none', 'none'],
    ['availability', 'Availability windows', 'read:assigned', 'write:own', 'write:own'],
    ['signup', 'Accept or join shifts', 'read:assigned', 'write:own', 'write:own']
  ],
  'People and custody': [
    ['profiles', 'Participant profiles and skills', 'read:assigned', 'write:own', 'write:own'],
    ['licence', 'Driver licence records', 'read:assigned', 'write:own', 'none'],
    ['approveDriver', 'Approve a driver', 'none', 'none', 'none'],
    ['handover', 'Plan tank handovers', 'write:assigned', 'read:assigned', 'none'],
    ['custody', 'Release, receive and return keys', 'read:assigned', 'write:assigned', 'none'],
    ['condition', 'Condition reports and walkaround videos', 'read:assigned', 'write:assigned', 'none'],
    ['checkins', 'Driver check-ins and pickup reminders', 'read:assigned', 'write:assigned', 'none']
  ],
  'Stock and equipment': [
    ['stock', 'Consumable stock catalogue', 'write:assigned', 'read:assigned', 'read:assigned'],
    ['transfers', 'Restock and transfer items', 'write:assigned', 'none', 'none'],
    ['stocktake', 'Shift stocktakes and discrepancies', 'write:assigned', 'write:assigned', 'write:assigned'],
    ['equipment', 'Reusable equipment catalogue', 'write:assigned', 'read:assigned', 'read:assigned'],
    ['checklists', 'Equipment setup and pack-down', 'write:assigned', 'write:assigned', 'write:assigned']
  ],
  'Outreach and visitors': [
    ['activities', 'Outreach activity and shift debriefs', 'read:assigned', 'none', 'write:assigned'],
    ['photos', 'Shift photos and captions', 'none', 'none', 'write:assigned'],
    ['invites', 'Personal invitations and QR codes', 'none', 'none', 'write:own'],
    ['templates', 'Visitor page templates', 'none', 'none', 'none'],
    ['followup', 'Visitor follow-up records', 'write:assigned', 'none', 'write:assigned'],
    ['reassignFollowup', 'Reassign a visitor follow-up', 'write:assigned', 'none', 'none'],
    ['export', 'Export and share a follow-up', 'write:assigned', 'none', 'write:assigned']
  ],
  'Team and safety': [
    ['tasks', 'To-do list, assignments and issues', 'write:assigned', 'write:assigned', 'write:assigned'],
    ['messages', 'Crew messages and group conversations', 'write:own', 'write:own', 'write:own'],
    ['sos', 'Raise an SOS', 'none', 'write:own', 'write:own'],
    ['sosReview', 'Review and resolve SOS incidents', 'write:assigned', 'none', 'none']
  ],
  'Expenses and administration': [
    ['claims', 'Expense claims and receipt photos', 'write:own', 'write:own', 'write:own'],
    ['repayment', 'Personal reimbursement preferences', 'write:own', 'write:own', 'write:own'],
    ['finance', 'Finance overview and claim details', 'read:assigned', 'read:own', 'read:own'],
    ['approveExpense', 'Pre-approve, approve or decline expenses', 'write:assigned', 'none', 'none'],
    ['markPaid', 'Record a reimbursement as paid', 'write:assigned', 'none', 'none'],
    ['delegation', 'Delegate organiser responsibilities', 'none', 'none', 'none'],
    ['roleAdmin', 'Manage positions and permissions', 'none', 'none', 'none']
  ]
};

const accountFeatures = Object.entries(accountFeatureGroups).flatMap(([group,rows])=>
  rows.map(([id,label])=>({id,label,group,adminOnly:id==='roleAdmin'||id==='delegation'})));
const accountBaseNames = {admin:'Admin',organiser:'Organiser',driver:'Driver',bochur:'Bochur'};
const accountReservedNames = new Set(['admin','administrator','organiser','organizer','assistant','driver','bochur']);
const accountFeatureIds = new Set(accountFeatures.map(f=>f.id));
const accountPositionSelect = 'id,name,base_role AS baseRole,builtin,version,tank,grants_json AS grantsJSON';

function accountDefaultGrants(role) {
  const index={organiser:2,driver:3,bochur:4}[role];
  return Object.fromEntries(Object.values(accountFeatureGroups).flat().map(row=>
    [row[0],role==='admin'?'write:fleet':row[index]||'none']));
}
function accountExpandedPosition(row) {
  if (!row) return null;
  const {grantsJSON,...position}=row;
  const grants=grantsJSON===null?accountDefaultGrants(row.baseRole):JSON.parse(grantsJSON);
  return {...position,builtin:row.builtin===1,grants};
}
// Runtime catalogue initialisation is limited to these four fixed definitions.
// One atomic insert repairs missing defaults without replacing an edited row.
async function ensureAccountPositions(db) {
  const builtins=Object.entries(accountBaseNames);
  const marks=builtins.map(()=>'?').join(',');
  const ids=builtins.map(([id])=>id);
  const stored=await db.prepare('SELECT COUNT(*) AS count FROM account_positions WHERE id IN ('+marks+')').bind(...ids).first();
  if(stored?.count===builtins.length)return;
  const rows=builtins.map(()=>'(?,?,?,?,1)').join(',');
  const params=builtins.flatMap(([id,name])=>[id,name,id,id]);
  await db.prepare('INSERT INTO account_positions (id,name,name_key,base_role,builtin) VALUES '+rows+
    ' ON CONFLICT(id) DO NOTHING').bind(...params).run();
}
export async function resolveAccountPosition(env,id) {
  if(typeof id!=='string'||!id||id.length>64)return null;
  await ensureAccountPositions(env.DB);
  const row=await env.DB.prepare('SELECT '+accountPositionSelect+' FROM account_positions WHERE id=?').bind(id).first();
  return accountExpandedPosition(row);
}
function accountProposedGrants(input,baseRole) {
  if(input===undefined) return accountDefaultGrants(baseRole);
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!accountFeatureIds.has(k)))return null;
  const grants={};
  for(const f of accountFeatures) {
    const value=Object.hasOwn(input,f.id)?input[f.id]:'none';
    if(typeof value!=='string'||!/^(none|(view|read|write):(own|assigned|fleet))$/.test(value)||
        (f.adminOnly && value!=='none'))return null;
    grants[f.id]=value;
  }
  return grants;
}
// Resource scope must come from trusted server records. A filtered tank may only
// access that tank's resources, and can still access non-tank personal actions.
export function positionAllows(account,feature,required,context={}) {
  if(!account||account.status!=='active'||!accountFeatureIds.has(feature))return false;
  const rank={view:1,read:2,write:3};
  if(!Object.hasOwn(rank,required))return false;
  if(account.role==='admin'&&account.positionId==='admin')return true;
  if(feature==='roleAdmin'||feature==='delegation')return false;
  const grant=account.effectiveGrants?.[feature];
  if(typeof grant!=='string')return false;
  const [level,scope]=grant.split(':');
  if(!Object.hasOwn(rank,level)||rank[level]<rank[required])return false;
  if(account.tank && context.tankScoped!==false && account.tank!==context.tankId)return false;
  if(scope==='fleet')return true;
  if(scope==='own')return context.ownerId===account.id;
  return scope==='assigned' && Array.isArray(context.assignedIds) && context.assignedIds.includes(account.id);
}

export async function positionsRequest(req,env) {
  const path=new URL(req.url).pathname;
  const item=/^\/api\/account\/positions\/([a-z0-9-]{1,64})$/.exec(path);
  const collection=path==='/api/account/positions';
  if(!collection&&!item)return json({error:'not_found'},404);
  if(req.method!=='GET'&&crossOrigin(req))return json({error:'origin_mismatch'},403);
  if(!env.DB)return json({error:'account_store_unavailable'},503);
  try {
    const actor=await currentAccount(req,env);
    if(!actor)return json({error:'unauthenticated'},401);
    if(actor.status!=='active'||actor.role!=='admin'||actor.positionId!=='admin')return json({error:'forbidden'},403);
    const adminGuard="EXISTS (SELECT 1 FROM account_members AS actor WHERE actor.id=? AND actor.status='active' AND actor.role='admin' AND (actor.position_id IS NULL OR actor.position_id='admin'))";
    if(collection&&req.method==='GET') {
      const records=await env.DB.prepare('SELECT '+accountPositionSelect+' FROM account_positions WHERE '+adminGuard+
        " ORDER BY builtin DESC, CASE id WHEN 'admin' THEN 0 WHEN 'organiser' THEN 1 WHEN 'driver' THEN 2 WHEN 'bochur' THEN 3 ELSE 4 END, name COLLATE NOCASE").bind(actor.id).all();
      return json({positions:records.results.map(accountExpandedPosition),features:accountFeatures});
    }
    const create=collection&&req.method==='POST';
    if(!create&&!(item&&req.method==='PATCH'))return json({error:'method_not_allowed'},405,{Allow:collection?'GET, POST':'PATCH'});
    if(item?.[1]==='admin')return json({error:'fixed_admin'},403);
    const needsCheck=await authCheckGate(req,env);
    if(needsCheck)return needsCheck;
    const body=await accountBody(req);
    const keys=create?['name','baseRole','tank','grants']:['name','baseRole','tank','grants','version'];
    if(!body||Object.keys(body).some(k=>!keys.includes(k)))return json({error:'invalid_position'},400);
    const existing=create?null:await resolveAccountPosition(env,item[1]);
    if(!create&&!existing)return json({error:'not_found'},404);
    if(!create&&(!Number.isSafeInteger(body.version)||body.version<1))return json({error:'invalid_version'},400);
    const baseRole=existing?.baseRole||body.baseRole;
    if(!['organiser','driver','bochur'].includes(baseRole)||(existing&&body.baseRole!==undefined&&body.baseRole!==baseRole))return json({error:'invalid_base_role'},400);
    const rawName=body.name===undefined?existing?.name:body.name;
    const name=typeof rawName==='string'?rawName.normalize('NFKC').trim().replace(/\s+/g,' '):'';
    if(!name||name.length>80||/[\u0000-\u001f\u007f]/.test(name))return json({error:'invalid_name'},400);
    const key=name.toLowerCase();
    if(accountReservedNames.has(key)&&!(existing?.builtin&&key===accountBaseNames[baseRole].toLowerCase()))return json({error:'reserved_position_name'},409);
    const tank=body.tank===undefined?(existing?.tank||''):body.tank;
    if(typeof tank!=='string'||(tank!==''&&!/^[a-zA-Z0-9_-]{1,80}$/.test(tank)))return json({error:'invalid_tank'},400);
    const grants=body.grants===undefined&&existing?existing.grants:accountProposedGrants(body.grants,baseRole);
    if(!grants)return json({error:'invalid_grants'},400);
    // The unique name key also guards independent simultaneous create/rename.
    const result=create
      ? await env.DB.prepare('INSERT INTO account_positions(id,name,name_key,base_role,builtin,version,tank,grants_json) SELECT ?,?,?,?,0,1,?,? WHERE '+adminGuard+
          ' ON CONFLICT(name_key) DO NOTHING RETURNING '+accountPositionSelect).bind(crypto.randomUUID(),name,key,baseRole,tank,JSON.stringify(grants),actor.id).first()
      : await env.DB.prepare('UPDATE account_positions SET name=?,name_key=?,tank=?,grants_json=?,version=version+1 WHERE id=? AND version=? AND '+adminGuard+
          ' AND NOT EXISTS (SELECT 1 FROM account_positions AS other WHERE other.id!=? AND other.name_key=?) RETURNING '+accountPositionSelect).
            bind(name,key,tank,JSON.stringify(grants),existing.id,body.version,actor.id,existing.id,key).first();
    if(result)return json({position:accountExpandedPosition(result)},create?201:200);
    const verified=await currentAccount(req,env);
    if(verified?.status!=='active'||verified.role!=='admin')return json({error:'forbidden'},403);
    if(!create&&(await resolveAccountPosition(env,existing.id))?.version!==body.version)return json({error:'stale_version'},409);
    return json({error:'duplicate_position_name'},409);
  } catch { return json({error:'account_store_unavailable'},503); }
}
