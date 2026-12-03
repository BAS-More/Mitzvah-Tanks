// Sign-in screen, the extra-check prompt, sign-out and the contacts in My account.
// Every top-level name starts with accountSignIn. The markup below is fixed; anything that comes from a
// person or from the server is put on the page with textContent only. A code lives in a form field and
// in one request body: never in a URL, in storage or in a log.
//
// Routes used (all agreed with the server lanes):
//  GET /api/account/contacts, POST /api/account/contacts and /contacts/verify, POST /api/account/members/:id/contact (Admin),
//  POST /api/auth/start|verify|options|check/start|check/verify|sign-out|sign-out-everywhere|contact-link/start|contact-link/redeem.
// Messages are chosen from the server's error name; the status alone is never enough.
const accountSignInSeconds = 60;
const accountSignInTimeoutMs = 30 * 1000; // longer than the server waits for its own email provider (10 s)
const accountSignInWhatsAppText = 'WhatsApp is unavailable. Use email instead.';
const accountSignInLinkKey = 'mitzvah-pending-contact-link';
let accountSignInLink = '';       // contact-link token for this screen, in memory (and this tab's session storage)
let accountSignInMissing = false; // the server said this Admin lacks a verified contact
let accountSignInInvite = '';     // invitation token for this screen, in memory only
let accountSignInContact = '';    // what was typed, in memory only
let accountSignInVerified = null; // called when an invitation's contact is verified (no session yet)
let accountSignInStopTimer = () => {};
let accountSignInCheckOpen = null;
let accountSignInOver = false;    // the server said nobody is signed in (or may be): a failed read of the session does not set it

// ---- the only guesses about other tasks' routes ----
async function accountSignInReadContacts() {
  const response = await accountSignInRequest('/api/account/contacts', {credentials: 'same-origin', cache: 'no-store'});
  if (!response.ok) throw new Error('contacts_unavailable');
  const result = await response.json();
  return (Array.isArray(result?.contacts) ? result.contacts : []).filter(c => c && (c.kind === 'phone' || c.kind === 'email') && typeof c.value === 'string')
    .map(c => ({kind: c.kind, value: c.value, verified: c.verified === true}));
}
const accountSignInTexts = {
  wrong_or_expired_code: 'That code is wrong or has expired. Check it or ask for a new one.',
  sign_in_required: 'Your session ended. Sign in again.',
  unauthenticated: 'Your session ended. Sign in again.',
  check_required: 'The extra check was not completed. Nothing changed.',
  check_unavailable: 'We could not choose a saved contact to send the code to. Sign out, sign in again and retry.',
  email_unavailable: 'Email codes are unavailable right now. Try again later or use your phone.',
  whatsapp_unavailable: 'WhatsApp is unavailable. Use email instead.',
  sign_in_unavailable: 'Sign-in is unavailable. Try again later.',
  account_store_unavailable: 'The workspace is unavailable. Try again later.',
  invalid_contact: 'Enter a valid phone number or email for that kind.',
  invalid_request: 'Check what you typed and try again.',
  normal_check_required: 'You confirmed by email because WhatsApp was unavailable. Changing your own contacts needs a normal check: once WhatsApp is back and 15 minutes have passed, try again. If you can no longer use a contact, use "I have lost this contact".',
  already_verified: 'That contact is already verified on your account.',
  contact_unavailable: 'That contact is held by another account. Use a different one.'
};
// When a code was not sent because of a limit. The minute is rounded up, so the time shown is never too early.
function accountSignInLimit(retryAt) {
  const at = Date.parse(retryAt);
  const when = Number.isNaN(at) ? '' : accountRecoveryWhen(Math.ceil(at / 60000) * 60000);
  return 'No new code was sent: too many codes were asked for. ' + (when ? 'Try again at ' + when + '.' : 'Try again later.') + ' A code you already have may still work.';
}
// The message for a server answer: by its error name; a bare 401 from a code step is a wrong code.
function accountSignInProblem(status, error, fallback, retryAt) {
  if (status === 429 && error === 'too_many_requests') return accountSignInLimit(retryAt);
  return accountSignInTexts[error || (status === 401 ? 'wrong_or_expired_code' : '')] || fallback;
}
const accountSignInEnded = error => error === 'sign_in_required' || error === 'unauthenticated';
function accountSignInWhatsAppDown(reply) { return reply.status === 503 && reply.body.error === 'whatsapp_unavailable'; }
function accountSignInCheckRequest(step, code) { return accountSignInPost('check/' + step, step === 'verify' ? {code} : {}); }
function accountSignInContactRequest(kind, value) {
  return accountSignInFetch('/api/account/contacts', {limit: accountSignInTimeoutMs, method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind, value})});
}
function accountSignInContactConfirm(kind, value, code) {
  return accountSignInRequest('/api/account/contacts/verify', {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind, value, code})});
}

