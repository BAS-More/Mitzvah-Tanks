// Sign-in screen, the extra-check prompt, sign-out and the contacts in My account.
// Every top-level name starts with accountSignIn. The markup below is fixed; anything that comes from a
// person or from the server is put on the page with textContent only. A code lives in a form field and
// in one request body: never in a URL, in storage or in a log.
//
// ASSUMPTIONS the Task 5 and Task 7 routes must match. Each sits in exactly one function here:
//  A1 accountSignInReadContacts: GET /api/account/contacts answers {contacts:[{kind,value,verified}], checkedAt, checkRecent}
//     with the signed-in member's own rows only (phone value is the stored 614... digits). Fixed by Task 5.
//  A2 accountSignInWhatsAppDown: POST /api/auth/start for a phone answers 503 {error:'whatsapp_unavailable'}
//     when the relay has no fresh paired check-in, for every number alike (like email_unavailable today).
//  A3 accountSignInCheckRequest: POST /api/auth/check/start {} answers 202 {sent:true};
//     POST /api/auth/check/verify {code} answers 200 on success and 401 on a wrong or expired code.
//  A4 accountSignInContactRequest / accountSignInContactConfirm: POST /api/account/contacts {kind,value} answers the
//     same 202 for any well-formed value (and may answer 403 check_required); POST /api/account/contacts/verify
//     {kind,value,code} confirms it (200; 401 wrong code; 409 only if verify itself reports a held contact).
//     Replacing an existing kind ends all the member's sessions; adding a missing kind does not.
const accountSignInSeconds = 60;
let accountSignInInvite = '';     // invitation token for this screen, in memory only
let accountSignInContact = '';    // what was typed, in memory only
let accountSignInVerified = null; // called when an invitation's contact is verified (no session yet)
let accountSignInStopTimer = () => {};
let accountSignInCheckOpen = null;

// ---- the only guesses about other tasks' routes ----
async function accountSignInReadContacts() {
  const response = await fetch('/api/account/contacts', {credentials: 'same-origin', cache: 'no-store'});
  if (!response.ok) throw new Error('contacts_unavailable');
  const result = await response.json();
  return (Array.isArray(result?.contacts) ? result.contacts : []).filter(c => c && (c.kind === 'phone' || c.kind === 'email') && typeof c.value === 'string')
    .map(c => ({kind: c.kind, value: c.value, verified: c.verified === true}));
}
function accountSignInWhatsAppDown(reply) { return reply.status === 503 && reply.body.error === 'whatsapp_unavailable'; }
function accountSignInCheckRequest(step, code) { return accountSignInPost('check/' + step, step === 'verify' ? {code} : {}); }
function accountSignInContactRequest(kind, value) {
  return accountSignInFetch('/api/account/contacts', {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind, value})});
}
function accountSignInContactConfirm(kind, value, code) {
  return fetch('/api/account/contacts/verify', {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind, value, code})});
}

