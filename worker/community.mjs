// One deployment owns one community. Membership, D1 and object-store bindings
// are assigned by the operator and cannot be selected by a request.
export function fieldCommunity(env) {
  const name=env.FIELD_COMMUNITY_NAME??'Melbourne',timeZone=env.FIELD_TIME_ZONE??'Australia/Melbourne';
  const currency=env.FIELD_CURRENCY??'AUD',locale=env.FIELD_LOCALE??'en-AU',cutoff=env.FIELD_RETURN_CUTOFF??'16:30';
  if (typeof name!=='string' || !name.trim() || name.length>80 || /[\u0000-\u001f\u007f]/.test(name)) throw Error('Invalid community name');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff) || !/^[A-Z]{3}$/.test(currency) || !/^[A-Za-z_+\-/0-9]{1,80}$/.test(timeZone)) throw Error('Invalid community settings');
  if (Intl.NumberFormat.supportedLocalesOf([locale]).length!==1 || !Intl.supportedValuesOf('currency').includes(currency)) throw Error('Unsupported community settings');
  new Intl.DateTimeFormat(locale,{timeZone}).format(0);
  let visitorOrigin=null;
  if (env.FIELD_VISITOR_ORIGIN) {
    const u=new URL(env.FIELD_VISITOR_ORIGIN);
    if (u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' || u.search || u.hash) throw Error('Invalid visitor origin');
    visitorOrigin=u.origin;
  }
  return {name:name.trim(),timeZone,currency,locale,cutoff,visitorOrigin};
}
export async function fieldCommunityRequest(req,env) {
  const path=new URL(req.url).pathname;
  if (!['GET','HEAD'].includes(req.method)) return json({error:'method_not_allowed'},405,{Allow:'GET, HEAD'});
  let data,status=200;
  try {
    const settings=fieldCommunity(env);
    if (path==='/api/v1/community') data=settings;
    else if (path==='/api/v1/health') {
      // Read a schema field. An uninitialised DB or missing binding is unhealthy.
      await env.DB.prepare('SELECT id FROM field_shifts LIMIT 1').first();
      data={status:'ready',version:1};
    } else return json({error:'not_found'},404);
  } catch { data={status:'unavailable'};status=503; }
  return req.method==='HEAD'?new Response(null,{status,headers:{'Cache-Control':'no-store'}}):json(data,status);
}