// ---- requests ----
// fetch with a time limit, so a request that hangs never keeps a screen or a dialog from being left. The limit also ends a body
// that stops halfway. Each call has its own limit: a request repeated after the extra check starts again.
function accountSignInRequest(path, {limit = accountSignInTimeoutMs, ...options} = {}) {
  if (!limit) return fetch(path, options);
  if (typeof AbortSignal.timeout === 'function') return fetch(path, {...options, signal: AbortSignal.timeout(limit)});
  const stop = new AbortController(); // older Safari: the same limit, reported as AbortError
  setTimeout(() => stop.abort(), limit);
  return fetch(path, {...options, signal: stop.signal});
}
// The limit ends a wait for the answer with TimeoutError, and in some browsers a stalled body with AbortError.
function accountSignInTimedOut(err) { return err?.name === 'TimeoutError' || err?.name === 'AbortError'; }
// No answer, or a server error that does not say which step failed: whether a write was carried out is not known.
function accountSignInUnknown(status, error) {
  return !status || (status >= 500 && !['email_unavailable', 'whatsapp_unavailable', 'sign_in_unavailable'].includes(error));
}
// After a request that got no answer, or only a part of one. It may still have been carried out: say that it is not known, never that nothing happened.
function accountSignInLost(err, what) {
  return (accountSignInTimedOut(err) ? 'The workspace did not answer in time' : 'Could not reach the workspace') + ', so it is not known whether ' + what + '.' +
    (accountSignInTimedOut(err) ? '' : ' Check your connection and try again.');
}
// The same after a server error that does not say what happened.
function accountSignInUnclear(what) { return 'The workspace is unavailable, so it is not known whether ' + what + '.'; }
async function accountSignInPost(path, body) {
  const response = await accountSignInRequest('/api/auth/' + path, {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  let result = {};
  try { result = await response.json(); } catch (err) { if (response.ok && !path.startsWith('sign-out')) throw err; } // an answer cut short says as little as none
  return {status: response.status, ok: response.ok, body: result && typeof result === 'object' ? result : {}};
}

// A drop-in for fetch. A 403 check_required opens the code prompt in place and, once confirmed, repeats
// the request one time. If the person cancels, or the repeat is refused, the caller sees that answer.
// No time limit unless the caller gives one (`limit`, in ms): uploads use this too.
async function accountSignInFetch(path, options = {}) {
  const send = () => accountSignInRequest(path, {limit: 0, ...options});
  const response = await send();
  if (response.status !== 403) return response;
  let result = {};
  try { result = await response.clone().json(); } catch {}
  if (result.error === 'contacts_required') { accountSignInMissingContact(); return response; }
  if (result.error !== 'check_required') return response;
  if (await accountSignInCheckPrompt()) return send();
  response.json = async () => result; // the prompt may stay open longer than the limit, which ends the unread body
  return response;
}

function accountSignInEl(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Closes the dialogs that belong to anyone but `who` (an account id, '' for nobody): a one-time link or a code prompt never stays on screen for the next person.
function accountSignInDropDialogs(who) {
  for (const dialog of document.querySelectorAll('#replace-dialog, #check-dialog')) {
    if (who && dialog.dataset.actor === who) continue;
    if (dialog.open) dialog.close();
    dialog.remove();
  }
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
  accountSignInOver = true;
  accountSignInDropDialogs('');
  if (typeof accountRecoveryForget === 'function') accountRecoveryForget();
  accountSignInForgetContacts();
  accountSignInInvite = options.inviteToken || '';
  accountSignInLink = options.linkToken || '';
  accountSignInVerified = options.onVerified || null;
  accountSignInContact = '';
  accountSignInMissing = false;
  if (!options.linkToken) { try { sessionStorage.removeItem(accountSignInLinkKey); } catch {} }
  main.className = '';
  main.innerHTML = '<div class="lead"><h1>Sign in to your workspace</h1></div>' + (options.introHtml || '') +
    '<section class="card signin"><h2>Sign in to Mitzvah Tank Melbourne</h2><div id="signin-body"></div></section>';
  accountSignInEntry(options.message || '', true);
  pageShown('Sign in', !options.message);
}

// The session is over: everything of that person is forgotten, and the sign-in screen says why.
function accountSignInEnd(message) {
  accountSessionOver();
  signout(false);
  accountSignInRender({message});
}

async function accountSignInOptions() {
  try { const reply = await accountSignInPost('options', {}); return reply.ok && typeof reply.body.whatsapp === 'boolean' ? reply.body.whatsapp : true; }
  catch { return true; }
}

// A message that is already known when the form is drawn is plain text, never a live region (a live region that arrives holding text is not reliably announced).
// With focusNotice the person lands on that text; otherwise it describes the contact field they are about to use. #signin-status stays empty and live for what happens next.
function accountSignInEntry(message = '', focusNotice = false) {
  accountSignInStopTimer();
  document.getElementById('signin-body').innerHTML =
    (message ? '<p class="message" id="signin-notice" tabindex="-1"></p>' : '') +
    '<form id="signin-start"><label>Phone number or email<input name="contact" required maxlength="300" autocomplete="username" autocapitalize="none" spellcheck="false"' + (message ? ' aria-describedby="signin-notice"' : '') + '></label>' +
    '<small>Australian mobiles start with 04. Other countries start with +.</small>' +
    '<div class="actions"><button class="primary" type="submit">Send code</button></div><p class="message" id="signin-status" role="status"></p></form>';
  if (message) {
    const notice = document.getElementById('signin-notice');
    notice.textContent = message;
    if (focusNotice) notice.focus({preventScroll: true});
  }
  if (!message) accountSignInOptions().then(available => {
    const status = document.getElementById('signin-status');
    if (!available && status && !status.textContent && document.getElementById('signin-start')) status.textContent = accountSignInWhatsAppText;
  });
}

function accountSignInCodeStep() {
  const phone = !accountSignInContact.includes('@') && !accountSignInLink; // a contact link may be for either kind
  document.getElementById('signin-body').innerHTML =
    '<form id="signin-verify"><p>We sent a code if that number or email has access. No code after a few minutes? Wait, then send again.</p>' +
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
  if (accountSignInLink) body.token = accountSignInLink;
  let reply;
  try { reply = await accountSignInPost(accountSignInLink ? 'contact-link/start' : 'start', body); }
  catch (err) { return accountSignInLost(err, 'a code was sent') + (accountSignInTimedOut(err) ? ' If none arrives within a minute, try again.' : ''); }
  if (reply.ok) return '';
  if (accountSignInWhatsAppDown(reply)) return accountSignInWhatsAppText;
  if (reply.body.error === 'email_unavailable') return accountSignInTexts.email_unavailable;
  if (accountSignInUnknown(reply.status, reply.body.error)) return accountSignInUnclear('a code was sent') + ' If none arrives within a minute, try again.';
  if (reply.body.error === 'invalid_link') return 'That link is not valid any more. Ask your Admin for a new one.';
  if (reply.body.error === 'invalid_contact') return 'Enter a phone number (04… or starting with +) or an email address.';
  if (reply.status === 400 && !reply.body.error) return 'Enter a phone number (04… or starting with +) or an email address.';
  return 'Sign-in is unavailable. Try again later.';
}

async function accountSignInStart(form) {
  const contact = form.elements.contact.value.trim();
  const button = form.querySelector('button');
  if (!contact || button.disabled) return;
  button.disabled = true;
  const back = focusKeeper();
  const problem = await accountSignInRequestCode(contact);
  if (!form.isConnected) return; // the screen has moved on
  if (problem) { accountSignInSay(problem); button.disabled = false; back(form.elements.contact); return; }
  accountSignInContact = contact;
  accountSignInCodeStep();
}

async function accountSignInResend(button) {
  if (button.disabled) return;
  button.disabled = true;
  const back = focusKeeper();
  const problem = await accountSignInRequestCode(accountSignInContact);
  if (!button.isConnected) return; // the code step was left while the request ran
  const field = document.querySelector('#signin-verify [name=code]');
  if (problem) { accountSignInSay(problem); button.disabled = false; back(field); return; }
  accountSignInStopTimer();
  accountSignInStopTimer = accountSignInCountdown(document.getElementById('signin-resend-note'), button);
  accountSignInSay('We sent a new code if that number or email has access.');
  back(field); // the button just went quiet for a minute; the next thing to do is type the code
}

async function accountSignInVerify(form) {
  const field = form.elements.code, button = form.querySelector('button');
  const code = field.value.trim();
  if (!code || button.disabled) return;
  button.disabled = true;
  const back = focusKeeper();
  let reply;
  try { reply = await accountSignInPost(accountSignInLink ? 'contact-link/redeem' : 'verify', accountSignInLink ? {token: accountSignInLink, code} : {code}); }
  catch (err) { button.disabled = false; if (form.isConnected) { accountSignInSay(accountSignInLost(err, 'you were signed in') + ' Reload the page to check.'); back(field); } return; }
  field.value = '';
  if (reply.ok && reply.body.signedIn) {
    accountSignInStopTimer();
    if (accountSignInLink) { try { sessionStorage.removeItem(accountSignInLinkKey); } catch {} accountSignInLink = ''; location.replace('/'); return; }
    loadSession();
    return;
  }
  if (!form.isConnected) return;
  if (reply.ok && reply.body.verified && accountSignInVerified) { accountSignInStopTimer(); accountSignInVerified(); return; }
  accountSignInSay(accountSignInUnknown(reply.status, reply.body.error) ? accountSignInUnclear('you were signed in') + ' Reload the page to check.' : accountSignInProblem(reply.status, reply.body.error, 'Sign-in is unavailable. Try again later.'));
  button.disabled = false;
  back(field);
}

// ---- sign out ----
function accountSignInAlert(text) {
  document.querySelector('[data-signin-alert]')?.remove();
  main.prepend(accountSignInEl('p', text, {class: 'message', role: 'alert', 'data-signin-alert': ''}));
}
async function accountSignInSignOut(everywhere = false, next = '/') {
  let reply, lost;
  try { reply = await accountSignInPost(everywhere ? 'sign-out-everywhere' : 'sign-out', {}); }
  catch (err) { reply = null; lost = err; }
  // A 401 means the session was already over, which is what the person wanted.
  if (!reply?.ok && reply?.status !== 401) { accountSignInAlert(lost ? accountSignInLost(lost, 'you were signed out') + (accountSignInTimedOut(lost) ? ' Try again.' : '') : accountSignInUnknown(reply.status, reply.body.error) ? accountSignInUnclear('you were signed out') + ' Try again.' : 'Could not sign out. Check your connection and try again.'); return; }
  accountSessionOver();
  location.replace(next);
}

// ---- the extra check, in place ----
function accountSignInCheckPrompt() {
  accountSignInCheckOpen ||= new Promise(resolve => {
    const dialog = accountSignInEl('dialog', '', {id: 'check-dialog', 'aria-labelledby': 'check-title', 'data-actor': account?.id || ''});
    dialog.innerHTML = '<form id="check-form"><h2 id="check-title">Confirm it is you</h2>' +
      '<p id="check-intro">This change needs a fresh code. We are sending one to your saved phone or email.</p>' +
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
      const back = focusKeeper();
      try {
        const reply = await accountSignInCheckRequest('start');
        dialog.querySelector('#check-intro').textContent = 'This change needs a fresh code.' + (reply.status === 429 ? '' : reply.body.fallback === 'whatsapp_unavailable' ? ' WhatsApp is unavailable, so we are sending the code to your saved email.' : ' We are sending one to your saved phone or email.') + (reply.ok ? ' No code after a few minutes? Wait, then send again.' : '');
        status.textContent = reply.ok ? '' : accountSignInUnknown(reply.status, reply.body.error) ? accountSignInUnclear('a code was sent') : accountSignInProblem(reply.status, reply.body.error, 'Could not send a code. Try again in a minute.', reply.body.retryAt);
      } catch (err) { status.textContent = accountSignInLost(err, 'a code was sent'); }
      stop(); stop = accountSignInCountdown(note, resend);
      if (dialog.isConnected) back(form.elements.code);
    };
    dialog.addEventListener('close', () => { stop(); dialog.remove(); accountSignInCheckOpen = null; resolve(confirmed); });
    dialog.addEventListener('click', event => { if (event.target.closest('[data-check-cancel]')) dialog.close(); });
    resend.addEventListener('click', send);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const field = form.elements.code, button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      const back = focusKeeper();
      try {
        const reply = await accountSignInCheckRequest('verify', field.value.trim());
        field.value = '';
        if (reply.ok) { if (dialog.open) { confirmed = true; dialog.close(); } return; } // closed already: cancelled, whatever the answer
        status.textContent = accountSignInUnknown(reply.status, reply.body.error) ? accountSignInUnclear('the code was accepted') + ' Send a new code if it is refused.' : accountSignInProblem(reply.status, reply.body.error, 'Could not confirm the code. Try again later.');
      } catch (err) { status.textContent = accountSignInLost(err, 'the code was accepted') + (accountSignInTimedOut(err) ? ' Send a new code if it is refused.' : ''); }
      button.disabled = false;
      back(field);
    });
    dialog.showModal();
    form.elements.code.focus();
    send();
  });
  return accountSignInCheckOpen;
}

