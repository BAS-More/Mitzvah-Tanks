/* A signed-in member must be explicitly linked to a participant before real bank entry is enabled.
   REIMBURSEMENT_MEMBERS is a JSON object keyed by the member id shown in the Admin member list.
   Each entry has personId and optionally finance:true. Never derive this mapping from demo state.
   The member comes from the session cookie only. This is async: every caller must await it, because
   an un-awaited promise is truthy. */
async function rbMember(req,env){
  if(!env.REIMBURSEMENT_MEMBERS)return null;
  const session=await authSession(req,env);
  if(!session)return null;
  const members=JSON.parse(env.REIMBURSEMENT_MEMBERS);
  return Object.hasOwn(members,session.memberId)?members[session.memberId]:null;
}
function rbPrivateSummary(record){
  return {method:record.method,profileRef:record.ref,practice:false,
    accountLast4:record.method==='bank'?record.account.slice(-4):''};
}
async function reimbursementProfileRequest(req,env){
  try{
    const url=new URL(req.url), person=url.searchParams.get('person')||'';
    if(!/^[a-zA-Z0-9_-]{1,80}$/.test(person))return json({error:'invalid_person'},400);
    if(crossOrigin(req))return json({error:'origin_mismatch'},403);
    const member=await rbMember(req,env), own=member?.personId===person;
    const prefix='private-repayments/'+person+'/', pointerKey=prefix+'current';
    const ref=url.searchParams.get('ref');
    if(req.method==='GET'&&ref){
      if(!member||member.personId!==url.searchParams.get('viewer')||(!own&&member.finance!==true))return json({error:'access_denied'},403);
      if(!/^[a-f0-9-]{36}$/.test(ref))return json({error:'invalid_ref'},400);
      const object=await env.BUCKET.get(prefix+ref);
      if(!object)return json({error:'not_found'},404);
      return json({details:await object.json()});
    }
    if(req.method==='GET'&&!own)return json({mode:'practice',profile:null});
    if(!own)return json({error:'identity_not_linked'},403);
    if(!env.BUCKET)return json({error:'storage_unavailable'},503);
    const head=await env.BUCKET.get(pointerKey), saved=head?await head.json():null;
    if(req.method==='GET'){
      if(!saved)return json({mode:'linked',profile:null});
      const current=await env.BUCKET.get(prefix+saved.profileRef);
      if(!current)return json({error:'profile_unavailable'},503);
      const record=await current.json();
      return json({mode:'linked',profile:{...saved,instructions:record.instructions}});
    }
    if(req.method!=='PUT')return json({error:'method_not_allowed'},405,{Allow:'GET, PUT'});
    if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')return json({error:'expected_json'},415);
    const {value:d}=await readJSON(req);
    if(!d||!['bank','cash','other'].includes(d.method)||typeof d.instructions!=='string'||d.instructions.length>600||
      (d.method==='other'&&!d.instructions.trim()))return json({error:'invalid_details'},400);
    if(d.method==='bank'&&(typeof d.accountName!=='string'||!d.accountName.trim()||d.accountName.length>100||
      typeof d.bsb!=='string'||!/^\d{6}$/.test(d.bsb)||typeof d.account!=='string'||!/^\d{5,12}$/.test(d.account)))return json({error:'invalid_bank'},400);
    if(d.expectedRef!==(saved?.profileRef||''))return json({error:'profile_changed'},409);
    const record={method:d.method,instructions:d.instructions.trim(),ref:crypto.randomUUID()};
    if(d.method==='bank')Object.assign(record,{accountName:d.accountName.trim(),bsb:d.bsb,account:d.account});
    const summary=rbPrivateSummary(record);
    await env.BUCKET.put(prefix+record.ref,JSON.stringify(record));
    const savedHead=await env.BUCKET.put(pointerKey,JSON.stringify(summary),{onlyIf:head?{etagMatches:head.etag}:{etagDoesNotMatch:'*'}});
    if(!savedHead){
      await env.BUCKET.delete(prefix+record.ref);
      return json({error:'profile_changed'},409);
    }
    return json({profile:summary});
  }catch{return json({error:'profile_unavailable'},503);}
}
