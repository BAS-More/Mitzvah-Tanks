// Sites supplies the per-Site subject at its authenticated edge. Only this
// subject, never an email, sample participant or role in a request, is trusted.
const accountRoles = ['admin', 'organiser', 'driver', 'bochur'];
const accountPublicFields = `id, COALESCE(NULLIF(profile_name,''),name) AS name, email, status, role, version,
  CASE WHEN status='active' THEN COALESCE(position_id,role) END AS positionId,
  CASE WHEN status='active' THEN (
    SELECT pos.name FROM account_positions pos WHERE pos.id=COALESCE(account_members.position_id,account_members.role)
  ) END AS positionName`;

function accountIdentity(request) {
  const subject = request.headers.get('oai-authenticated-user-id');
  if (!subject || !subject.trim()) return null;
  const email = (request.headers.get('oai-authenticated-user-email') || '').trim().slice(0,320);
  let name = request.headers.get('oai-authenticated-user-full-name') || '';
  if (name && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = ''; }
  }
  return {subject, email, name:name.trim().slice(0,160) || email || 'Participant'};
}

export async function currentAccount(request, env) {
  const identity = accountIdentity(request);
  if (!identity) return null;
  const db = env.DB;
  const lookup = db.prepare('SELECT '+accountPublicFields+' FROM account_members WHERE subject=?').bind(identity.subject);
  let member = await lookup.first();
  if (identity.subject === env.FIELD_INITIAL_ADMIN_ID && (!member || member.status==='pending')) {
    // The marker survives all role changes and revocations. The single statement
    // can also claim a pre-existing, still-pending row for the bound subject.
    await db.prepare(`
      INSERT INTO account_members(id,subject,name,email,status,role,version,owner_bootstrap)
      SELECT ?,?,?,?,'active','admin',1,1
      WHERE NOT EXISTS (
        SELECT 1 FROM account_members WHERE owner_bootstrap=1 OR (role='admin' AND status='active')
      )
      ON CONFLICT(subject) DO UPDATE SET
        name=excluded.name,email=excluded.email,status='active',role='admin',
        version=account_members.version+1,owner_bootstrap=1
      WHERE account_members.status='pending' AND account_members.owner_bootstrap=0
    `).bind(crypto.randomUUID(),identity.subject,identity.name,identity.email).run();
    member = await lookup.first();
  }
  const account={...identity,...(member || {id:null,status:'unassigned',role:null,version:0,positionId:null,positionName:null})};
  if(account.status==='active') {
    const position=await resolveAccountPosition(env,account.positionId);
    if(!position||position.baseRole!==account.role)throw Error('Invalid member position');
    account.effectiveGrants=position.grants;
    account.tank=position.tank;
    account.positionName=position.name;
  }
  return account;
}

async function accountBody(req, allowEmpty=false) {
  if (!req.body) return allowEmpty ? {} : null;
  if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json') return null;
  const body = await readJSON(req);
  const value = body.value;
  return value && typeof value==='object' && !Array.isArray(value) ? value : null;
}

export async function accountRequest(req, env) {
  const path = new URL(req.url).pathname;
  const item = /^\/api\/account\/members\/([a-f\d-]{36})$/.exec(path);
  const members = path==='/api/account/members';
  if (!members && !item && path!=='/api/account/session' && path!=='/api/account/request') return json({error:'not_found'},404);
  if (req.method!=='GET' && crossOrigin(req)) return json({error:'origin_mismatch'},403);
  if (!accountIdentity(req)) return json({error:'unauthenticated'},401);
  if (!env.DB) return json({error:'account_store_unavailable'},503);
  try {
    const actor = await currentAccount(req,env);
    if (path==='/api/account/session') {
      if (req.method!=='GET') return json({error:'method_not_allowed'},405,{Allow:'GET'});
      return json({account:actor});
    }
    if (path==='/api/account/request') {
      if (req.method!=='POST') return json({error:'method_not_allowed'},405,{Allow:'POST'});
      const body = await accountBody(req,true);
      if (!body || Object.keys(body).length) return json({error:'invalid_request'},400);
      if (actor.status==='revoked') return json({error:'access_revoked'},403);
      if (actor.status!=='unassigned') return json({account:actor});
      await env.DB.prepare(`
        INSERT INTO account_members(id,subject,name,email,status,role,version)
        VALUES(?,?,?,?,'pending',NULL,1)
        ON CONFLICT(subject) DO NOTHING
      `).bind(crypto.randomUUID(),actor.subject,actor.name,actor.email).run();
      const fresh=await currentAccount(req,env);
      return fresh.status==='revoked' ? json({error:'access_revoked'},403) : json({account:fresh});
    }
    if (actor.status!=='active' || actor.role!=='admin' || actor.positionId!=='admin') return json({error:'forbidden'},403);
    const activeAdmin = "EXISTS (SELECT 1 FROM account_members AS actor WHERE actor.id=? AND actor.status='active' AND actor.role='admin' AND (actor.position_id IS NULL OR actor.position_id='admin'))";
    if (members && req.method==='GET') {
      const list=await env.DB.prepare('SELECT '+accountPublicFields+' FROM account_members WHERE '+activeAdmin+
        " ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name COLLATE NOCASE, id").bind(actor.id).all();
      return json({members:list.results});
    }
    if (!['PATCH','POST'].includes(req.method)) return json({error:'method_not_allowed'},405,{Allow:members?'GET, PATCH, POST':'PATCH, POST'});
    const body=await accountBody(req);
    if (!body || Object.keys(body).some(key=>!['id','version','role','positionId','status'].includes(key))) return json({error:'invalid_member_change'},400);
    const id=item ? item[1] : body.id;
    const {status,version}=body;
    const active=status==='active';
    if (typeof id!=='string' || !/^[a-f\d-]{36}$/.test(id) || (item && body.id!==undefined && body.id!==id) ||
        !Number.isSafeInteger(version) || version<1 || (!active && status!=='revoked') ||
        (!active && (body.role!=null || body.positionId!=null))) return json({error:'invalid_member_change'},400);
    const position=active?await resolveAccountPosition(env,body.positionId ?? body.role):null;
    if(active && (!position || (body.role!==undefined && body.role!==position.baseRole)))return json({error:'invalid_position'},400);
    const nextRole=position?.baseRole ?? null;
    // Admin authorization, optimistic concurrency and the last-admin invariant
    // are revalidated inside the same SQLite write, including self-demotion.
    const updated=await env.DB.prepare(`
      UPDATE account_members SET status=?,role=?,position_id=?,version=version+1
      WHERE id=? AND version=? AND `+activeAdmin+`
        AND (status!='active' OR role!='admin' OR ?=1 OR EXISTS (
          SELECT 1 FROM account_members AS other
          WHERE other.id!=? AND other.role='admin' AND other.status='active'
        ))
      RETURNING `+accountPublicFields
    ).bind(status,nextRole,position?.id ?? null,id,version,actor.id,nextRole==='admin'?1:0,id).first();
    if (updated) return json({member:updated});
    const stillAdmin=await env.DB.prepare("SELECT 1 FROM account_members WHERE id=? AND status='active' AND role='admin'").bind(actor.id).first();
    if (!stillAdmin) return json({error:'forbidden'},403);
    const target=await env.DB.prepare('SELECT version FROM account_members WHERE id=?').bind(id).first();
    if (!target) return json({error:'not_found'},404);
    return json({error:target.version===version?'last_admin':'stale_version'},409);
  } catch { return json({error:'account_store_unavailable'},503); }
}