// ---- My account: contacts ----
let accountSignInKnown = [];
let accountSignInReads = 0;       // only the newest read of the list is shown
let accountSignInWant = null;     // what reads that were overtaken asked for: {full, focus}
let accountSignInKnownFor = '';   // the account id the list above was loaded for
// The contacts last loaded for the person signed in now; nothing for anyone else.
function accountSignInContactsNow() { return account && accountSignInKnownFor === account.id ? accountSignInKnown : []; }
function accountSignInForgetContacts(emptyBox = false) {
  accountSignInKnown = []; accountSignInKnownFor = '';
  const box = emptyBox ? document.querySelector('[data-account-contacts]') : null;
  if (emptyBox) { accountSignInReads++; accountSignInWant = null; } // a list that is being read is out of date
  if (box) box.replaceChildren();
}
// With listOnly the form below the list is left as it is, with whatever is being typed in it.
async function accountSignInFillContacts(focusForm = false, listOnly = false) {
  const back = focusKeeper();
  const box = document.querySelector('[data-account-contacts]');
  if (!box || !account) return;
  const who = account.id, read = ++accountSignInReads;
  accountSignInWant = {full: !listOnly || accountSignInWant?.full === true, focus: focusForm || accountSignInWant?.focus === true};
  let contacts, failed = false;
  try { contacts = await accountSignInReadContacts(); } catch { failed = true; }
  if (read !== accountSignInReads) return; // a newer read is on its way: an older list must not replace it
  const want = accountSignInWant;
  accountSignInWant = null;
  if (failed) {
    if (account?.id === who) accountSignInForgetContacts();
    if (box.isConnected && account?.id === who) {
      if (want.full) box.replaceChildren(); else box.querySelector(':scope > dl')?.remove(); // what is being typed stays
      accountSignInContactsSay('Your contacts could not be loaded. Reload to try again.');
    }
    return;
  }
  if (!box.isConnected || account?.id !== who) return;   // a late answer for someone who has since signed out
  accountSignInKnown = contacts; accountSignInKnownFor = who;
  const list = accountSignInEl('dl', '', {class: 'account-data'});
  for (const [kind, label] of [['phone', 'Phone'], ['email', 'Email']]) {
    const found = contacts.find(c => c.kind === kind);
    list.append(accountSignInEl('dt', label), accountSignInEl('dd', found ? (kind === 'phone' ? '+' : '') + found.value + ' · ' + (found.verified ? 'Verified' : 'Not verified') : 'Not added'));
  }
  if (!want.full && box.querySelector(':scope > form')) { box.querySelector(':scope > dl')?.remove(); box.prepend(list); if (typeof accountRecoveryPaint === 'function') accountRecoveryPaint(); return; }
  box.replaceChildren();
  const form = accountSignInEl('form', '', {'data-contact-form': ''});
  form.innerHTML = '<label>Add or replace a contact<select name="kind"><option value="phone">Phone</option><option value="email">Email</option></select></label>' +
    '<label>Phone number or email<input name="value" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
    '<div class="actions"><button type="submit">Save contact</button></div><p class="message" role="status" data-contact-status></p>';
  const out = accountSignInEl('div', '', {class: 'actions'});
  out.append(accountSignInEl('button', 'Sign out everywhere', {type: 'button', 'data-sign-out-everywhere': ''}));
  box.append(list, form, out);
  if (focusForm) back(form.elements.kind);
  if (typeof accountRecoveryPaint === 'function') accountRecoveryPaint(); // the two-contacts rule is read from what was just loaded
}
// Outcomes go in a line that is not rebuilt with the list, so a change of its text is announced.
function accountSignInContactsSay(text) { const node = document.querySelector('[data-contacts-status]'); if (node) node.textContent = text; }

