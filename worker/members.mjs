// Identity comes only from the app's own session cookie (see authSession in auth.mjs). No request
// header, whatever its name, says who the caller is. The member's status is read on every request,
// so a revoked member is refused at once.
const accountRoles = ['admin', 'organiser', 'driver', 'bochur'];
const accountPublicFields = `id, COALESCE(NULLIF(profile_name,''),name) AS name, email, status, role, version,
  CASE WHEN status='active' THEN COALESCE(position_id,role) END AS positionId,
  CASE WHEN status='active' THEN (
    SELECT pos.name FROM account_positions pos WHERE pos.id=COALESCE(account_members.position_id,account_members.role)
  ) END AS positionName`;

// {subject, email, name, memberId, checkedAt} for the member whose live session the request carries,
// else null. `subject` is the member's stored subject, so receipt ownership does not change.
async function accountIdentity(request, env) {
  const session = await authSession(request, env);
  if (!session) return null;
  const row = await env.DB.prepare("SELECT subject, email, COALESCE(NULLIF(profile_name,''),name) AS name FROM account_members WHERE id=? AND status='active'").bind(session.memberId).first();
  if (!row) return null;
  return {subject:row.subject, email:row.email, name:(row.name||'').trim().slice(0,160) || row.email || 'Participant', memberId:session.memberId, checkedAt:session.checkedAt};
}

export async function currentAccount(request, env) {
  const identity = await accountIdentity(request, env);
  if (!identity) return null;
  const member = await env.DB.prepare('SELECT '+accountPublicFields+' FROM account_members WHERE id=?').bind(identity.memberId).first();
  if (!member) return null;
  const account={subject:identity.subject,...member,name:member.name||identity.name};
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
  if (/^\/api\/account\/members\/[^/]+\/recovery\/cancel$/.test(path)) return authRecoveryAdminCancel(req,env);
  if (!members && !item && path!=='/api/account/session') return json({error:'not_found'},404);
  if (req.method!=='GET' && crossOrigin(req)) return json({error:'origin_mismatch'},403);
  if (!env.DB) return json({error:'account_store_unavailable'},503);
  try {
    const actor = await currentAccount(req,env);
    if (!actor) return json({error:'unauthenticated'},401);
    if (path==='/api/account/session') {
      if (req.method!=='GET') return json({error:'method_not_allowed'},405,{Allow:'GET'});
      const recovery=actor.role==='admin'?await authRecoveryOwn(env,actor.id):null;
      return json({account:actor,...(recovery?{recovery}:{})});
    }
    if (actor.status!=='active' || actor.role!=='admin' || actor.positionId!=='admin') return json({error:'forbidden'},403);
    const activeAdmin = "EXISTS (SELECT 1 FROM account_members AS actor WHERE actor.id=? AND actor.status='active' AND actor.role='admin' AND (actor.position_id IS NULL OR actor.position_id='admin'))";
    if (members && req.method==='GET') {
      const list=await env.DB.prepare('SELECT '+accountPublicFields+' FROM account_members WHERE '+activeAdmin+
        " ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name COLLATE NOCASE, id").bind(actor.id).all();
      const recoveries=list.results.length?await authRecoveryList(env):new Map();
      return json({members:list.results.map(m=>recoveries.has(m.id)?{...m,recovery:recoveries.get(m.id)}:m)});
    }
    if (!['PATCH','POST'].includes(req.method)) return json({error:'method_not_allowed'},405,{Allow:members?'GET, PATCH, POST':'PATCH, POST'});
    const needsCheck=await authCheckGate(req,env);
    if (needsCheck) return needsCheck;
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
    // owner_bootstrap marks an Admin who ever was one: the first-Admin claim is closed for good (auth.mjs).
    const [changed]=await env.DB.batch([env.DB.prepare(`
      UPDATE account_members SET status=?,role=?,position_id=?,version=version+1,
        owner_bootstrap=CASE WHEN role='admin' THEN 1 ELSE owner_bootstrap END
      WHERE id=? AND version=? AND `+activeAdmin+`
        AND (status!='active' OR role!='admin' OR ?=1 OR EXISTS (
          SELECT 1 FROM account_members AS other
          WHERE other.id!=? AND other.role='admin' AND other.status='active'
        ))
      RETURNING `+accountPublicFields
    ).bind(status,nextRole,position?.id ?? null,id,version,actor.id,nextRole==='admin'?1:0,id),...authRevokedStatements(env,id)]);
    const updated=changed.results[0];
    if (updated) return json({member:updated});
    const stillAdmin=await env.DB.prepare("SELECT 1 FROM account_members WHERE id=? AND status='active' AND role='admin'").bind(actor.id).first();
    if (!stillAdmin) return json({error:'forbidden'},403);
    const target=await env.DB.prepare('SELECT version FROM account_members WHERE id=?').bind(id).first();
    if (!target) return json({error:'not_found'},404);
    return json({error:target.version===version?'last_admin':'stale_version'},409);
  } catch { return json({error:'account_store_unavailable'},503); }
}
