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
    credentials: 'same-origin', cache: 'no-store',
    headers: options.body ? {'Content-Type':'application/json'} : {}, ...options
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(result.error || 'request_failed');
    err.status = response.status;
    throw err;
  }
  return result;
}

function accountInviteError(err) {
  const messages = {
    unauthenticated: 'Sign in to continue.',
    forbidden: 'Admin access is required.',
    invalid_invite: 'This invitation is invalid. Ask the Admin for a fresh invitation.',
    invite_expired: 'This invitation has expired. Ask the Admin for a new one.',
    invite_revoked: 'The Admin revoked this invitation. Ask the Admin for a new one.',
    invite_used: 'This invitation has already been accepted.',
    access_revoked: 'Your workspace access was revoked. Contact the Admin.',
    pending_invite_exists: 'An invitation is already pending for this email address. Revoke it in Invitation history to issue another link.',
    already_active: 'This person already has an active position. Use Member access to review it.',
    wrong_account: 'This invitation belongs to another email address. Choose Use a different account to sign in with the invited address.',
    invalid_name: 'Enter a display name of up to 100 characters.',
    invalid_position: 'Choose a current position and try again.',
    position_not_found: 'This position is no longer available. Ask the Admin to check the position.',
    invalid_email: 'Enter a valid email address.',
    stale_invite: 'This invitation changed. Refresh the invitation history.'
  };
  return messages[err.message] || 'The request could not be completed. Check your connection and try again.';
}

function inviteStatus(text) {
  const el = document.getElementById('invite-status');
  if (el) el.textContent = text;
}

function isInviteAdminPage() {
  return account?.status === 'active' && account.role === 'admin' && location.pathname === '/home/admin' && location.hash === '#invite-people';
}

function accountNewInviteRow() {
  return {key: crypto.randomUUID(), email: '', name: '', positionId: '', error: ''};
}

function inviteRowHtml(row, index) {
  const opts = invitePositionOptions.map(p => '<option value="'+e(p.id)+'"'+(row.positionId===p.id?' selected':'')+'>'+e(p.name)+'</option>').join('');
  return '<fieldset data-invite-row="'+e(row.key)+'" class="card" style="margin:1rem 0;padding:1rem"><legend>Recipient '+(index+1)+'</legend>'+
    '<div class="filters" style="align-items:end">' +
    '<label style="display:grid;gap:.3rem;flex:1 1 12rem">Email<input style="width:100%" autocomplete="off" type="email" name="email" required maxlength="254" value="'+e(row.email)+'"></label>'+
    '<label style="display:grid;gap:.3rem;flex:1 1 9rem">Name (optional)<input style="width:100%" autocomplete="off" name="name" maxlength="100" value="'+e(row.name)+'"></label>'+
    '<label style="display:grid;gap:.3rem;flex:1 1 10rem">Position<select name="positionId" required><option value="">Choose a position</option>'+opts+'</select></label>'+
    (inviteRows.length>1?'<button type="button" data-remove-invite-row>Remove</button>':'')+'</div>'+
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
    const sharing = url ? '<div class="actions">'+
      (typeof navigator.share==='function'?'<button type="button" data-invite-share>Share</button>':'')+
      '<button type="button" data-invite-copy>Copy link</button><button type="button" data-invite-email>Email draft</button>'+
      '<button type="button" data-invite-whatsapp>WhatsApp draft</button></div>':
      (item.status==='pending'?'<p class="muted">To issue a new link, revoke this invitation and create another.</p>':'');
    return '<div data-invite-id="'+e(item.id)+'" style="border-top:1px solid var(--line);padding:.9rem 0;overflow-wrap:anywhere">'+
      '<div class="row"><div><strong>'+e(item.name || item.email)+'</strong>'+
      (item.name?'<div>'+e(item.email)+'</div>':'')+
      '<small>'+e(positionName)+' · '+e(status)+(item.status==='pending'&&item.expiresAt?' · Expires '+e(inviteDate(item.expiresAt)):'')+'</small></div>'+
      (item.status==='pending'?'<button type="button" class="danger" data-invite-revoke>Revoke</button>':'')+'</div>'+sharing+
      '<div data-invite-link></div></div>';
  }).join('');
}

function inviteRenderAdminPage() {
  main.className='admin';
  main.innerHTML=adminSectionNav()+'<div class="lead"><h1>Invite people</h1></div>'+
    '<section class="card"><h2>New invitations</h2><p>Each person receives their own link for the email and position you choose.</p>'+
    '<form id="invite-create"><div id="invite-recipients"></div><div class="actions">'+
    '<button type="button" data-add-invite-row>Add recipient</button><button type="submit" class="primary">Create invitation links</button></div></form></section>'+
    '<p id="invite-status" role="status" aria-live="polite"></p>'+
    '<section class="card"><div class="row"><h2>Invitation history</h2><button type="button" data-reload-invites>Refresh</button></div>'+
    '<div id="invite-history"></div></section>';
  inviteRenderRows();
  inviteRenderHistory();
}