function accountSignInContactSay(form, text) { form.querySelector('[data-contact-status]').textContent = text; }

let accountSignInContactStop = () => {};
// Asks for a code for a contact. Returns '' on success or the message to show.
async function accountSignInContactAsk(kind, value) {
  const who = account?.id;
  try {
    const response = await accountSignInContactRequest(kind, value);
    let result = {};
    try { result = await response.json(); } catch (err) { if (response.ok) throw err; }
    if (account?.id !== who) return null; // an answer for someone else
    if (response.ok) return '';
    if (accountSignInEnded(result.error)) { accountSignInEnd(accountSignInTexts.sign_in_required); return null; }
    if (accountSignInUnknown(response.status, result.error)) return accountSignInUnclear('a code was sent') + ' If none arrives within a minute, try again.';
    return accountSignInProblem(response.status, result.error === 'wrong_or_expired_code' ? '' : result.error, 'The contact could not be saved. Check it and try again.', result.retryAt);
  } catch (err) { return accountSignInLost(err, 'a code was sent'); }
}

async function accountSignInAddContact(form) {
  const kind = form.elements.kind.value, value = form.elements.value.value.trim();
  const button = form.querySelector('button');
  if (!value || button.disabled) return;
  button.disabled = true;
  const replacing = accountSignInContactsNow().some(c => c.kind === kind);
  accountSignInContactsSay('');
  const back = focusKeeper();
  const problem = await accountSignInContactAsk(kind, value);
  if (problem === null || !form.isConnected) return;
  if (problem) { accountSignInContactSay(form, problem); button.disabled = false; back(form.elements.value); return; }
  form.innerHTML = '<p>' + (replacing ? 'Replacing your ' + kind + ' signs you out everywhere once it is confirmed. ' : '') + 'We sent a code if that value can be added. No code after a few minutes? Wait, then send again.</p>' +
    '<label>6-digit code sent to the new contact<input name="code" required maxlength="12" pattern="[0-9 ]*" inputmode="numeric" autocomplete="one-time-code"></label>' +
    '<div class="actions"><button type="submit">Verify contact</button><button type="button" data-contact-cancel>Cancel</button></div><p class="message" role="status" data-contact-status></p>' +
    '<p><span data-contact-note></span> <button type="button" class="quiet" data-contact-resend>Send code again</button></p>';
  form.removeAttribute('data-contact-form');
  form.setAttribute('data-contact-verify', '');
  form.dataset.kind = kind; form.dataset.value = value; form.dataset.replacing = replacing ? '1' : '';
  accountSignInContactStop();
  accountSignInContactStop = accountSignInCountdown(form.querySelector('[data-contact-note]'), form.querySelector('[data-contact-resend]'));
  back(form.elements.code);
}