// ---- requests ----
async function accountSignInPost(path, body) {
  const response = await fetch('/api/auth/' + path, {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  let result = {};
  try { result = await response.json(); } catch {}
  return {status: response.status, ok: response.ok, body: result && typeof result === 'object' ? result : {}};
}

// A drop-in for fetch. A 403 check_required opens the code prompt in place and, once confirmed, repeats
// the request one time. If the person cancels, or the repeat is refused, the caller sees that answer.
async function accountSignInFetch(path, options = {}) {
  let response = await fetch(path, options);
  if (response.status !== 403) return response;
  let result = {};
  try { result = await response.clone().json(); } catch {}
  if (result.error !== 'check_required' || !await accountSignInCheckPrompt()) return response;
  return fetch(path, options);
}

function accountSignInEl(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Counts down in a note and enables the button at zero. Returns a stop function.
function accountSignInCountdown(note, button, seconds = accountSignInSeconds) {
  const end = Date.now() + seconds * 1000;
  let timer = 0;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (!note.isConnected || left <= 0) {
      clearInterval(timer);
      if (note.isConnected) { note.textContent = ''; button.disabled = false; }
      return;
    }
    note.textContent = 'Resend in ' + left + ' s';
  };
  button.disabled = true;
  tick();
  timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
}

function accountSignInSay(text) { const node = document.getElementById('signin-status'); if (node) node.textContent = text; }

// ---- the sign-in screen ----
function accountSignInRender(options = {}) {
  accountSignInStopTimer();
  accountSignInInvite = options.inviteToken || '';
  accountSignInVerified = options.onVerified || null;
  accountSignInContact = '';
  main.className = '';
  main.innerHTML = '<div class="lead"><h1>Sign in to your workspace</h1></div>' + (options.introHtml || '') +
    '<section class="card signin"><h2>Sign in to Mitzvah Tank Melbourne</h2><div id="signin-body"></div></section>';
  accountSignInEntry(options.message || '');
}

function accountSignInEntry(message = '') {
  accountSignInStopTimer();
  document.getElementById('signin-body').innerHTML =
    '<form id="signin-start"><label>Phone number or email<input name="contact" required maxlength="300" autocomplete="username" autocapitalize="none" spellcheck="false"></label>' +
    '<small>Australian mobiles start with 04. Other countries start with +.</small>' +
    '<div class="actions"><button class="primary" type="submit">Send code</button></div><p class="message" id="signin-status" role="status"></p></form>';
  accountSignInSay(message);
}

function accountSignInCodeStep() {
  const phone = !accountSignInContact.includes('@');
  document.getElementById('signin-body').innerHTML =
    '<form id="signin-verify"><p>We sent a code if that number or email has access.</p>' +
    '<label>6-digit code<input name="code" required maxlength="12" pattern="[0-9 ]*" inputmode="numeric" autocomplete="one-time-code"></label>' +
    '<div class="actions"><button class="primary" type="submit">Sign in</button></div><p class="message" id="signin-status" role="status"></p></form>' +
    '<p class="signin-more"><span id="signin-resend-note"></span> <button type="button" class="quiet" data-signin-resend>Send code again</button> ' +
    '<button type="button" class="quiet" data-signin-other>' + (phone ? 'Use email instead' : 'Use a different number or email') + '</button></p>';
  accountSignInStopTimer = accountSignInCountdown(document.getElementById('signin-resend-note'), document.querySelector('[data-signin-resend]'));
  document.querySelector('#signin-verify [name=code]').focus();
}

// Returns '' when a code was requested, otherwise the message to show.
async function accountSignInRequestCode(contact) {
  const body = {contact};
  if (accountSignInInvite) body.inviteToken = accountSignInInvite;
  let reply;
  try { reply = await accountSignInPost('start', body); }
  catch { return 'Could not reach the workspace. Check your connection and try again.'; }
  if (reply.ok) return '';
  if (accountSignInWhatsAppDown(reply)) return 'WhatsApp is unavailable. Use email instead.';
  if (reply.status === 503 && reply.body.error === 'email_unavailable') return 'Email codes are unavailable right now. Try again later or use your phone.';
  if (reply.status === 400) return 'Enter a phone number (04… or starting with +) or an email address.';
  return 'Sign-in is unavailable. Try again later.';
}

async function accountSignInStart(form) {
  const contact = form.elements.contact.value.trim();
  const button = form.querySelector('button');
  if (!contact || button.disabled) return;
  button.disabled = true;
  const problem = await accountSignInRequestCode(contact);
  if (problem) { accountSignInSay(problem); button.disabled = false; return; }
  accountSignInContact = contact;
  accountSignInCodeStep();
}

async function accountSignInResend(button) {
  if (button.disabled) return;
  button.disabled = true;
  const problem = await accountSignInRequestCode(accountSignInContact);
  if (problem) { accountSignInSay(problem); button.disabled = false; return; }
  accountSignInStopTimer();
  accountSignInStopTimer = accountSignInCountdown(document.getElementById('signin-resend-note'), button);
  accountSignInSay('We sent a new code if that number or email has access.');
}

async function accountSignInVerify(form) {
  const field = form.elements.code, button = form.querySelector('button');
  const code = field.value.trim();
  if (!code || button.disabled) return;
  button.disabled = true;
  let reply;
  try { reply = await accountSignInPost('verify', {code}); }
  catch { accountSignInSay('Could not reach the workspace. Check your connection and try again.'); button.disabled = false; return; }
  field.value = '';
  if (reply.ok && reply.body.signedIn) { accountSignInStopTimer(); loadSession(); return; }
  if (reply.ok && reply.body.verified && accountSignInVerified) { accountSignInStopTimer(); accountSignInVerified(); return; }
  accountSignInSay(reply.status === 401 ? 'That code is wrong or has expired. Check it or ask for a new one.' : 'Sign-in is unavailable. Try again later.');
  button.disabled = false;
  field.focus();
}

// ---- sign out ----
function accountSignInAlert(text) {
  document.querySelector('[data-signin-alert]')?.remove();
  main.prepend(accountSignInEl('p', text, {class: 'message', role: 'alert', 'data-signin-alert': ''}));
}
async function accountSignInSignOut(everywhere = false, next = '/') {
  let reply;
  try { reply = await accountSignInPost(everywhere ? 'sign-out-everywhere' : 'sign-out', {}); }
  catch { reply = null; }
  if (!reply?.ok) { accountSignInAlert('Could not sign out. Check your connection and try again.'); return; }
  if (typeof fieldOfflineLock === 'function') fieldOfflineLock();
  location.replace(next);
}

// ---- the extra check, in place ----
function accountSignInCheckPrompt() {
  accountSignInCheckOpen ||= new Promise(resolve => {
    const dialog = accountSignInEl('dialog', '', {id: 'check-dialog', 'aria-labelledby': 'check-title'});
    dialog.innerHTML = '<form id="check-form"><h2 id="check-title">Confirm it is you</h2>' +
      '<p>This change needs a fresh code. We are sending one to your saved phone or email.</p>' +
      '<label>6-digit code<input name="code" required maxlength="12" pattern="[0-9 ]*" inputmode="numeric" autocomplete="one-time-code"></label>' +
      '<p class="message" id="check-status" role="status"></p>' +
      '<div class="actions"><button class="primary" type="submit">Confirm</button><button type="button" data-check-resend>Send a new code</button><button type="button" data-check-cancel>Cancel</button></div>' +
      '<p><span id="check-note"></span></p></form>';
    document.body.append(dialog);
    const form = dialog.querySelector('form'), status = dialog.querySelector('#check-status'), note = dialog.querySelector('#check-note');
    const resend = dialog.querySelector('[data-check-resend]');
    let confirmed = false, stop = () => {};
    const send = async () => {
      resend.disabled = true;
      try {
        const reply = await accountSignInCheckRequest('start');
        status.textContent = reply.ok ? '' : 'Could not send a code. Try again in a minute.';
      } catch { status.textContent = 'Could not reach the workspace. Check your connection and try again.'; }
      stop(); stop = accountSignInCountdown(note, resend);
    };
    dialog.addEventListener('close', () => { stop(); dialog.remove(); accountSignInCheckOpen = null; resolve(confirmed); });
    dialog.addEventListener('click', event => { if (event.target.closest('[data-check-cancel]')) dialog.close(); });
    resend.addEventListener('click', send);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const field = form.elements.code, button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      try {
        const reply = await accountSignInCheckRequest('verify', field.value.trim());
        field.value = '';
        if (reply.ok) { confirmed = true; dialog.close(); return; }
        status.textContent = reply.status === 401 ? 'That code is wrong or has expired. Check it or send a new one.' : 'Could not confirm the code. Try again later.';
      } catch { status.textContent = 'Could not reach the workspace. Check your connection and try again.'; }
      button.disabled = false;
      field.focus();
    });
    dialog.showModal();
    form.elements.code.focus();
    send();
  });
  return accountSignInCheckOpen;
}