async function accountInviteAdmin() {
  if (!isInviteAdminPage()) return;
  if (inviteAdminId && inviteAdminId!==account.id) accountInviteForgetAdmin();
  inviteAdminId=account.id;
  const revision=++inviteAdminRevision;
  main.className='admin';
  main.innerHTML='<h1>Invite people</h1><p role="status">Loading invitations…</p>';
  try {
    const [positionResult,inviteResult]=await Promise.all([api('positions'),accountInviteApi()]);
    if (revision!==inviteAdminRevision || !isInviteAdminPage()) return;
    invitePositionOptions=positionResult.positions;
    inviteHistory=inviteResult.invites;
    if (!inviteRows.length) inviteRows=[accountNewInviteRow()];
    inviteRenderAdminPage();
  } catch(err) {
    if (revision!==inviteAdminRevision || !isInviteAdminPage()) return;
    main.innerHTML='<h1>Invite people</h1>'+card('Invitations unavailable','<p>'+e(accountInviteError(err))+'</p><button data-reload-invites>Try again</button> <a href="/home/admin">Back to Admin home</a>');
  }
}

function inviteUpdateRow(fieldEl) {
  const wrapper=fieldEl.closest('[data-invite-row]');
  const row=inviteRows.find(r=>r.key===wrapper?.dataset.inviteRow);
  if (row && ['name','email','positionId'].includes(fieldEl.name)) row[fieldEl.name]=fieldEl.value;
}

async function inviteCreateLinks(form) {
  if (inviteBusy || !isInviteAdminPage() || !form.reportValidity()) return;
  const emails=new Set();
  for (const r of inviteRows) {
    r.email=r.email.trim().toLowerCase();r.name=r.name.trim();r.error='';
    if (emails.has(r.email)) r.error='This address appears more than once.';
    emails.add(r.email);
  }
  if (inviteRows.some(r=>r.error)) {inviteRenderRows();return;}
  inviteBusy=true;
  const revision=inviteAdminRevision;
  const sender=account.id;
  const batch=inviteRows.slice();
  for (const el of form.elements) el.disabled=true;
  let created=0;
  try {
    for (const row of batch) {
      if (!isInviteAdminPage() || sender!==account.id || revision!==inviteAdminRevision) break;
      try {
        const position=invitePositionOptions.find(p=>p.id===row.positionId);
        if (!position) throw new Error('invalid_position');
        const payload={email:row.email,name:row.name,role:position.baseRole,positionId:position.id};
        const result=await accountInviteApi('',{method:'POST',body:JSON.stringify(payload)});
        if (account?.role!=='admin' || account?.status!=='active' || sender!==account.id) break;
        const invite={...result.invite,name:result.invite.name || row.name};
        const url=new URL('/join',location.origin);
        url.hash='invite='+encodeURIComponent(result.token);
        accountInviteUrls.set(invite.id,url.href);
        inviteHistory.unshift(invite);
        inviteRows=inviteRows.filter(r=>r.key!==row.key);
        created++;
      } catch(err) {
        row.error=accountInviteError(err);
        if (err.status===401||err.status===403) break;
      }
    }
  } finally {
    inviteBusy=false;
    if (revision===inviteAdminRevision && isInviteAdminPage() && account.id===sender) {
      if (!inviteRows.length) inviteRows=[accountNewInviteRow()];
      inviteRenderAdminPage();
      inviteStatus(created ? created+' invitation '+(created===1?'link is':'links are')+' ready below. Share each link with the matching person before leaving this tab.' : 'Review the recipients below.');
    }
  }
}