async function accountSignInContactResend(button) {
  const form = button.closest('form');
  if (button.disabled || !form) return;
  button.disabled = true;
  const back = focusKeeper();
  const problem = await accountSignInContactAsk(form.dataset.kind, form.dataset.value);
  if (problem === null || !form.isConnected) return; // a later step keeps its own countdown
  if (problem) { accountSignInContactSay(form, problem); button.disabled = false; back(form.elements.code); return; }
  accountSignInContactStop();
  accountSignInContactStop = accountSignInCountdown(form.querySelector('[data-contact-note]'), button);
  accountSignInContactSay(form, 'We sent a new code if that value can be added.');
  back(form.elements.code);
}

function accountSignInContactCancel() { accountSignInContactStop(); accountSignInFillContacts(true); }

async function accountSignInVerifyContact(form) {
  const field = form.elements.code, button = form.querySelector('button');
  const code = field.value.trim();
  if (!code || button.disabled) return;
  button.disabled = true;
  const back = focusKeeper(), who = account?.id;
  const other = () => account ? account.id !== who : accountSignInOver; // someone else, or nobody: not this person's answer any more
  try {
    const reply = await accountSignInContactConfirm(form.dataset.kind, form.dataset.value, code);
    field.value = '';
    let result = {};
    try { result = await reply.json(); } catch (err) { if (reply.ok) throw err; }
    if (other()) return;
    if (!form.isConnected && result.signedOut !== true && !reply.ok) return;
    if (reply.status === 403 && result.error === 'check_required') {
      // The check replaces the pending contact code, so the old code is dead: restart the step, never retry it.
      const checked = await accountSignInCheckPrompt();
      if (other() || !form.isConnected) return;
      if (!checked) {
        accountSignInContactSay(form, 'The extra check was not completed, so the contact was not verified. If a code was sent for the check, it replaced the code for this contact: use Send code again.');
        button.disabled = false;
        back(field);
        return;
      }
      await accountSignInFillContacts(true);
      accountSignInContactsSay('The extra check replaced your code. Save the contact again to get a new one.');
      return;
    }
    if (reply.ok) {
      if (result.signedOut === true) {
        // The server ended every session of this member. Say so and return to sign-in.
        accountSignInEnd('Your ' + form.dataset.kind + ' was replaced, so you were signed out everywhere. Wait a minute before you ask for a new code, then sign in with the new one.');
        return;
      }
      if (accountSignInMissing) { accountSignInMissing = false; loadSession(); return; }
      await accountSignInFillContacts(form.isConnected, !form.isConnected); // after Cancel only the list: what is being typed stays
      accountSignInContactsSay('Contact saved and verified.');
      return;
    }
    if (accountSignInEnded(result.error)) { accountSignInEnd(accountSignInTexts.sign_in_required); return; }
    accountSignInContactSay(form, accountSignInUnknown(reply.status, result.error) ? accountSignInUnclear('the contact was verified') + ' Reload the page to check.' : accountSignInProblem(reply.status, result.error, 'The contact could not be confirmed. Try again later.'));
  } catch (err) {
    if (other() || !form.isConnected) return;
    accountSignInContactSay(form, accountSignInLost(err, 'the contact was verified') + ' Reload the page to check.');
  }
  button.disabled = false;
  back(field);
}

