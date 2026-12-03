const accountInviteKey = 'mitzvah-pending-member-invite';
const accountInviteUrls = new Map();
let inviteAdminRevision = 0;
let inviteAdminId = '';
let invitePositionOptions = [];
let inviteHistory = [];
let inviteRows = [];
let inviteBusy = false;
let joinRendering = 0;

function accountInviteForgetAdmin() {
  inviteAdminRevision++;
  inviteAdminId = '';
  accountInviteUrls.clear();
  inviteHistory = [];
  inviteRows = [];
  invitePositionOptions = [];
  inviteBusy = false;
}

async function accountInviteApi(path = '', options = {}) {
  const response = await accountSignInFetch('/api/invites' + path, {
    limit: accountSignInTimeoutMs,
    credentials: 'same-origin', cache: 'no-store',
    headers: options.body ? {'Content-Type':'application/json'} : {}, ...options
  });
  const result = await response.json().catch(err => { if (response.ok) throw err; return {}; }); // an answer cut short is a failed request
  if (!response.ok) {
    const err = new Error(result.error || 'request_failed');
    err.status = response.status;
    throw err;
  }
  return result;
}

// `what` is given after a write: what is said to be not known when no clear answer came.
function accountInviteError(err, what = '') {
  if (what && accountSignInUnknown(err.status, err.message)) return 'It is not known whether ' + what;
  const messages = {
    unauthenticated: 'Sign in to continue.',
    forbidden: 'Admin access is required.',
    invalid_invite: 'This invitation is invalid. Ask the Admin for a fresh invitation.',
    invite_expired: 'This invitation has expired. Ask the Admin for a new one.',
    invite_revoked: 'The Admin revoked this invitation. Ask the Admin for a new one.',
    invite_used: 'This invitation has already been accepted.',
    access_revoked: 'Your workspace access was revoked. Contact the Admin.',
    pending_invite_exists: 'An invitation is already pending for this phone number or email. Revoke it in Invitation history to issue another link.',
    already_active: 'This person already has an active position. Use Member access to review it.',
    wrong_account: 'This invitation was sent to a different phone number or email. Choose Use a different account to sign in with the invited one.',
    invalid_name: 'Enter a display name of up to 100 characters.',
    invalid_position: 'Choose a current position and try again.',
    position_not_found: 'This position is no longer available. Ask the Admin to check the position.',
    invalid_email: 'Enter a valid email address.',
    invalid_phone: 'Enter a valid phone number (04… or starting with +).',
    contact_required: 'Enter a phone number, an email address, or both.',
    both_contacts_required: 'Admin positions need both a phone number and an email address.',
    whatsapp_unavailable: 'WhatsApp codes are not set up, so a phone number alone cannot be used to sign in. Add an email address and try again.',
    check_required: 'The extra check was not completed. Nothing was created.',
    invite_store_unavailable: 'Invitations are unavailable right now. Try again later.',
    account_store_unavailable: 'Invitations are unavailable right now. Try again later.',
    stale_invite: 'This invitation changed. Refresh the invitation history.'
  };
  return messages[err.message] || 'The request could not be completed. Check your connection and try again.';
}

// #invite-status is a live region that is on the page before it is written to; it is announced, never focused.
function inviteStatus(text) {
  const el = document.getElementById('invite-status');
  if (el) el.textContent = text;
}

// A message that is already known when a join page is drawn is plain text that takes focus (a live region that arrives holding text is not reliably announced).
function inviteJoinNotice(lead, title, html, actions) {
  main.innerHTML=lead+card(title,'<p id="invite-notice" tabindex="-1">'+html+'</p><div class="actions">'+actions+'</div>');
  pageShown('Join Mitzvah Tank Melbourne',false);
  document.getElementById('invite-notice').focus({preventScroll:true});
}

// Whether the person is still signed in. Only a 401 means the session ended; a network failure, a server error or an unreadable answer says nothing.
async function accountInviteSessionState() {
  try { const result=await api('session',{limit:accountSignInTimeoutMs}); return result.account?{state:'in',account:result.account}:{state:'unknown'}; }
  catch(err) { return {state:err.status===401?'ended':'unknown'}; }
}

