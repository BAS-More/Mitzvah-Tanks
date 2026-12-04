const samplePages = new Set(['/practice', '/phones', '/tour', '/checklist', '/fieldbook.html']);

function sendSiteAsset(req, body, type, extra = {}) {
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {'Content-Type':type, 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', ...extra}
  });
}
function accountRedirect(path) {
  return new Response(null, {status:303, headers:{Location:path, 'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer'}});
}

export default {
async scheduled(event,env,ctx) {
  ctx.waitUntil(fieldRunJobs(env).then(jobs=>{
    if(Object.values(jobs).includes('failed'))throw Error('Field job failed: '+Object.keys(jobs).filter(name=>jobs[name]==='failed').join(', '));
  }));
},
async fetch(req, env, ctx) {
  const url = new URL(req.url);
  if(url.pathname.startsWith('/api/v1/field/')){
    url.pathname=url.pathname.replace('/api/v1/field/','/api/field/');
    req=new Request(url,req);
  }
  const path = url.pathname.replace(/\/$/,'') || '/';
  try {
    // With WhatsApp on, an Admin lacking a verified contact reaches only sign-in and My account (pages hold no data).
    if (path.startsWith('/api/') && !path.startsWith('/api/auth/') && path !== '/api/account/session' && path !== '/api/account/contacts' && path !== '/api/account/contacts/verify' &&
      await authAdminNeedsContacts(req,env)) return json({error:'contacts_required'},403);
    if (path === '/api/auth' || path.startsWith('/api/auth/')) return await authRequest(req,env,ctx);
    if (path === '/api/v1/jobs/tick') return await fieldJobRequest(req,env);
    if (path === '/api/v1/backup') return await backupRequest(req,env);
    if (path === '/api/v1/restore/object' || path === '/api/v1/restore/database') return await restoreRequest(req,env);
    if (path === '/api/linked-device/relay') return await fieldWARelayRequest(req,env);
    if (path === '/api/v1/health' || path === '/api/v1/community') return fieldCommunityRequest(req,env);
    if (path.startsWith('/visit/')) return fieldVisitorRequest(req,env);
    if (path === '/api/account/positions' || path.startsWith('/api/account/positions/')) return await positionsRequest(req,env);
    if (path === '/api/account/contacts' || path.startsWith('/api/account/contacts/')) return await authContactsRequest(req,env,ctx);
    if (/^\/api\/account\/members\/[^/]+\/contact$/.test(path)) return await authMemberContactRequest(req,env);
    if (path === '/api/account' || path.startsWith('/api/account/')) return await accountRequest(req,env);
    if (path === '/api/invites' || path.startsWith('/api/invites/')) return await memberInviteRequest(req,env);

    if (path.startsWith('/api/')) {
      const member = await currentAccount(req,env);
      if (!member) return json({error:'sign_in_required'},401);
      if (member.status !== 'active') return json({error:'access_denied'},403);
      if(path.startsWith('/api/field/')){
        fieldCommunity(env);
        if(!['GET','HEAD'].includes(req.method) && crossOrigin(req))return json({error:'origin_mismatch'},403);
        const section=path.split('/')[3];
        const handlers={roster:fieldRosterRequest,custody:fieldCustodyRequest,status:fieldStatusRequest,
          reminders:fieldStatusRequest,whatsapp:fieldWhatsAppRequest,outreach:fieldOutreachRequest,
          media:fieldMediaRequest,fleet:fieldFleetRequest,cover:fieldFleetRequest};
        return Object.hasOwn(handlers,section)?await handlers[section](req,env,member):json({error:'not_found'},404);
      }
      if (path === '/api/reimbursement-profile') return await fieldReimbursementRequest(req,env,member);
      if (member.role !== 'admin') return json({error:'access_denied'},403);
      return await handleApi(req,env);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed',{status:405, headers:{Allow:'GET, HEAD'}});
    if (path === '/offline-shift') return sendSiteAsset(req,FIELD_OFFLINE_HTML,'text/html; charset=utf-8');
    if (path === '/sw.js') return sendSiteAsset(req,SW,'application/javascript',{'Service-Worker-Allowed':'/'});
    if (path === '/manifest.json') return sendSiteAsset(req,MANIFEST,'application/manifest+json');
    if (path === '/QR-LICENSE.txt') return sendSiteAsset(req,LICENSE,'text/plain; charset=utf-8');
    if (Object.hasOwn(ICONS,path)) return sendSiteAsset(req,Uint8Array.from(atob(ICONS[path]),x=>x.charCodeAt(0)),'image/png');
    if (path === '/join') return sendSiteAsset(req,ACCOUNT_HTML,'text/html; charset=utf-8');

    if (path === '/' || path === '/account' || path.startsWith('/home/')) {
      const member = await currentAccount(req,env);
      const home = member?.status === 'active' ? '/home/'+member.role : '/';
      if (path !== home) return accountRedirect(home);
      return sendSiteAsset(req,ACCOUNT_HTML,'text/html; charset=utf-8');
    }
    if (samplePages.has(path)) {
      const member = await currentAccount(req,env);
      if (member?.status !== 'active' || member.role !== 'admin' || await authAdminNeedsContacts(req,env)) return accountRedirect('/');
      if (path === '/fieldbook.html') return sendSiteAsset(req,PORTABLE,'text/html; charset=utf-8',{'Content-Disposition':'attachment; filename="Mitzvah-Tank-Fieldbook.html"'});
      const page = path === '/practice' ? HTML : path === '/phones' ? PHONES : path === '/tour' ? TOUR : CHECKLIST;
      return sendSiteAsset(req,page,'text/html; charset=utf-8');
    }
    return new Response('Page not found',{status:404});
  } catch {
    return json({error:'workspace_unavailable'},503);
  }
}};