// ---- missing contact (Admin, WhatsApp on) ----
function accountSignInMissingContact() {
  accountSignInMissing = true;
  if (account) accountSignInRenderMissing();
}
function accountSignInRenderMissing() {
  main.className = '';
  signout(true);
  main.innerHTML = '<div class="lead"><h1>Add your missing contact</h1></div>' +
    '<section class="card"><p>Admin tools stay locked until your account has both a verified phone and a verified email.</p><p>Add the one you are missing below.</p></section>' +
    '<details class="card" open><summary>My account</summary><div data-account-contacts></div><p class="message" role="status" data-contacts-status></p></details>';
  pageShown('Add your missing contact');
  accountSignInFillContacts();
}

// ---- the contact link page: /join#contact=<token> ----
function accountSignInLinkPage() {
  if (!/^\/join\/?$/.test(location.pathname)) return false;
  let token = '';
  const hash = new URLSearchParams(location.hash.slice(1));
  const fromLink = hash.get('contact');
  // An explicit invitation link wins over a contact link left in this tab: forget the old one.
  if (fromLink === null && hash.has('invite')) { try { sessionStorage.removeItem(accountSignInLinkKey); } catch {} return false; }
  if (fromLink !== null) {
    token = fromLink;
    try { sessionStorage.setItem(accountSignInLinkKey, token); } catch {}
    try { history.replaceState(null, '', location.pathname); } catch {} // the token leaves the address bar at once
  } else {
    try { token = sessionStorage.getItem(accountSignInLinkKey) || ''; } catch {}
  }
  if (!/^[A-Za-z0-9_-]{32,180}$/.test(token)) { try { sessionStorage.removeItem(accountSignInLinkKey); } catch {} return false; }
  accountSignInRender({linkToken: token, introHtml: '<section class="card"><h2>Use your new contact</h2><p>Your Admin changed a contact on your account, so you were signed out. Enter the new phone number or email and we will send a code to it.</p><p><button type="button" class="quiet" data-signin-usual>Sign in the usual way instead</button></p></section>'});
  return true;
}