function isInviteAdminPage() {
  return account?.status === 'active' && account.role === 'admin' && location.pathname === '/home/admin' && location.hash === '#invite-people';
}

function accountNewInviteRow() {
  return {key: crypto.randomUUID(), email: '', phone: '', name: '', positionId: '', error: ''};
}

// Phone digits as the server stores them (61…), for comparing and for a WhatsApp link.
function inviteDigits(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return /^0\d/.test(String(value || '').trim()) ? '61' + digits.slice(1) : digits;
}
// Which contacts an invitation is for, never the word null: 'a@b.c and +61…'.
function inviteContacts(item, joiner = ' and ') {
  const parts = [];
  if (item.email) parts.push(item.email);
  if (item.phone) parts.push('+' + String(item.phone).replace(/^\+/, ''));
  return parts.join(joiner);
}

function inviteRowHtml(row, index) {
  const opts = invitePositionOptions.map(p => '<option value="'+e(p.id)+'"'+(row.positionId===p.id?' selected':'')+'>'+e(p.name)+'</option>').join('');
  return '<fieldset data-invite-row="'+e(row.key)+'" class="card" style="margin:1rem 0;padding:1rem"><legend>Recipient '+(index+1)+'</legend>'+
    '<div class="filters" style="align-items:end">' +
    '<label style="display:grid;gap:.3rem;flex:1 1 12rem">Email<input style="width:100%" autocomplete="off" type="email" name="email" maxlength="254" value="'+e(row.email)+'"></label>'+
    '<label style="display:grid;gap:.3rem;flex:1 1 10rem">Phone<input style="width:100%" autocomplete="off" type="tel" name="phone" maxlength="40" value="'+e(row.phone)+'"></label>'+
    '<label style="display:grid;gap:.3rem;flex:1 1 9rem">Name (optional)<input style="width:100%" autocomplete="off" name="name" maxlength="100" value="'+e(row.name)+'"></label>'+
    '<label style="display:grid;gap:.3rem;flex:1 1 10rem">Position<select name="positionId" required><option value="">Choose a position</option>'+opts+'</select></label>'+
    (inviteRows.length>1?'<button type="button" data-remove-invite-row aria-label="Remove recipient '+(index+1)+'">Remove</button>':'')+'</div>'+
    '<small>Enter an email, a phone number, or both. Admin positions need both.</small>'+
    (row.error?'<p class="message" role="alert">'+e(row.error)+'</p>':'')+'</fieldset>';
}

function inviteRenderRows() {
  const container = document.getElementById('invite-recipients');
  if (container) container.innerHTML = inviteRows.map(inviteRowHtml).join('');
}

function inviteDate(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-AU',{dateStyle:'medium',timeZone:'Australia/Melbourne'}).format(d);
}

function inviteRenderHistory() {
  const el=document.getElementById('invite-history');
  if (!el) return;
  if (!inviteHistory.length) {
    el.innerHTML='<p>No invitations yet.</p>';
    return;
  }
  el.innerHTML=inviteHistory.map(item=>{
    const positionName = item.positionName || invitePositionOptions.find(p=>p.id===item.positionId)?.name || 'Position unavailable';
    const status = {pending:'Pending',accepted:'Accepted',expired:'Expired',revoked:'Revoked'}[item.status] || 'Unavailable';
    const url = item.status==='pending' && accountInviteUrls.get(item.id);
    const who = ' for '+e(item.name || inviteContacts(item) || 'this invitation');
    const sharing = url ? '<div class="actions">'+
      (typeof navigator.share==='function'?'<button type="button" data-invite-share aria-label="Share'+who+'">Share</button>':'')+
      '<button type="button" data-invite-copy aria-label="Copy link'+who+'">Copy link</button>'+(item.email?'<button type="button" data-invite-email aria-label="Email draft'+who+'">Email draft</button>':'')+
      '<button type="button" data-invite-whatsapp aria-label="WhatsApp draft'+who+'">WhatsApp draft</button></div>':
      (item.status==='pending'?'<p class="muted">To issue a new link, revoke this invitation and create another.</p>':'');
    return '<div data-invite-id="'+e(item.id)+'" style="border-top:1px solid var(--line);padding:.9rem 0;overflow-wrap:anywhere">'+
      '<div class="row"><div><strong>'+e(item.name || inviteContacts(item) || 'Invitation')+'</strong>'+
      (item.name&&inviteContacts(item)?'<div data-invite-contacts>For '+e(inviteContacts(item))+'</div>':'')+
      '<small>'+e(positionName)+' · '+e(status)+(item.status==='pending'&&item.expiresAt?' · Expires '+e(inviteDate(item.expiresAt)):'')+'</small></div>'+
      (item.status==='pending'?'<button type="button" class="danger" data-invite-revoke aria-label="Revoke invitation'+who+'">Revoke</button>':'')+'</div>'+sharing+
      '<div data-invite-link></div></div>';
  }).join('');
}

