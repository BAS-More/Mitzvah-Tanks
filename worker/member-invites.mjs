// Preview and redeem need a session, so for now only an existing member can reach them; a new person
// gets 401 until the invite redemption task rebuilds this path. A link is single-use and also
// requires the invited address to match the signed-in member.
const inviteLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const inviteColumns = 'id,email,name,role,position_id AS positionId,status,created_at AS createdAt,expires_at AS expiresAt';
const inviteAdmin = "EXISTS (SELECT 1 FROM account_members WHERE id=? AND status='active' AND role='admin' AND COALESCE(position_id,role)='admin')";

function invitePublic(row, now) {
  const {id,email,name,role,positionId,createdAt,expiresAt} = row;
  const expired = row.status === 'pending' && expiresAt <= now;
  return {id,email,name,role,positionId,createdAt,expiresAt,status:expired?'expired':row.status};
}

async function inviteTokenHash(token) {
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
}

function inviteNameValid(value) {
  return typeof value === 'string' && value.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);
}

async function inviteCreate(req, env, admin, now) {
  const body = await accountBody(req);
  if (!body || Object.keys(body).some(k=>!['email','name','role','positionId'].includes(k)))return json({error:'invalid_request'},400);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/u.test(email) || email.length>254 || /[\u0000-\u001f\u007f]/.test(email))return json({error:'invalid_email'},400);
  if (body.name!==undefined && !inviteNameValid(body.name))return json({error:'invalid_name'},400);
  const name=(body.name||'').trim();
  const selector=body.positionId??body.role;
  if(typeof selector!=='string'||selector.length>80)return json({error:'invalid_position'},400);
  const pos=await resolveAccountPosition(env,selector);
  if(!pos || (body.role!==undefined && body.role!==pos.baseRole))return json({error:'invalid_position'},400);
  const id=crypto.randomUUID(), token=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const expiresAt=new Date(Date.parse(now)+inviteLifetimeMs).toISOString();
  const avoidMember="NOT EXISTS (SELECT 1 FROM account_members WHERE lower(email)=? AND status IN ('active','revoked'))";
  const changes=await env.DB.batch([
    env.DB.prepare("UPDATE crew_invites SET status='expired' WHERE email=? AND status='pending' AND expires_at<=? AND "+inviteAdmin).bind(email,now,admin.id),
    env.DB.prepare("INSERT INTO crew_invites(id,token_hash,email,name,role,position_id,created_by,created_at,expires_at) "+
      "SELECT ?,?,?,?,?,?,?,?,? WHERE "+inviteAdmin+" AND "+avoidMember+
      " AND NOT EXISTS (SELECT 1 FROM crew_invites WHERE email=? AND status='pending') RETURNING "+inviteColumns)
      .bind(id,await inviteTokenHash(token),email,name,pos.baseRole,pos.id,admin.id,now,expiresAt,admin.id,email,email)
  ]);
  const saved=changes[1].results[0];
  if(saved)return json({invite:invitePublic(saved,now),token},201);
  const still=await currentAccount(req,env);
  if(still?.role!=='admin'||still?.positionId!=='admin'||still?.status!=='active')return json({error:'forbidden'},403);
  const member=await env.DB.prepare("SELECT status FROM account_members WHERE lower(email)=? AND status IN ('active','revoked') LIMIT 1").bind(email).first();
  if(member)return json({error:member.status==='revoked'?'access_revoked':'already_active'},409);
  return json({error:'pending_invite_exists'},409);
}