// ---- My account: contacts ----
let accountSignInKnown = [];
async function accountSignInFillContacts() {
  const box = document.querySelector('[data-account-contacts]');
  if (!box || !account) return;
  let contacts;
  try { contacts = await accountSignInReadContacts(); }
  catch {
    if (box.isConnected) { box.replaceChildren(accountSignInEl('p', 'Your contacts could not be loaded. Reload to try again.', {class: 'message', role: 'status'})); }
    return;
  }
  if (!box.isConnected) return;
  accountSignInKnown = contacts;
  box.replaceChildren();
  const list = accountSignInEl('dl', '', {class: 'account-data'});
  for (const [kind, label] of [['phone', 'Phone'], ['email', 'Email']]) {
    const found = contacts.find(c => c.kind === kind);
    list.append(accountSignInEl('dt', label), accountSignInEl('dd', found ? (kind === 'phone' ? '+' : '') + found.value + ' · ' + (found.verified ? 'Verified' : 'Not verified') : 'Not added'));
  }
  const form = accountSignInEl('form', '', {'data-contact-form': ''});
  form.innerHTML = '<label>Add or replace a contact<select name="kind"><option value="phone">Phone</option><option value="email">Email</option></select></label>' +
    '<label>Phone number or email<input name="value" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
    '<div class="actions"><button type="submit">Save contact</button></div><p class="message" role="status" data-contact-status></p>';
  const out = accountSignInEl('div', '', {class: 'actions'});
  out.append(accountSignInEl('button', 'Sign out everywhere', {type: 'button', 'data-sign-out-everywhere': ''}));
  box.append(list, form, out);
}

