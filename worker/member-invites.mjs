// Accepting needs both the secret single-use link and a code sent to an invited contact: the browser must
// hold the verified invite challenge (see authInviteChallenge in auth.mjs) for this very invite.
const inviteLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const inviteColumns = 'id,email,phone,name,role,position_id AS positionId,status,created_at AS createdAt,expires_at AS expiresAt';
const inviteAdmin = "EXISTS (SELECT 1 FROM account_members WHERE id=? AND status='active' AND role='admin' AND COALESCE(position_id,role)='admin')";

function invitePublic(row, now) {
  const {id,email,phone,name,role,positionId,createdAt,expiresAt} = row;
  const expired = row.status === 'pending' && expiresAt <= now;
  return {id,email,phone,name,role,positionId,createdAt,expiresAt,status:expired?'expired':row.status};
}

async function inviteTokenHash(token) {
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
}

// Status of an active or revoked member holding either contact. Binds: email, email, phone.
const inviteHeld="SELECT m.status FROM account_members m WHERE m.status IN ('active','revoked') AND (lower(m.email)=? OR EXISTS "+
  "(SELECT 1 FROM account_contacts c WHERE c.member_id=m.id AND ((c.kind='email' AND c.value=?) OR (c.kind='phone' AND c.value=?))))";

function inviteNameValid(value) {
  return typeof value === 'string' && value.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);
}

async function inviteCreate(req, env, admin, now) {
  const body = await accountBody(req);
  if (!body || Object.keys(body).some(k=>!['email','phone','name','role','positionId'].includes(k)))return json({error:'invalid_request'},400);
  const given=value=>value!==undefined&&value!==null&&value!=='';
  const emailContact=given(body.email)?authContact(body.email):null, phoneContact=given(body.phone)?authContact(body.phone):null;
  if(given(body.email)&&emailContact?.kind!=='email')return json({error:'invalid_email'},400);
  if(given(body.phone)&&phoneContact?.kind!=='phone')return json({error:'invalid_phone'},400);
  const email=emailContact?.value??null, phone=phoneContact?.value??null;
  if(!email&&!phone)return json({error:'contact_required'},400);
  if (body.name!==undefined && !inviteNameValid(body.name))return json({error:'invalid_name'},400);
  const name=(body.name||'').trim();
  const selector=body.positionId??body.role;
  if(typeof selector!=='string'||selector.length>80)return json({error:'invalid_position'},400);
  const pos=await resolveAccountPosition(env,selector);
  if(!pos || (body.role!==undefined && body.role!==pos.baseRole))return json({error:'invalid_position'},400);
  if(pos.baseRole==='admin'&&!(email&&phone))return json({error:'both_contacts_required'},400);
  // A phone alone is reached only by a WhatsApp code. Off or badly set up: refused. A relay that is only out of touch: allowed, with a warning.
  if(phone&&!email&&!authWhatsAppReady(env))return json({error:'whatsapp_unavailable'},503);
  const id=crypto.randomUUID(), token=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const expiresAt=new Date(Date.parse(now)+inviteLifetimeMs).toISOString();
  const changes=await env.DB.batch([
    env.DB.prepare("UPDATE crew_invites SET status='expired' WHERE (email=? OR phone=?) AND status='pending' AND expires_at<=? AND "+inviteAdmin).bind(email,phone,now,admin.id),
    env.DB.prepare("INSERT INTO crew_invites(id,token_hash,email,phone,name,role,position_id,created_by,created_at,expires_at) "+
      "SELECT ?,?,?,?,?,?,?,?,?,? WHERE "+inviteAdmin+" AND NOT EXISTS ("+inviteHeld+")"+
      " AND NOT EXISTS (SELECT 1 FROM crew_invites WHERE (email=? OR phone=?) AND status='pending') RETURNING "+inviteColumns)
      .bind(id,await inviteTokenHash(token),email,phone,name,pos.baseRole,pos.id,admin.id,now,expiresAt,admin.id,email,email,phone,email,phone)
  ]);
  const saved=changes[1].results[0];
  if(saved) {
    let warn=false;
    if(phone&&!email)try { warn=!await authWhatsAppAvailable(env,Date.parse(now)); } catch { warn=true; }
    return json({invite:invitePublic(saved,now),token,...(warn?{warning:'whatsapp_unreachable'}:{})},201);
  }
  const still=await currentAccount(req,env);
  if(!still)return json({error:'unauthenticated'},401);
  if(still?.role!=='admin'||still?.positionId!=='admin'||still?.status!=='active')return json({error:'forbidden'},403);
  const member=await env.DB.prepare(inviteHeld+' LIMIT 1').bind(email,email,phone).first();
  if(member)return json({error:member.status==='revoked'?'access_revoked':'already_active'},409);
  return json({error:'pending_invite_exists'},409);
}