// ---- Admin: replace another member's contact, then show the one-time link once ----
function accountSignInReplaceDialog(memberId, name) {
  const dialog = accountSignInEl('dialog', '', {id: 'replace-dialog', 'aria-labelledby': 'replace-title', 'data-actor': account?.id || ''});
  dialog.innerHTML = '<form id="replace-form"><h2 id="replace-title"></h2>' +
    '<label>Kind<select name="kind"><option value="phone">Phone</option><option value="email">Email</option></select></label>' +
    '<label>New phone number or email<input name="value" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
    '<p class="message" role="status" data-replace-status></p>' +
    '<div class="actions"><button class="primary" type="submit">Create link</button><button type="button" data-replace-close>Cancel</button></div></form>';
  dialog.querySelector('#replace-title').textContent = 'Replace contact for ' + name;
  document.body.append(dialog);
  const form = dialog.querySelector('form'), status = dialog.querySelector('[data-replace-status]');
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // shown again before this event ran
    dialog.remove();
    // The list was redrawn while the dialog was open, so the button that opened it may be gone.
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = [...document.querySelectorAll('[data-member-id]')].find(r => r.dataset.memberId === memberId);
    row?.querySelector('[data-replace-contact]')?.focus();
  });
  // The link is shown once, so nothing closes the dialog while it is being made. A browser may still close it (a second Escape): see below.
  let making = false;
  dialog.addEventListener('cancel', event => { if (making) event.preventDefault(); });
  dialog.addEventListener('click', event => { if (!making && event.target.closest('[data-replace-close]')) dialog.close(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]'), value = form.elements.value.value.trim();
    if (!value || button.disabled) return;
    const actor = account?.id;
    // The answer is for the Admin who asked: not for the sign-in screen, and not for someone else. account is null after a read of the
    // session that only failed (accountSignInOver is then still false): the link is not lost to that.
    const gone = () => accountSignInOver || (account && account.id !== actor);
    const again = () => { if (!dialog.open) { document.body.append(dialog); dialog.showModal(); } }; // the browser may have closed it
    const busy = on => { making = on; button.disabled = on; form.querySelector('[data-replace-close]').disabled = on; };
    busy(true);
    const back = focusKeeper();
    let response, result = {};
    try {
      response = await accountSignInFetch('/api/account/members/' + encodeURIComponent(memberId) + '/contact', {method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind: form.elements.kind.value, value}), limit: accountSignInTimeoutMs});
      try { result = await response.json(); } catch (err) { if (response.ok) throw err; }
    } catch (err) {
      busy(false);
      if (gone()) { accountSignInDropDialogs(account?.id || ''); return; }
      again();
      status.textContent = accountSignInLost(err, 'the link was created and ' + name + ' was signed out') + ' If you need the link, create it again.';
      back(button);
      return;
    }
    busy(false);
    if (gone()) { accountSignInDropDialogs(account?.id || ''); return; }
    if (response.status === 201 && typeof result.token === 'string') {
      again();
      accountSignInShowLink(dialog, name, result.token);
      if (typeof loadMembers === 'function') loadMembers(); // the list shows the new contact state
      return;
    }
    if (accountSignInEnded(result.error)) { accountSignInEnd(accountSignInTexts.sign_in_required); return; }
    again();
    const messages = {own_contact: 'Use My account to change your own contact.',
      already_verified: 'That contact is already verified for this member.', forbidden: 'Admin access is required.',
      member_not_active: 'Only active members can have a contact replaced.', not_found: 'That member could not be found. Refresh the member list.'};
    status.textContent = accountSignInUnknown(response.status, result.error) ? 'It is not known whether the link was created and ' + name + ' was signed out. If you need the link, create it again.' : messages[result.error] || accountSignInProblem(response.status, result.error === 'wrong_or_expired_code' ? '' : result.error, 'The link could not be created. Check the number or email and try again.');
    back(button);
  });
  dialog.showModal();
  form.elements.value.focus();
}