function accountSignInContactSay(form, text) { form.querySelector('[data-contact-status]').textContent = text; }

async function accountSignInAddContact(form) {
  const kind = form.elements.kind.value, value = form.elements.value.value.trim();
  const button = form.querySelector('button');
  if (!value || button.disabled) return;
  button.disabled = true;
  const replacing = accountSignInKnown.some(c => c.kind === kind);
  try {
    const response = await accountSignInContactRequest(kind, value);
    if (!response.ok) { accountSignInContactSay(form, response.status === 400 ? 'Enter a valid phone number or email for that kind.' : 'The contact could not be saved. Check it and try again.'); button.disabled = false; return; }
  } catch { accountSignInContactSay(form, 'Could not reach the workspace. Check your connection and try again.'); button.disabled = false; return; }
  form.innerHTML = '<p>' + (replacing ? 'Replacing your ' + kind + ' signs you out everywhere once it is confirmed. ' : '') + 'We sent a code if that value can be added.</p>' +
    '<label>6-digit code sent to the new contact<input name="code" required maxlength="12" pattern="[0-9 ]*" inputmode="numeric" autocomplete="one-time-code"></label>' +
    '<div class="actions"><button type="submit">Verify contact</button></div><p class="message" role="status" data-contact-status></p>';
  form.removeAttribute('data-contact-form');
  form.setAttribute('data-contact-verify', '');
  form.dataset.kind = kind; form.dataset.value = value; form.dataset.replacing = replacing ? '1' : '';
  form.elements.code.focus();
}

async function accountSignInVerifyContact(form) {
  const field = form.elements.code, button = form.querySelector('button');
  const code = field.value.trim();
  if (!code || button.disabled) return;
  button.disabled = true;
  try {
    const reply = await accountSignInContactConfirm(form.dataset.kind, form.dataset.value, code);
    field.value = '';
    if (reply.ok) {
      if (form.dataset.replacing) {
        // The server ended every session of this member. Say so and return to sign-in.
        account = null;
        if (typeof fieldOfflineLock === 'function') fieldOfflineLock();
        signout(false);
        accountSignInRender({message: 'Your ' + form.dataset.kind + ' was replaced, so you were signed out everywhere. Sign in again with the new one.'});
        return;
      }
      await accountSignInFillContacts();
      return;
    }
    accountSignInContactSay(form, reply.status === 409 ? 'That contact already belongs to someone else.' : 'That code is wrong or has expired.');
  } catch { accountSignInContactSay(form, 'Could not reach the workspace. Check your connection and try again.'); }
  button.disabled = false;
}

document.getElementById('signout').addEventListener('click', () => accountSignInSignOut(false));
main.addEventListener('submit', event => {
  const id = event.target.id;
  if (id === 'signin-start') { event.preventDefault(); accountSignInStart(event.target); }
  else if (id === 'signin-verify') { event.preventDefault(); accountSignInVerify(event.target); }
  else if (event.target.hasAttribute('data-contact-form')) { event.preventDefault(); accountSignInAddContact(event.target); }
  else if (event.target.hasAttribute('data-contact-verify')) { event.preventDefault(); accountSignInVerifyContact(event.target); }
});
main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-signin-resend')) accountSignInResend(button);
  else if (button.hasAttribute('data-signin-other')) {
    const wasPhone = !accountSignInContact.includes('@');
    accountSignInEntry(wasPhone ? 'Enter your email address and we will email the code.' : '');
    document.querySelector('#signin-start [name=contact]').focus();
  } else if (button.hasAttribute('data-sign-out-everywhere')) accountSignInSignOut(true);
  else if (button.hasAttribute('data-signin-switch')) accountSignInSignOut(false, '/join');
});