function inviteRenderAdminPage() {
  main.className='admin';
  main.innerHTML=adminSectionNav()+'<div class="lead"><h1>Invite people</h1></div>'+
    '<section class="card"><h2>New invitations</h2><p>Each person receives their own link for the phone number or email and the position you choose.</p>'+
    '<form id="invite-create"><div id="invite-recipients"></div><div class="actions">'+
    '<button type="button" data-add-invite-row>Add recipient</button><button type="submit" class="primary">Create invitation links</button></div></form></section>'+
    '<p id="invite-status" role="status" aria-live="polite"></p>'+
    '<section class="card"><div class="row"><h2>Invitation history</h2><button type="button" data-reload-invites>Refresh</button></div>'+
    '<div id="invite-history"></div></section>';
  inviteRenderRows();
  inviteRenderHistory();
}

async function accountInviteAdmin(refresh = false) {
  if (!isInviteAdminPage()) return;
  const inPlace = refresh && !!document.getElementById('invite-status');
  if (inviteAdminId && inviteAdminId!==account.id) accountInviteForgetAdmin();
  inviteAdminId=account.id;
  const revision=++inviteAdminRevision;
  main.className='admin';
  if (!inPlace) main.innerHTML='<h1>Invite people</h1><p role="status">Loading invitations…</p>';
  try {
    const [positionResult,inviteResult]=await Promise.all([api('positions',{limit:accountSignInTimeoutMs}),accountInviteApi()]);
    if (revision!==inviteAdminRevision || !isInviteAdminPage()) return;
    if (!Array.isArray(positionResult.positions) || !Array.isArray(inviteResult.invites)) throw new Error('unreadable');
    // A refresh leaves the recipient fields alone unless the positions they offer have changed.
    const redraw=!inviteRows.length || JSON.stringify(positionResult.positions)!==JSON.stringify(invitePositionOptions);
    invitePositionOptions=positionResult.positions;
    inviteHistory=inviteResult.invites;
    if (!inviteRows.length) inviteRows=[accountNewInviteRow()];
    if (inPlace) {
      if (redraw) {
        const at=document.activeElement,key=at?.closest('[data-invite-row]')?.dataset.inviteRow,name=at?.name;
        inviteRenderRows();
        if (key && name) document.querySelector('[data-invite-row="'+key+'"] [name="'+name+'"]')?.focus();
      }
      inviteRenderHistory();
    }
    else { inviteRenderAdminPage(); pageShown('Invite people'); }
  } catch(err) {
    if (revision!==inviteAdminRevision || !isInviteAdminPage()) return;
    main.innerHTML='<h1>Invite people</h1>'+card('Invitations unavailable','<p>'+e(accountInviteError(err))+'</p><button data-reload-invites>Try again</button> <a href="/home/admin">Back to Admin home</a>');
    pageShown('Invitations unavailable');
  }
}

function inviteUpdateRow(fieldEl) {
  const wrapper=fieldEl.closest('[data-invite-row]');
  const row=inviteRows.find(r=>r.key===wrapper?.dataset.inviteRow);
  if (row && ['name','email','phone','positionId'].includes(fieldEl.name)) row[fieldEl.name]=fieldEl.value;
}