function accountSignInShowLink(dialog, name, token) {
  const form = dialog.querySelector('form');
  form.innerHTML = '<h2 id="replace-title">Link created</h2><p>Send this link to <strong data-name></strong> yourself. It works for 7 days, and they are signed out until they use it. It is shown only once.</p>' +
    '<label>One-time link<input name="link" readonly></label><p class="message" role="status" data-replace-status></p>' +
    '<div class="actions"><button type="button" data-replace-copy>Copy link</button><button type="button" class="primary" data-replace-close>Done</button></div>';
  form.querySelector('[data-name]').textContent = name;
  const input = form.elements.link;
  input.value = location.origin + '/join#contact=' + token;
  input.focus(); input.select(); // the form was rebuilt, so focus went with the old button: land on the link itself
  form.querySelector('[data-replace-copy]').addEventListener('click', async () => {
    const status = form.querySelector('[data-replace-status]');
    try { await navigator.clipboard.writeText(input.value); status.textContent = 'Copied.'; }
    catch { input.focus(); input.select(); status.textContent = 'Select the link and copy it.'; }
  });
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
    const wasPhone = !accountSignInContact.includes('@') && !accountSignInLink;
    accountSignInEntry(wasPhone ? 'Enter your email address and we will email the code.' : '');
    document.querySelector('#signin-start [name=contact]').focus();
  } else if (button.hasAttribute('data-contact-resend')) accountSignInContactResend(button);
  else if (button.hasAttribute('data-contact-cancel')) accountSignInContactCancel();
  else if (button.hasAttribute('data-signin-usual')) { try { sessionStorage.removeItem(accountSignInLinkKey); } catch {} accountSignInLink = ''; location.replace('/'); }
  else if (button.hasAttribute('data-sign-out-everywhere')) accountSignInSignOut(true);
  else if (button.hasAttribute('data-replace-contact')) {
    const row = button.closest('[data-member-id]');
    accountSignInReplaceDialog(row.dataset.memberId, row.querySelector('strong').textContent);
  } else if (button.hasAttribute('data-signin-switch')) accountSignInSignOut(false, '/join');
});