async function inviteRecipient(req,env,identity,now,preview) {
  const challenge=await authInviteChallenge(req,env);
  if(!identity&&!challenge)return json({error:'unauthenticated'},401);
  const b=await accountBody(req);
  if(!b || typeof b.token!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(b.token))return json({error:'invalid_invite'},404);
  if(!preview && (!inviteNameValid(b.name)||!b.name.trim()))return json({error:'invalid_name'},400);
  const tokenHash=await inviteTokenHash(b.token);
  const lookup=()=>env.DB.prepare('SELECT '+inviteColumns+',accepted_by FROM crew_invites WHERE token_hash=?').bind(tokenHash).first();
  const row=await lookup();
  // A retry by the member this invite created only reads their account.
  if(row?.status==='accepted'&&identity&&row.accepted_by===identity.subject)return json({account:await currentAccount(req,env)});
  if(!challenge)return json({error:'unauthenticated'},401);
  if(!row)return json({error:'invalid_invite'},404);
  const contact=challenge.invite_id===row.id?await authInviteContact(env,challenge,row):null;
  if(!contact)return json({error:'wrong_account'},403);
  const diagnose=async(invite,at=now)=>{
    if(!invite)return json({error:'invalid_invite'},404);
    if(invite.status==='revoked')return json({error:'invite_revoked'},410);
    if(invite.status==='expired'||(invite.status==='pending'&&invite.expiresAt<=at))return json({error:'invite_expired'},410);
    if(invite.status==='accepted')return json({error:'invite_used'},409);
    const holder=await env.DB.prepare(inviteHeld+' LIMIT 1').bind(invite.email,invite.email,invite.phone).first();
    if(holder)return json({error:holder.status==='revoked'?'access_revoked':'already_active'},409);
    return null;
  };
  const early=await diagnose(row);
  if(early)return early;
  if(preview){
    const position=await resolveAccountPosition(env,row.positionId);
    if(!position||position.baseRole!==row.role)return json({error:'invalid_position'},409);
    return json({invite:{name:row.name,email:contact.kind==='email'?contact.value:null,phone:contact.kind==='phone'?contact.value:null,role:row.role,positionId:row.positionId,positionName:position.name}});
  }
  const joined=await authRedeemInvite(env,challenge,row,contact,tokenHash,b.name.trim());
  if(joined){
    // The invitation is used up by now: the session must reach the browser even if this read fails.
    let account=null;
    try { account=await currentAccount(new Request(req.url,{headers:{Cookie:authSessionCookie+'='+joined.token}}),env); } catch {}
    return authReply({account},200,joined.cookies);
  }
  // The write sampled its own time: judge expiry by a fresh one, not the request's start.
  return await diagnose(await lookup(),new Date(Date.now()).toISOString())||(await authInviteChallenge(req,env)?json({error:'invalid_position'},409):json({error:'unauthenticated'},401));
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
    if(preview||redeem)return req.method==='POST'?await inviteRecipient(req,env,identity,now,preview):json({error:'method_not_allowed'},405,{Allow:'POST'});
    if(!identity)return json({error:'unauthenticated'},401);
    const admin=await currentAccount(req,env);
    if(!admin?.status)return json({error:'unauthenticated'},401);
    if(admin.status!=='active'||admin.role!=='admin'||admin.positionId!=='admin')return json({error:'forbidden'},403);
    if(req.method==='POST'){const needsCheck=await authCheckGate(req,env);if(needsCheck)return needsCheck;}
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