async function inviteCreateLinks(form) {
  if (inviteBusy || !isInviteAdminPage() || !form.reportValidity()) return;
  const back=focusKeeper();
  const seen=new Set();
  for (const r of inviteRows) {
    r.email=r.email.trim().toLowerCase();r.phone=r.phone.trim();r.name=r.name.trim();r.error='';
    const position=invitePositionOptions.find(p=>p.id===r.positionId);
    const keys=[r.email&&'e:'+r.email,r.phone&&'p:'+inviteDigits(r.phone)].filter(Boolean);
    if (!keys.length) r.error=accountInviteError({message:'contact_required'});
    else if (position?.baseRole==='admin'&&keys.length<2) r.error=accountInviteError({message:'both_contacts_required'});
    else if (keys.some(k=>seen.has(k))) r.error='This phone number or email appears more than once.';
    for (const k of keys) seen.add(k);
  }
  if (inviteRows.some(r=>r.error)) {inviteRenderRows();return;}
  const mine=inviteBusy={}; // forgetting the Admin, or a newer batch, replaces it
  const sender=account.id;
  const batch=inviteRows.slice();
  for (const el of form.elements) el.disabled=true;
  let created=0,warned=[];
  try {
    for (const row of batch) {
      if (!isInviteAdminPage() || inviteBusy!==mine || sender!==account.id || !inviteRows.includes(row)) break;
      try {
        const position=invitePositionOptions.find(p=>p.id===row.positionId);
        if (!position) throw Object.assign(new Error('invalid_position'),{status:400}); // found here: nothing was sent
        const payload={name:row.name,role:position.baseRole,positionId:position.id};
        if (row.email) payload.email=row.email;
        if (row.phone) payload.phone=row.phone;
        const result=await accountInviteApi('',{method:'POST',body:JSON.stringify(payload)});
        if (!result.invite || typeof result.token!=='string') throw new Error('unreadable');
        // The link is kept while the session just cannot be read, never for anyone else.
        if (inviteBusy!==mine || (account && (account.role!=='admin' || account.status!=='active' || sender!==account.id))) break;
        const invite={...result.invite,name:result.invite.name || row.name};
        const url=new URL('/join',location.origin);
        url.hash='invite='+encodeURIComponent(result.token);
        accountInviteUrls.set(invite.id,url.href);
        inviteHistory.unshift(invite);
        inviteRows=inviteRows.filter(r=>r.key!==row.key);
        if (result.warning==='whatsapp_unreachable') warned.push(invite.name || inviteContacts(invite) || 'one recipient');
        created++;
      } catch(err) {
        row.error=accountInviteError(err,'this invitation was created. Refresh the invitation history: if it is there, revoke it and create another.');
        if (!err.status||err.status===401||err.status===403) break; // a cancelled extra check also ends the batch; nothing else changes
      }
    }
  } finally {
    const current=inviteBusy===mine;
    if (current) inviteBusy=false;
    if (current && isInviteAdminPage() && account.id===sender && document.getElementById('invite-create')) {
      form=document.getElementById('invite-create'); // the page may have been drawn again meanwhile
      if (!inviteRows.length) inviteRows=[accountNewInviteRow()];
      inviteRenderRows(); inviteRenderHistory();
      for (const el of form.elements) el.disabled=false;
      inviteStatus(created ? created+' invitation '+(created===1?'link is':'links are')+' ready below. Share each link with the matching person before leaving this tab.'+(warned.length?' Warning: WhatsApp codes cannot be sent right now, so '+warned.join(', ')+' cannot use a phone-only link until they work again.':'') : 'Review the recipients below.');
      back(form.querySelector('[type="submit"]'));
    }
  }
}