async function inviteRecipient(req,env,identity,now,preview) {
  const b=await accountBody(req);
  if(!b || typeof b.token!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(b.token))return json({error:'invalid_invite'},404);
  if(!preview && (!inviteNameValid(b.name)||!b.name.trim()))return json({error:'invalid_name'},400);
  const tokenHash=await inviteTokenHash(b.token), email=identity.email.trim().toLowerCase();
  const lookup=env.DB.prepare('SELECT '+inviteColumns+',accepted_by FROM crew_invites WHERE token_hash=?').bind(tokenHash);
  const diagnose=async row=>{
    if(!row)return json({error:'invalid_invite'},404);
    if(!email||row.email!==email)return json({error:'wrong_account'},403);
    if(row.status==='revoked')return json({error:'invite_revoked'},410);
    if(row.status==='expired'||(row.status==='pending'&&row.expiresAt<=now))return json({error:'invite_expired'},410);
    const member=preview
      ? await env.DB.prepare('SELECT status FROM account_members WHERE subject=?').bind(identity.subject).first()
      : await currentAccount(req,env);
    if(member?.status==='revoked')return json({error:'access_revoked'},403);
    if(row.status==='accepted'){
      if(row.accepted_by===identity.subject && member?.status==='active')return json({account:preview?await currentAccount(req,env):member});
      return json({error:'invite_used'},409);
    }
    if(member?.status==='active')return json({error:'already_active'},409);
    return null;
  };
  const row=await lookup.first(), early=await diagnose(row);
  if(early)return early;
  if(preview){
    const position=await resolveAccountPosition(env,row.positionId);
    if(!position||position.baseRole!==row.role)return json({error:'invalid_position'},409);
    return json({invite:{name:row.name,email:row.email,role:row.role,positionId:row.positionId,positionName:position.name}});
  }
  const receipt=crypto.randomUUID(), name=b.name.trim();
  // D1 runs each batch in a single transaction. Only the request which wins
  // the invite UPDATE can grant that position; later retries only read it.
  const applied=await env.DB.batch([
    env.DB.prepare("UPDATE crew_invites SET status='accepted',accepted_by=?,acceptance_id=? "+
      "WHERE id=? AND token_hash=? AND status='pending' AND expires_at>? AND email=? "+
      "AND EXISTS (SELECT 1 FROM account_positions p WHERE p.id=crew_invites.position_id AND p.base_role=crew_invites.role) "+
      "AND NOT EXISTS (SELECT 1 FROM account_members WHERE (subject=? OR lower(email)=?) AND status IN ('active','revoked')) RETURNING id")
      .bind(identity.subject,receipt,row.id,tokenHash,now,email,identity.subject,email),
    env.DB.prepare("INSERT INTO account_members(id,subject,name,email,profile_name,role,position_id,status,version) "+
      "SELECT ?,?,?,?, ?,role,position_id,'active',1 FROM crew_invites WHERE id=? AND acceptance_id=? AND accepted_by=? "+
      "ON CONFLICT(subject) DO UPDATE SET name=excluded.name,email=excluded.email,profile_name=excluded.profile_name,role=excluded.role,position_id=excluded.position_id,status='active',version=account_members.version+1 "+
      "WHERE account_members.status='pending' RETURNING id").bind(crypto.randomUUID(),identity.subject,identity.name,identity.email,name,row.id,receipt,identity.subject)
  ]);
  if(applied[0].results.length && applied[1].results.length)return json({account:await currentAccount(req,env)});
  const final=await diagnose(await lookup.first());
  if(final)return final;
  const occupied=await env.DB.prepare("SELECT status FROM account_members WHERE lower(email)=? AND status IN ('active','revoked') LIMIT 1").bind(email).first();
  return json({error:occupied?(occupied.status==='revoked'?'access_revoked':'already_active'):'invalid_position'},409);
}

export async function memberInviteRequest(req,env) {
  const path=new URL(req.url).pathname;
  const revoke=/^\/api\/invites\/([0-9a-f-]{36})\/revoke$/.exec(path);
  const collection=path==='/api/invites', redeem=path==='/api/invites/redeem', preview=path==='/api/invites/preview';
  if(!collection&&!redeem&&!preview&&!revoke)return json({error:'not_found'},404);
  if(req.method!=='GET' && crossOrigin(req))return json({error:'origin_mismatch'},403);
  if(!env.DB)return json({error:'account_store_unavailable'},503);
  const now=new Date().toISOString();
  try {
    const identity=await accountIdentity(req,env);
    if(!identity)return json({error:'unauthenticated'},401);
    if(preview||redeem)return req.method==='POST'?await inviteRecipient(req,env,identity,now,preview):json({error:'method_not_allowed'},405,{Allow:'POST'});
    const admin=await currentAccount(req,env);
    if(admin.status!=='active'||admin.role!=='admin'||admin.positionId!=='admin')return json({error:'forbidden'},403);
    if(revoke && req.method==='POST'){
      const res=await env.DB.prepare("UPDATE crew_invites SET status='revoked' WHERE id=? AND status IN ('pending','revoked') AND "+inviteAdmin+
        " RETURNING "+inviteColumns).bind(revoke[1],admin.id).first();
      if(res)return json({invite:invitePublic(res,now)});
      return json({error:'stale_invite'},409);
    }
    if(collection && req.method==='POST')return await inviteCreate(req,env,admin,now);
    if(collection && req.method==='GET'){
      const r=await env.DB.prepare('SELECT '+inviteColumns+' FROM crew_invites WHERE '+inviteAdmin+' ORDER BY created_at DESC,id DESC').bind(admin.id).all();
      return json({invites:r.results.map(row=>invitePublic(row,now))});
    }
    return json({error:'method_not_allowed'},405,{Allow:revoke?'POST':'GET, POST'});
  }catch{return json({error:'invite_store_unavailable'},503);}
}