async function inviteHistoryAction(button) {
  if (!isInviteAdminPage()) return;
  const row=button.closest('[data-invite-id]');
  const item=inviteHistory.find(x=>x.id===row?.dataset.inviteId);
  if (!item || item.status!=='pending') return;
  if (button.hasAttribute('data-invite-revoke')) {
    if (!window.confirm('Revoke the invitation for '+item.email+'?')) return;
    button.disabled=true;
    try {
      await accountInviteApi('/'+encodeURIComponent(item.id)+'/revoke',{method:'POST',body:'{}'});
      accountInviteUrls.delete(item.id);
      await accountInviteAdmin();
      inviteStatus('Invitation revoked.');
    } catch(err) {inviteStatus(accountInviteError(err));button.disabled=false;}
    return;
  }
  const url=accountInviteUrls.get(item.id);
  if (!url) return;
  const positionName=invitePositionOptions.find(p=>p.id===item.positionId)?.name || 'crew member';
  const message='Join Mitzvah Tank Melbourne as '+positionName+'. Open your personal setup link in Safari on iPhone or Chrome on Android, then sign in with '+item.email+' and tap Finish setup.';
  if (button.hasAttribute('data-invite-share')) {
    try { await navigator.share({title:'Mitzvah Tank invitation',text:message,url}); }
    catch(err) { if(err.name!=='AbortError')inviteStatus('Sharing is unavailable. Use Copy link instead.'); }
  } else if (button.hasAttribute('data-invite-copy')) {
    try {await navigator.clipboard.writeText(url);inviteStatus('Copied the invitation link for '+item.email+'.');}
    catch {
      const link=row.querySelector('[data-invite-link]');
      link.innerHTML='<label>Copy invitation link<input style="width:100%" readonly value="'+e(url)+'"></label>';
      const input=link.querySelector('input'); input.focus();input.select();
    }
  } else if (button.hasAttribute('data-invite-email')) {
    window.location.href='mailto:'+encodeURIComponent(item.email)+'?subject='+encodeURIComponent('Mitzvah Tank invitation')+'&body='+encodeURIComponent(message+'\n\n'+url);
  } else if (button.hasAttribute('data-invite-whatsapp')) {
    window.open('https://wa.me/?text='+encodeURIComponent(message+'\n'+url),'_blank','noopener,noreferrer');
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

async function accountInviteJoin(user) {
  if (!/^\/join\/?$/.test(location.pathname)) return;
  if (accountSignInLinkPage()) return;
  const revision=++joinRendering;
  main.className='';
  signout(!!user);
  const h='<div class="lead"><h1>Join Mitzvah Tank Melbourne</h1></div>';
  const token=getAccountJoinToken();
  if (!token) {
    main.innerHTML=h+card('Open your personal setup link','<p>Reopen the original invitation from your Admin in the browser where you signed in. It carries the position they assigned to you.</p><a href="/">Go to workspace</a>');
    return;
  }
  if (!user) {
    // The token goes only in the body of the start request; it stays in session storage through sign-in.
    accountSignInRender({inviteToken:token,onVerified:accountInviteName,introHtml:'<section class="card"><h2>Set up your position</h2><p>Your Admin has chosen your position. Enter the phone number or email from your invitation and we will send a code to it.</p>'+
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
  } catch(err) {
    if (revision!==joinRendering) return;
    if (err.status===401) {accountInviteJoin(null);return;}
    const message=err.message==='already_active'?'Your account already has an active position. Open your workspace or contact the Admin to change it.':accountInviteError(err);
    let action=switchAccount;
    if (err.message==='already_active'||err.message==='invite_used') action='<a class="button primary" href="/">Go to workspace</a>';
    else if (!err.status || err.status>=500) action='<button data-invite-retry>Try again</button>';
    main.innerHTML=h+card('Invitation status','<p id="invite-status" role="status">'+e(message)+'</p><div class="actions">'+action+'</div>');
  }
}

// The invitation's contact has just been verified by code; no session exists until the name is saved.
function accountInviteName() {
  main.className='';
  main.innerHTML='<div class="lead"><h1>Join Mitzvah Tank Melbourne</h1></div>'+card('Finish setup','<p>Your number or email is confirmed.</p>'+
    '<form id="invite-redeem"><label style="display:grid;max-width:30rem;gap:.4rem">Your display name<input name="name" required maxlength="100" autocomplete="name"></label>'+
    '<div class="actions"><button type="submit" class="primary">Finish setup</button></div></form><p id="invite-status" role="status"></p>');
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
  try {
    await accountInviteApi('/redeem',{method:'POST',body:JSON.stringify({token,name})});
    finishAccountJoin();
  } catch(err) {
    if (err.status===401) {accountInviteJoin(null);return;}
    inviteStatus(accountInviteError(err));
    button.disabled=false;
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
    inviteRows=inviteRows.filter(r=>r.key!==button.closest('[data-invite-row]').dataset.inviteRow);inviteRenderRows();
  } else if (button.hasAttribute('data-reload-invites')) {
    if (!inviteBusy) accountInviteAdmin();
  } else if (button.closest('[data-invite-id]')) {
    inviteHistoryAction(button);
  }
});

window.addEventListener('hashchange',()=>{
  if (/^\/join\/?$/.test(location.pathname)) accountInviteJoin(account);
});