async function inviteHistoryAction(button) {
  if (!isInviteAdminPage()) return;
  const row=button.closest('[data-invite-id]');
  const item=inviteHistory.find(x=>x.id===row?.dataset.inviteId);
  if (!item || item.status!=='pending') return;
  if (button.hasAttribute('data-invite-revoke')) {
    if (inviteBusy) {inviteStatus('Wait until the invitation links are created.');return;}
    if (!window.confirm('Revoke the invitation for '+(inviteContacts(item)||'this person')+'?')) return;
    const back=focusKeeper();
    button.disabled=true;
    try {
      await accountInviteApi('/'+encodeURIComponent(item.id)+'/revoke',{method:'POST',body:'{}'});
      accountInviteUrls.delete(item.id);
      await accountInviteAdmin(true);
      inviteStatus('Invitation revoked.');
      back(document.querySelector('[data-reload-invites]'));
    } catch(err) {inviteStatus(accountInviteError(err,'the invitation was revoked. Refresh the invitation history to check.'));button.disabled=false;back(button);}
    return;
  }
  const url=accountInviteUrls.get(item.id);
  if (!url) return;
  const positionName=invitePositionOptions.find(p=>p.id===item.positionId)?.name || 'crew member';
  const message='Join Mitzvah Tank Melbourne as '+positionName+'. Open your personal setup link in Safari on iPhone or Chrome on Android, then sign in with '+inviteContacts(item,' or ')+' and tap Finish setup.'+
    (item.phone?' If your code arrives by WhatsApp, it comes from one Mitzvah Tank number; when the first code arrives, save that number and send it a message once, for example "Hi".':'');
  if (button.hasAttribute('data-invite-share')) {
    try { await navigator.share({title:'Mitzvah Tank invitation',text:message,url}); }
    catch(err) { if(err.name!=='AbortError')inviteStatus('Sharing is unavailable. Use Copy link instead.'); }
  } else if (button.hasAttribute('data-invite-copy')) {
    try {await navigator.clipboard.writeText(url);inviteStatus('Copied the invitation link for '+(inviteContacts(item)||'this invitation')+'.');}
    catch {
      const link=row.querySelector('[data-invite-link]');
      link.innerHTML='<label>Copy invitation link<input style="width:100%" readonly value="'+e(url)+'"></label>';
      const input=link.querySelector('input'); input.focus();input.select();
    }
  } else if (button.hasAttribute('data-invite-email')) {
    if (!item.email) return;
    window.location.href='mailto:'+encodeURIComponent(item.email)+'?subject='+encodeURIComponent('Mitzvah Tank invitation')+'&body='+encodeURIComponent(message+'\n\n'+url);
  } else if (button.hasAttribute('data-invite-whatsapp')) {
    const to=item.phone?inviteDigits(item.phone):'';
    window.open('https://wa.me/'+to+'?text='+encodeURIComponent(message+'\n'+url),'_blank','noopener,noreferrer');
  }
}

function getAccountJoinToken() {
  const fromLink=new URLSearchParams(location.hash.slice(1));
  let token='';
  if (fromLink.has('invite')) {
    token=fromLink.get('invite')||'';
    try {sessionStorage.removeItem(accountInviteKey);} catch {}
  } else {
    try {token=sessionStorage.getItem(accountInviteKey)||'';} catch {}
  }
  if (!/^[a-zA-Z0-9_-]{32,180}$/.test(token)) return '';
  try {
    sessionStorage.setItem(accountInviteKey,token);
    // Keep the fragment until sign-in: a phone's “Open in browser” action must
    // carry the original invitation into Safari or Chrome. Only /join returns
    // through sign-in; this tab restores its token from session storage.
  } catch {}
  return token;
}

async function accountInviteJoin(user, message = '') {
  if (!/^\/join\/?$/.test(location.pathname)) return;
  if (accountSignInLinkPage()) return;
  const revision=++joinRendering;
  main.className='';
  signout(!!user);
  const h='<div class="lead"><h1>Join Mitzvah Tank Melbourne</h1></div>';
  const token=getAccountJoinToken();
  if (!token) {
    main.innerHTML=h+card('Open your personal setup link','<p>Reopen the original invitation from your Admin in the browser where you signed in. It carries the position they assigned to you.</p><a href="/">Go to workspace</a>');
    pageShown('Join Mitzvah Tank Melbourne');
    return;
  }
  if (!user) {
    // The token goes only in the body of the start request; it stays in session storage through sign-in.
    accountSignInRender({inviteToken:token,message,onVerified:accountInviteName,introHtml:'<section class="card"><h2>Set up your position</h2><p>Your Admin has chosen your position. Enter the phone number or email from your invitation and we will send a code to it.</p>'+
      '<p><strong>On your phone</strong> Open the original setup link in Safari on iPhone or Chrome on Android before signing in. If the link opened inside a messaging app, use its menu to open it in your browser.</p></section>'});
    return;
  }
  const switchAccount='<button type="button" class="quiet" data-signin-switch>Use a different account</button>';
  main.innerHTML=h+'<p role="status">Opening your assigned position…</p>';
  try {
    const result=await accountInviteApi('/preview',{method:'POST',body:JSON.stringify({token})});
    if (revision!==joinRendering) return;
    if (result.account?.status==='active') { finishAccountJoin(); return; }
    const invite=result.invite;
    const identityName=String(user.name||'').trim();
    const name=identityName && identityName!==user.email && identityName!=='Participant' ? identityName : invite.name || identityName;
    main.innerHTML=h+card('Finish setup','<p>Position <strong>'+e(invite.positionName)+'</strong></p>'+
      '<p>Signed in as <strong>'+e(user.email||user.name)+'</strong>.</p>'+
      '<form id="invite-redeem"><label style="display:grid;max-width:30rem;gap:.4rem">Your display name<input name="name" required maxlength="100" autocomplete="name" value="'+e(name.slice(0,100))+'"></label>'+
      '<div class="actions"><button type="submit" class="primary">Finish setup</button>'+switchAccount+'</div></form><p id="invite-status" role="status"></p>');
    pageShown('Join Mitzvah Tank Melbourne');
  } catch(err) {
    if (revision!==joinRendering) return;
    if (err.status===401) {
      // The server answers 401 both for an ended session and for an invitation that needs its own code. Ask which.
      const session=await accountInviteSessionState();
      if (revision!==joinRendering) return;
      if (session.state==='ended') {accountInviteJoin(null,'Your sign-in ended before the position could be shown. Sign in again with the code we send.');return;}
      if (session.state==='unknown') {inviteJoinNotice(h,'Invitation status','We could not check your sign-in just now. Check your connection and try again.','<button data-invite-retry>Try again</button>');return;}
      const who=String(session.account.name||session.account.email||'').trim();
      inviteJoinNotice(h,'This invitation needs its own code','You are signed in'+(who?' as <strong>'+e(who)+'</strong>':'')+'. This invitation is for another person, or needs its own code. Use a different account to sign in with the phone number or email it was sent to; the invitation stays in this tab.',switchAccount);
      return;
    }
    const message=err.message==='already_active'?'Your account already has an active position. Open your workspace or contact the Admin to change it.':accountInviteError(err);
    let action=switchAccount;
    if (err.message==='already_active'||err.message==='invite_used') action='<a class="button primary" href="/">Go to workspace</a>';
    else if (!err.status || err.status>=500) action='<button data-invite-retry>Try again</button>';
    inviteJoinNotice(h,'Invitation status',e(message),action);
  }
}

// The invitation's contact has just been verified by code; no session exists until the name is saved.
// The invitation preview works from that verified code, so the person sees their position and name first.
async function accountInviteName() {
  const revision=++joinRendering;
  main.className='';
  const token=getAccountJoinToken();
  let invite=null,problem='';
  if (token) {
    try { invite=(await accountInviteApi('/preview',{method:'POST',body:JSON.stringify({token})})).invite; }
    catch(err) { if (err.status && err.status!==401 && err.status<500) problem=accountInviteError(err); }
  }
  if (revision!==joinRendering) return;
  const switchAccount='<button type="button" class="quiet" data-signin-switch>Use a different account</button>';
  main.innerHTML='<div class="lead"><h1>Join Mitzvah Tank Melbourne</h1></div>'+card('Finish setup','<p>Your number or email is confirmed.</p>'+
    (invite?'<p>Position <strong>'+e(invite.positionName)+'</strong></p>':'')+
    (problem?'<p id="invite-notice"></p>':'')+
    '<form id="invite-redeem"><label style="display:grid;max-width:30rem;gap:.4rem">Your display name<input name="name" required maxlength="100" autocomplete="name"'+(problem?' aria-describedby="invite-notice"':'')+' value="'+e(String(invite?.name||'').slice(0,100))+'"></label>'+
    '<div class="actions"><button type="submit" class="primary">Finish setup</button>'+switchAccount+'</div></form><p id="invite-status" role="status"></p>');
  if (problem) document.getElementById('invite-notice').textContent=problem; // plain text read with the name field, not a live region
  pageShown('Join Mitzvah Tank Melbourne', false);
  document.querySelector('#invite-redeem [name=name]').focus();
}

function finishAccountJoin() {
  try { sessionStorage.removeItem(accountInviteKey); } catch {}
  try { history.replaceState(null,'','/join'); } catch {}
  location.replace('/');
}

async function inviteRedeem(form) {
  if (!/^\/join\/?$/.test(location.pathname) || !form.reportValidity()) return;
  const button=form.querySelector('button');
  if (button.disabled) return;
  const token=getAccountJoinToken();
  if (!token) {accountInviteJoin(account);return;}
  const name=form.elements.name.value.trim();
  if (!name) {form.elements.name.focus();inviteStatus('Enter your display name.');return;}
  button.disabled=true;
  const back=focusKeeper();
  try {
    await accountInviteApi('/redeem',{method:'POST',body:JSON.stringify({token,name})});
    finishAccountJoin();
  } catch(err) {
    if (err.status===401) {
      // The server answers 401 for an ended session and for a signed-in account the invitation is not for. Ask which.
      const session=await accountInviteSessionState();
      if (!form.isConnected) return;
      if (session.state==='ended') {accountInviteJoin(null,'Your sign-in ended before setup was finished. Sign in again to finish.');return;}
      inviteStatus(session.state==='in'?'This invitation could not be finished with the account you are signed in to. Use a different account to sign in with the phone number or email it was sent to.':'We could not finish setup just now. Check your connection and try again.');
    } else inviteStatus(accountInviteError(err,'setup was finished. Check your connection, then reload the page to check.'));
    button.disabled=false;
    back(button);
  }
}

main.addEventListener('input',event=>inviteUpdateRow(event.target));
main.addEventListener('change',event=>inviteUpdateRow(event.target));
main.addEventListener('submit',event=>{
  if (event.target.id==='invite-create'){event.preventDefault();inviteCreateLinks(event.target);}
  if (event.target.id==='invite-redeem'){event.preventDefault();inviteRedeem(event.target);}
});
main.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-invite-retry')) {accountInviteJoin(account);return;}
  if (!isInviteAdminPage()) return;
  if (button.hasAttribute('data-add-invite-row')) {
    if (inviteBusy) return;
    inviteRows.push(accountNewInviteRow());inviteRenderRows();
    document.querySelector('#invite-recipients fieldset:last-child input').focus();
  } else if (button.hasAttribute('data-remove-invite-row')) {
    if (inviteBusy) return;
    const key=button.closest('[data-invite-row]').dataset.inviteRow,at=inviteRows.findIndex(r=>r.key===key);
    inviteRows=inviteRows.filter(r=>r.key!==key);inviteRenderRows();
    const left=document.querySelectorAll('#invite-recipients [data-invite-row]');
    left[Math.min(at,left.length-1)]?.querySelector('input')?.focus();
  } else if (button.hasAttribute('data-reload-invites')) {
    if (!inviteBusy) accountInviteAdmin();
  } else if (button.closest('[data-invite-id]')) {
    inviteHistoryAction(button);
  }
});

window.addEventListener('hashchange',()=>{
  if (/^\/join\/?$/.test(location.pathname)) accountInviteJoin(account);
});
