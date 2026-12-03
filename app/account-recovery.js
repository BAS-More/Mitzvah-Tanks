// Replacing a lost Admin contact: the screens for the server's /api/account/contacts/recovery routes.
// Every top-level name starts with accountRecovery. The markup is built with createElement and text nodes only:
// names, contacts and server text never go through innerHTML (the one exception is accountRecoveryMemberLine, which
// escapes with e()). A code lives in a form field and one request body: never in a URL, in storage or in a log.
//
// Where it appears (all Admin only; none of it while offline):
//   [data-account-recovery-start]   in My account: "I have lost this contact" beside each of two verified contacts, and the steps to start.
//   [data-account-recovery-banner]  on the Admin home: the open request (when it can be completed, until when, Complete, Cancel) and the steps to complete.
//   the member list: a line and Cancel on another Admin's open request (the normal extra check applies).
//
// Announcements: one mechanism per message. What is known when a screen is drawn is plain text; when the person
// caused it, it takes focus (#account-recovery-note, #account-recovery-notice, a heading). What arrives on its own (the
// session read finds the request gone) is plain text too and is announced once in [data-account-recovery-live], which
// is on the page empty before it is written to and is never focused. [data-recovery-status] is the one live line of a view.

const accountRecoveryPath = '/api/account/contacts/recovery';
const accountRecoveryDay = 24 * 60 * 60 * 1000;
const accountRecoveryResendMs = 60 * 1000;
const accountRecoveryHoldMs = 60 * 1000; // how long Complete waits after too_early when the server's time is not known
const accountRecoveryClosed = 'This request is no longer open. It may have been cancelled, may have been completed, or may have run out of time. Check My account for your current contacts.';
// What is said above the field for the code on the new contact, by what is known about that code (flow.sent).
const accountRecoveryCodeText = {
  asking: to => 'Your code was accepted. We are asking for a code for the new ' + to + '.',
  sent: to => 'Your code was accepted. A code is being sent to the new ' + to + '. If nothing arrives within a few minutes, check that this is the one you meant, then use Send code again when it is ready. If it still does not arrive, cancel the request and start again.',
  refused: () => 'Your code was accepted. The code for the new contact has not been sent yet. Use Send code again when you can.',
  unknown: to => 'Your code was accepted. It is not known whether a code was sent to the new ' + to + '. If nothing arrives within a few minutes, use Send code again.'
};

// ---- every message a server answer can lead to, in one table (the server's answers may still change) ----
// stage: code | check | start | newCode | complete | cancel | adminCancel. Entry: [text or (ctx) => text, then].
// then: stay (same step, same field) | send (back to asking for a code on the remaining contact) | ended (leave the steps and say why)
//       | closed (the request is no longer open) | wait (back to the open request) | read (outcome unknown: read the request back) | signin.
// ctx: {kind: the lost kind (the new contact is the same kind), rest: the remaining kind, open: the open request or null, retryAt: from a 429 to a code}
const accountRecoveryWord = kind => kind === 'phone' ? 'phone number' : 'email address';
const accountRecoveryOther = kind => kind === 'phone' ? 'email' : 'phone';
const accountRecoveryShowValue = (kind, value) => (kind === 'phone' ? '+' : '') + value;
const accountRecoveryTable = {
  common: {
    unauthenticated: ['Your session ended. Sign in again.', 'signin'],
    forbidden: ['This is only available to Admins who have a verified phone number and a verified email address.', 'ended'],
    invalid_request: ['Check what you typed and try again.', 'stay'],
    sign_in_unavailable: ['Sign-in is unavailable. Try again later.', 'stay'],
    account_store_unavailable: ['The workspace is unavailable. Try again later.', 'stay'],
    network: ['Could not reach the workspace. Check your connection and try again.', 'stay'],
    origin_mismatch: ['This page is out of date. Reload it and try again.', 'stay'],
    expected_json: ['This page is out of date. Reload it and try again.', 'stay'],
    method_not_allowed: ['This page is out of date. Reload it and try again.', 'stay'],
    not_found: ['This page is out of date. Reload it and try again.', 'stay'],
    other: ['That did not work. Try again in a moment.', 'stay'],
    // shared by the stages that follow a code
    two_contacts_required: ['Both your phone number and your email address must be verified before a contact can be replaced. Check My account.', 'ended'],
    email_unavailable: ['Email codes are unavailable right now. Try again later.', 'stay'],
    whatsapp_unavailable: ['WhatsApp codes are unavailable right now, so no code can be sent to the phone. Try again later.', 'stay'],
    wrong_or_expired_code: ['That code is wrong or has expired. Check it, or send a new code.', 'stay']
  },
  code: {
    unknown: ['The workspace is unavailable, so it is not known whether a code was sent. If no code arrives within a minute, try again.', 'stay'],
    too_many_requests: [ctx => accountSignInLimit(ctx.retryAt), 'stay'],
    network: ['Could not reach the workspace, so it is not known whether a code was sent. Check your connection. If no code arrives within a minute, try again.', 'stay']
  },
  check: {
    unknown: ['The workspace is unavailable, so it is not known whether the code was accepted. Try again. If it is refused, send a new code.', 'stay'],
    network: ['Could not reach the workspace, so it is not known whether the code was accepted. Check your connection and try again. If it is refused, send a new code.', 'stay']
  },
  start: {
    invalid_contact: [ctx => ctx.kind === 'phone' ? 'Enter a valid phone number (04… or starting with +).' : 'Enter a valid email address.', 'stay'],
    same_contact: [ctx => 'That is the ' + accountRecoveryWord(ctx.kind) + ' you are replacing. Enter a different ' + accountRecoveryWord(ctx.kind) + '.', 'stay'],
    too_many_requests: [() => 'You can start three requests a day, counting ones that failed or were cancelled. Try again after ' + accountRecoveryWhen(Math.floor(Date.now() / accountRecoveryDay) * accountRecoveryDay + accountRecoveryDay) + '.', 'stay'],
    recovery_code_required: ['The code you entered was used up or has timed out (a code lasts 15 minutes). Send a new code to go on.', 'send'],
    request_cancelled: ['The request was cancelled while it was being set up, and your code was used up. Send a new code to start again.', 'send'],
    // The server keeps the code when nothing can have been sent, else it asks for a new one at the next try (recovery_code_required).
    email_unavailable: ['Email is unavailable right now, so the request was not started. Try again later. If your code is no longer good by then, you will be asked for a new one.', 'stay'],
    request_open: ['You already have a replacement request open.', 'read'],
    unknown: ['We could not confirm whether the request started.', 'read'],
    network: ['Could not reach the workspace. Check your connection. We could not confirm whether the request started.', 'read']
  },
  newCode: {
    unknown: ['The workspace is unavailable, so it is not known whether a code was sent. If no code arrives within a minute, try again.', 'stay'],
    too_many_requests: [ctx => accountSignInLimit(ctx.retryAt), 'stay'],
    no_open_request: [accountRecoveryClosed, 'closed'],
    too_early: [ctx => 'It is not time yet. This request can be completed from ' + (ctx.open ? accountRecoveryWhen(ctx.open.readyAt) : 'later') + '.', 'wait'],
    recovery_code_required: [ctx => 'The check on your ' + accountRecoveryWord(ctx.rest) + ' has timed out (it lasts 15 minutes). Send a new code to it to go on.', 'send'],
    network: ['Could not reach the workspace, so it is not known whether a code was sent. Check your connection. If no code arrives within a minute, try again.', 'stay']
  },
  complete: {
    invalid_request: [ctx => 'Enter the 6-digit code from the new ' + accountRecoveryWord(ctx.kind) + '.', 'stay'],
    wrong_or_expired_code: [ctx => 'That code is wrong or has expired. Check it, or send a new code to the new ' + accountRecoveryWord(ctx.kind) + '.', 'stay'],
    contact_unavailable: [ctx => 'The new ' + accountRecoveryWord(ctx.kind) + ' cannot be used for this request. Cancel the request and start again with a different ' + accountRecoveryWord(ctx.kind) + '.', 'stay'],
    no_open_request: [accountRecoveryClosed, 'closed'],
    too_early: [ctx => 'It is not time yet. This request can be completed from ' + (ctx.open ? accountRecoveryWhen(ctx.open.readyAt) : 'later') + '.', 'wait'],
    recovery_code_required: [ctx => 'The check on your ' + accountRecoveryWord(ctx.rest) + ' has timed out (it lasts 15 minutes). Send a new code to it to go on.', 'send'],
    unknown: ['The workspace is unavailable. We could not confirm whether the replacement was completed.', 'stay'],
    network: ['Could not reach the workspace. Check your connection. We could not confirm whether the replacement was completed.', 'stay']
  },
  cancel: {
    no_open_request: [accountRecoveryClosed, 'closed'],
    unknown: ['The workspace is unavailable. We could not confirm whether the request was cancelled.', 'stay'],
    network: ['Could not reach the workspace. Check your connection. We could not confirm whether the request was cancelled.', 'stay'],
    other: ['The request could not be cancelled. Try again in a moment.', 'stay']
  },
  adminCancel: {
    check_required: ['The extra check was not completed. Nothing changed.', 'stay'],
    own_request: ['That is your own request. Cancel it from your home page.', 'stay'],
    not_found: ['That member could not be found. Refresh the member list.', 'stay'],
    no_open_request: ['That request is no longer open. The list has been refreshed.', 'stay'],
    forbidden: ['Only Admins can cancel a contact replacement.', 'stay'],
    unknown: ['We could not confirm whether the request was cancelled. Refresh the member list before you try again.', 'stay'],
    network: ['We could not confirm whether the request was cancelled. Check your connection, then refresh the member list before you try again.', 'stay'],
    other: ['The request could not be cancelled. Try again in a moment.', 'stay']
  }
};
function accountRecoveryAnswer(stage, status, error, ctx = {}) {
  const key = status === 0 ? 'network' : typeof error === 'string' ? error : '';
  const find = name => [accountRecoveryTable[stage], accountRecoveryTable.common].map(table => table && Object.hasOwn(table, name) ? table[name] : null).find(Boolean);
  const [text, then] = (status && accountSignInUnknown(status, key) && Object.hasOwn(accountRecoveryTable, stage) && accountRecoveryTable[stage].unknown) || find(key) || find('other');
  return {text: typeof text === 'function' ? text(ctx) : text, then};
}

// ---- state ----
let accountRecoveryOpen = null;   // the request the server last showed this person: {kind, value, startedAt, readyAt, expiresAt}, or null
let accountRecoveryFlow = null;   // the steps being walked: {mode: start|complete, lost, step, rev, busy, notice, until, stop}
let accountRecoveryNote = null;   // a plain message kept until OK: {text, where: banner|start, focus, announce}
let accountRecoveryRev = 0;
let accountRecoveryTimer = 0;
let accountRecoveryEnding = false; // Complete or Cancel is on its way: the two never overlap
let accountRecoveryHold = null;   // {readyAt, until}: the server said too_early, so this request waits until `until` on this device's clock
let accountRecoveryTries = 0;     // reads made after the 7 days ended that did not say the request is over
let accountRecoveryWrites = 0;    // goes up around each request that may change something: a read begun before it is out of date
let accountRecoveryAskAgain = false; // a request ended while the page was offline: read again once it is back
let accountRecoveryPerson = 0;    // goes up when everything is forgotten: an answer asked for before that is dropped

// ---- helpers ----
function accountRecoveryNode(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) if (value !== false && value != null) node.setAttribute(name, value === true ? '' : value);
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return node;
}
function accountRecoveryAdmin() { return typeof currentAdmin === 'function' && currentAdmin(); }
function accountRecoveryOnline() { return navigator.onLine !== false; }
// Both contacts verified, or null.
function accountRecoveryContacts() {
  const find = kind => accountSignInContactsNow().find(c => c.kind === kind && c.verified);
  const phone = find('phone'), email = find('email');
  return phone && email ? {phone, email} : null;
}
// The app's usual time: the community's zone and the format the other screens use, with the zone named.
function accountRecoveryWhen(value) {
  const at = typeof value === 'number' ? value : Date.parse(value);
  if (Number.isNaN(at)) return '';
  const zone = typeof fieldCommunityInfo === 'object' ? fieldCommunityInfo.timeZone : 'Australia/Melbourne';
  const text = typeof fieldCommunityWhen === 'function' ? fieldCommunityWhen(at) : new Intl.DateTimeFormat('en-AU', {timeZone: zone, dateStyle: 'medium', timeStyle: 'short'}).format(at);
  return text + ' ' + zone;
}
function accountRecoveryClean(recovery) {
  if (!recovery || typeof recovery !== 'object' || (recovery.kind !== 'phone' && recovery.kind !== 'email') || typeof recovery.value !== 'string') return null;
  const {kind, value, startedAt, readyAt, expiresAt} = recovery;
  return Number.isNaN(Date.parse(readyAt)) || Number.isNaN(Date.parse(expiresAt)) ? null : {kind, value, startedAt, readyAt, expiresAt};
}
function accountRecoveryContext(flow) {
  const kind = flow?.lost || accountRecoveryOpen?.kind || 'phone';
  return {kind, rest: accountRecoveryOther(kind), open: accountRecoveryOpen};
}
async function accountRecoveryCall(action, body, method = 'POST') {
  if (method !== 'GET') accountRecoveryWrites++;
  try {
    const response = await accountSignInRequest(accountRecoveryPath + action, {method, credentials: 'same-origin', cache: 'no-store',
      headers: method === 'POST' ? {'Content-Type': 'application/json'} : {}, body: method === 'POST' ? JSON.stringify(body || {}) : undefined});
    let result = {};
    try { result = await response.json(); } catch (err) { if (response.ok) throw err; } // an answer cut short says as little as none
    return {status: response.status, ok: response.ok, body: result && typeof result === 'object' ? result : {}, at: Date.parse(response.headers.get('Date') || '')};
  } catch { return {status: 0, ok: false, body: {}}; } finally { if (method !== 'GET') accountRecoveryWrites++; }
}

// Replaces what is in `host` only when its signature changes; keeps keyboard focus on the same control (by data-recovery-key).
function accountRecoveryRedraw(host, sig, build) {
  if (host.dataset.sig === sig) return false;
  const active = document.activeElement;
  const key = active && host.contains(active) ? active.getAttribute('data-recovery-key') : null;
  host.replaceChildren(...build());
  host.dataset.sig = sig;
  if (key) (host.querySelector('[data-recovery-key="' + key + '"]') || host.querySelector('[tabindex="-1"]'))?.focus({preventScroll: true});
  return true;
}
function accountRecoveryFocus(selector) { document.querySelector(selector)?.focus({preventScroll: false}); }
function accountRecoverySay(text) { const node = document.querySelector('[data-recovery-status]'); if (node) node.textContent = text; }

// ---- painting ----
function accountRecoveryPaint() {
  const start = document.querySelector('[data-account-recovery-start]'), banner = document.querySelector('[data-account-recovery-banner]');
  const allowed = accountRecoveryAdmin() && accountRecoveryOnline(), contacts = allowed ? accountRecoveryContacts() : null;
  const flow = accountRecoveryFlow;
  if (flow && !(allowed && (flow.mode === 'start' ? contacts && !accountRecoveryOpen : accountRecoveryOpen))) accountRecoveryLeave();
  if (start) accountRecoveryPaintStart(start, allowed, contacts);
  if (banner) accountRecoveryPaintBanner(banner, allowed);
  const note = accountRecoveryNote;
  if (note && document.getElementById('account-recovery-note')) {
    if (note.focus) { note.focus = false; accountRecoveryFocus('#account-recovery-note'); }
    const live = document.querySelector('[data-account-recovery-live]');
    if (note.announce && document.activeElement?.id === 'account-recovery-note') note.announce = false; // focus landed on it, which reads it out
    if (note.announce && live) { note.announce = false; live.textContent = note.text; }
  }
  accountRecoverySchedule();
}

function accountRecoveryNoteNode(note) {
  return accountRecoveryNode('section', {class: 'card recovery-box'},
    accountRecoveryNode('p', {id: 'account-recovery-note', class: 'recovery-note', tabindex: '-1'}, note.text),
    accountRecoveryNode('div', {class: 'actions'}, accountRecoveryNode('button', {type: 'button', 'data-recovery-dismiss': '', 'data-recovery-key': 'dismiss'}, 'OK')));
}

function accountRecoveryPaintStart(host, allowed, contacts) {
  const note = accountRecoveryNote?.where === 'start' ? accountRecoveryNote : null;
  const flow = accountRecoveryFlow?.mode === 'start' ? accountRecoveryFlow : null;
  let sig = 'none', build = () => [];
  if (allowed && accountRecoveryOpen) {
    sig = 'pointer';
    build = () => [accountRecoveryNode('p', {}, 'You have an open request to replace a contact. Complete or cancel it in the box at the top of this page.')];
  } else if (allowed && contacts) {
    if (flow) { sig = 'flow:' + flow.rev; build = () => accountRecoveryFlowNodes(flow); }
    else {
      sig = 'idle:' + JSON.stringify([contacts.phone.value, contacts.email.value, note?.text || '']);
      build = () => [accountRecoveryNode('div', {class: 'recovery-box'},
        note ? accountRecoveryNode('p', {id: 'account-recovery-note', class: 'recovery-note', tabindex: '-1'}, note.text) : null,
        accountRecoveryNode('h3', {}, 'Lost a phone or email?'),
        accountRecoveryNode('p', {}, 'If you can no longer use one of your two contacts, you can replace it using the other one.'),
        accountRecoveryNode('ul', {class: 'recovery-list'}, ['phone', 'email'].map(kind => {
          const shown = accountRecoveryShowValue(kind, contacts[kind].value);
          return accountRecoveryNode('li', {}, accountRecoveryNode('span', {}, (kind === 'phone' ? 'Phone ' : 'Email ') + shown),
            accountRecoveryNode('button', {type: 'button', 'data-recovery-lost': kind, 'data-recovery-key': 'lost-' + kind, 'aria-label': 'I have lost this contact: ' + kind + ' ' + shown}, 'I have lost this contact'));
        })))];
    }
  }
  if (accountRecoveryRedraw(host, sig, build) && flow) accountRecoveryCountdown(flow);
}

function accountRecoveryPaintBanner(host, allowed) {
  const note = accountRecoveryNote?.where === 'banner' ? accountRecoveryNote : null;
  const open = accountRecoveryOpen, flow = accountRecoveryFlow?.mode === 'complete' ? accountRecoveryFlow : null;
  const ready = open ? Date.now() >= accountRecoveryReadyMs(open) : false;
  const sig = !allowed || (!note && !open) ? 'none' : JSON.stringify([note?.text || '', open, ready, flow?.rev || 0]);
  const redrawn = accountRecoveryRedraw(host, sig, () => sig === 'none' ? [] : [note ? accountRecoveryNoteNode(note) : null, open ? accountRecoveryOpenNode(open, ready, flow) : null].filter(Boolean));
  if (redrawn && flow) accountRecoveryCountdown(flow);
}

// When Complete is offered, on this device's clock: the server's time, or later if the server has said too_early.
function accountRecoveryReadyMs(open) {
  const ready = Date.parse(open.readyAt), hold = accountRecoveryHold;
  return hold?.readyAt === open.readyAt ? Math.max(ready, hold.until) : ready;
}
function accountRecoveryOpenNode(open, ready, flow) {
  const word = accountRecoveryWord(open.kind), shown = accountRecoveryShowValue(open.kind, open.value);
  const stage = ready ? 'You can complete it now. It stays open until ' + accountRecoveryWhen(open.expiresAt) + '.'
    : 'Nothing has changed yet. You can complete it from ' + accountRecoveryWhen(open.readyAt) + '.';
  const card = accountRecoveryNode('section', {class: 'card feature recovery-box', 'aria-labelledby': 'account-recovery-open-heading', 'data-recovery-card': ''},
    accountRecoveryNode('h2', {id: 'account-recovery-open-heading', tabindex: '-1'}, 'Contact replacement in progress'),
    accountRecoveryNode('p', {}, 'You asked to replace your lost ' + word + '.'),
    accountRecoveryNode('dl', {class: 'account-data'},
      accountRecoveryNode('dt', {}, 'New ' + word), accountRecoveryNode('dd', {}, shown),
      accountRecoveryNode('dt', {}, 'Started'), accountRecoveryNode('dd', {}, accountRecoveryWhen(open.startedAt)),
      accountRecoveryNode('dt', {}, 'Can be completed from'), accountRecoveryNode('dd', {}, accountRecoveryWhen(open.readyAt)),
      accountRecoveryNode('dt', {}, 'Open until'), accountRecoveryNode('dd', {}, accountRecoveryWhen(open.expiresAt))),
    accountRecoveryNode('p', {}, stage),
    accountRecoveryNode('p', {}, 'Another Admin can cancel this request, and so can anyone who enters a code sent to the lost ' + word + '.'));
  if (flow) { card.append(...accountRecoveryFlowNodes(flow)); }
  else {
    card.append(accountRecoveryNode('p', {class: 'message', role: 'status', 'data-recovery-status': ''}),
      accountRecoveryNode('div', {class: 'actions'},
        ready ? accountRecoveryNode('button', {type: 'button', class: 'primary', 'data-recovery-complete': '', 'data-recovery-key': 'complete', 'aria-label': 'Complete replacement of your lost ' + open.kind}, 'Complete replacement') : null,
        accountRecoveryNode('button', {type: 'button', 'data-recovery-cancel-request': '', 'data-recovery-key': 'cancel-request', 'aria-label': 'Cancel the request to replace your lost ' + open.kind}, 'Cancel the request')));
  }
  if (flow) card.append(accountRecoveryNode('div', {class: 'actions'}, accountRecoveryNode('button', {type: 'button', 'data-recovery-cancel-request': '', 'data-recovery-key': 'cancel-request', 'aria-label': 'Cancel the request to replace your lost ' + open.kind}, 'Cancel the request')));
  return card;
}

// ---- the steps ----
function accountRecoveryFlowNodes(flow) {
  const kind = flow.lost, rest = accountRecoveryOther(kind);
  const shownOf = which => { const c = accountSignInContactsNow().find(x => x.kind === which); return c ? accountRecoveryShowValue(which, c.value) : ''; };
  const remaining = shownOf(rest), lostShown = shownOf(kind);
  const open = accountRecoveryOpen, newWord = accountRecoveryWord(kind), newShown = open ? accountRecoveryShowValue(open.kind, open.value) : '';
  const leave = accountRecoveryNode('button', {type: 'button', 'data-recovery-leave': '', 'data-recovery-key': 'leave'}, flow.mode === 'start' ? 'Cancel' : 'Not now');
  const status = accountRecoveryNode('p', {class: 'message', role: 'status', 'data-recovery-status': ''});
  const notice = flow.notice ? accountRecoveryNode('p', {id: 'account-recovery-notice', class: 'recovery-note', tabindex: '-1'}, flow.notice) : null;
  const heading = text => accountRecoveryNode('h3', {id: 'account-recovery-step', tabindex: '-1'}, text);
  const sendButton = accountRecoveryNode('button', {type: 'button', class: 'primary', 'data-recovery-send': '', 'data-recovery-key': 'send', 'aria-label': 'Send code to my ' + rest + ' ' + remaining}, 'Send code to my ' + rest);
  const resend = accountRecoveryNode('p', {class: 'signin-more'}, accountRecoveryNode('span', {'data-recovery-note': ''}), ' ',
    accountRecoveryNode('button', {type: 'button', class: 'quiet', 'data-recovery-resend': '', 'data-recovery-key': 'resend'}, 'Send code again'));
  const codeForm = (kindOfForm, labelText, introId, intro, submitText) => accountRecoveryNode('form', {'data-recovery-form': kindOfForm},
    accountRecoveryNode('p', {id: introId}, intro),
    accountRecoveryNode('label', {}, labelText, accountRecoveryNode('input', {name: 'code', required: true, maxlength: '12', pattern: '[0-9 ]*', inputmode: 'numeric', autocomplete: 'one-time-code', 'aria-describedby': introId, 'data-recovery-key': 'code'})),
    accountRecoveryNode('div', {class: 'actions'}, accountRecoveryNode('button', {type: 'submit', class: 'primary', 'data-recovery-key': 'submit'}, submitText), leave), status, resend);
  if (flow.step === 'explain') {
    const lostPhone = kind === 'phone';
    return [accountRecoveryNode('div', {class: 'recovery-box'}, notice, heading('Replace your lost ' + accountRecoveryWord(kind)),
      accountRecoveryNode('p', {}, 'You are about to replace the ' + accountRecoveryWord(kind) + ' you can no longer use.'),
      accountRecoveryNode('ul', {class: 'recovery-facts'},
        accountRecoveryNode('li', {}, 'Nothing changes straight away. After you start, there is a wait of 24 hours. After that you have 7 days to finish.'),
        accountRecoveryNode('li', {}, lostPhone ? 'We email the other Admins, and your email address (' + remaining + '). No message goes to a phone.'
          : 'We email the other Admins and the lost email address (' + lostShown + '). No message goes to your phone.'),
        accountRecoveryNode('li', {}, 'Any other Admin can cancel the request. So can anyone who enters a code sent to the lost ' + accountRecoveryWord(kind) + ', for example by signing in with it.'),
        accountRecoveryNode('li', {}, 'When you finish, you are signed out on all your other devices.'),
        accountRecoveryNode('li', {}, 'You can start three requests a day, counting ones that failed or were cancelled.'),
        accountRecoveryNode('li', {}, 'You need your ' + accountRecoveryWord(rest) + ' now, for a code. Later you need the new ' + newWord + ', which also gets a code.')),
      status, accountRecoveryNode('div', {class: 'actions'}, sendButton, leave))];
  }
  if (flow.step === 'send') {
    const complete = flow.mode === 'complete';
    return [accountRecoveryNode('div', {class: 'recovery-box'}, notice, heading(complete ? 'Complete the replacement' : 'Send a new code'),
      accountRecoveryNode('p', {}, complete
        ? 'We will ask for two codes. First we send one to your remaining ' + accountRecoveryWord(rest) + ' (' + remaining + '). After you enter it, we send one to the new ' + newWord + ' (' + newShown + '). Finish both within 15 minutes of entering the first.'
        : 'To go on we need a new code from your ' + accountRecoveryWord(rest) + ' (' + remaining + ').'),
      status, accountRecoveryNode('div', {class: 'actions'}, sendButton, leave))];
  }
  if (flow.step === 'code') {
    return [accountRecoveryNode('div', {class: 'recovery-box'}, notice, heading('Enter the code from your ' + accountRecoveryWord(rest)),
      codeForm('check', '6-digit code', 'account-recovery-intro', 'We are sending a code to your ' + accountRecoveryWord(rest) + ' (' + remaining + '). It can take a minute. If it does not arrive, use Send code again when it is ready.', 'Check code'))];
  }
  if (flow.step === 'new') {
    const phone = kind === 'phone';
    return [accountRecoveryNode('div', {class: 'recovery-box'}, notice, heading('Enter the new ' + newWord),
      accountRecoveryNode('form', {'data-recovery-form': 'start'},
        accountRecoveryNode('p', {id: 'account-recovery-intro'}, 'Your code was accepted. Now enter the new ' + newWord + '. Start the request within 15 minutes of entering the code.'),
        accountRecoveryNode('label', {}, 'New ' + newWord, accountRecoveryNode('input', {name: 'value', required: true, maxlength: '300', type: phone ? 'tel' : 'email', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'account-recovery-intro account-recovery-hint', 'data-recovery-key': 'value'})),
        accountRecoveryNode('small', {id: 'account-recovery-hint'}, phone ? 'Australian mobiles start with 04. Other countries start with +.' : 'A different email address from the one you lost.'),
        accountRecoveryNode('div', {class: 'actions'}, accountRecoveryNode('button', {type: 'submit', class: 'primary', 'data-recovery-key': 'submit'}, 'Start replacement'), leave), status))];
  }
  // newcode: the code sent to the new contact
  return [accountRecoveryNode('div', {class: 'recovery-box'}, notice, heading('Enter the code from the new ' + newWord),
    codeForm('complete', '6-digit code from the new ' + newWord, 'account-recovery-intro',
      accountRecoveryCodeText[flow.sent](newWord + ' (' + newShown + ')'), 'Complete replacement'))];
}

// What is known about the code for the new contact, said in place: the field and what was typed in it stay.
function accountRecoverySent(flow, sent) {
  flow.sent = sent;
  const open = accountRecoveryOpen;
  if (flow.step === 'newcode' && open) document.getElementById('account-recovery-intro')?.replaceChildren(accountRecoveryCodeText[sent](accountRecoveryWord(open.kind) + ' (' + accountRecoveryShowValue(open.kind, open.value) + ')'));
}
// Shows `step`, with an optional plain message above it (known when the step is drawn, so it takes focus).
function accountRecoveryStep(flow, step, notice = '') {
  flow.step = step; flow.notice = notice; flow.rev = ++accountRecoveryRev;
  accountRecoveryPaint();
  accountRecoveryFocus(notice ? '#account-recovery-notice' : step === 'code' || step === 'newcode' ? '[data-recovery-form] [name=code]' : step === 'new' ? '[data-recovery-form] [name=value]' : '#account-recovery-step');
}
function accountRecoveryLeave() {
  accountRecoveryFlow?.stop?.();
  accountRecoveryFlow = null;
}
function accountRecoveryBegin(mode, lost) {
  if (accountRecoveryFlow?.busy) return;
  accountRecoveryLeave();
  accountRecoveryNote = accountRecoveryNote?.where === 'banner' ? accountRecoveryNote : null;
  accountRecoveryFlow = {mode, lost, step: mode === 'start' ? 'explain' : 'send', rev: 0, busy: false, notice: '', sent: 'asking', until: 0, stop: () => {}};
  accountRecoveryStep(accountRecoveryFlow, accountRecoveryFlow.step);
}
// One minute between codes, as the server's own limit: Send code again waits, then works.
function accountRecoveryCountdown(flow) {
  flow.stop();
  const note = document.querySelector('[data-recovery-note]'), button = document.querySelector('[data-recovery-resend]');
  const left = Math.ceil((flow.until - Date.now()) / 1000);
  if (!note || !button || left <= 0) return;
  flow.stop = accountSignInCountdown(note, button, left);
}
function accountRecoveryField(flow) {
  return document.querySelector(flow.step === 'new' ? '[data-recovery-form] [name=value]' : flow.step === 'code' || flow.step === 'newcode' ? '[data-recovery-form] [name=code]' : '[data-recovery-send]');
}
function accountRecoverySignedOut() {
  accountSignInEnd(accountSignInTexts.sign_in_required);
}
// What the person sees when a request ended or cannot go on. Their own action: focus the plain text. Otherwise it is announced once.
function accountRecoveryTell(where, text, {focus = true} = {}) {
  accountRecoveryLeave();
  accountRecoveryNote = {text, where, focus, announce: !focus};
  accountRecoveryPaint();
}
// A server answer that was not what was hoped for. back() is the focus keeper made before the request.
async function accountRecoveryFail(stage, flow, reply, back, restore = () => {}) {
  const answer = accountRecoveryAnswer(stage, reply.status, reply.body.error, {...accountRecoveryContext(flow), retryAt: reply.body.retryAt});
  if (answer.then === 'signin') { accountRecoverySignedOut(); return; }
  if (answer.then === 'send') { accountRecoveryStep(flow, 'send', answer.text); return; }
  if (answer.then === 'ended') { accountRecoveryTell('start', answer.text); return; }
  if (answer.then === 'closed') { accountRecoveryOpen = null; accountRecoveryTell('banner', answer.text); accountSignInFillContacts(false, true); return; }
  if (answer.then === 'wait') {
    // This device's clock is ahead of the server's: wait as long as the server still has to, and read the request again.
    const open = accountRecoveryOpen, left = open ? Date.parse(open.readyAt) - reply.at : NaN;
    if (open) accountRecoveryHold = {readyAt: open.readyAt, until: Date.now() + (Number.isNaN(left) ? accountRecoveryHoldMs : Math.max(left, 1000))};
    accountRecoveryTell('banner', answer.text);
    accountRecoveryReload();
    return;
  }
  if (answer.then === 'read') { await accountRecoveryReadBack(flow, answer.text, back); return; }
  accountRecoverySay(answer.text);
  restore();
  if (stage === 'complete' && accountSignInUnknown(reply.status, reply.body.error)) accountRecoveryReload(); // it may have happened
  back(accountRecoveryField(flow) || document.querySelector('[data-recovery-key="cancel-request"]'));
}
// An answer to a Start or Complete whose steps were left meanwhile (the page went offline): the same person is still told.
function accountRecoveryLeft(stage, reply, flow) {
  const answer = accountRecoveryAnswer(stage, reply.status, reply.body.error, {...accountRecoveryContext(flow), retryAt: reply.body.retryAt});
  if (answer.then === 'signin') { accountRecoverySignedOut(); return; }
  if (!accountRecoveryFlow) accountRecoveryTell(stage === 'start' ? 'start' : 'banner', answer.text, {focus: false});
  if (accountRecoveryOnline()) accountRecoveryReload(); else accountRecoveryAskAgain = true;
}
// The outcome of a start was not seen: ask the server what it decided.
async function accountRecoveryReadBack(flow, base, back) {
  const person = accountRecoveryPerson;
  const reply = await accountRecoveryCall('', null, 'GET');
  if (accountRecoveryPerson !== person) return;
  const open = reply.ok ? accountRecoveryClean(reply.body.recovery) : null;
  if (accountRecoveryFlow !== flow && !open) { if (reply.status !== 401) accountRecoveryLeft('start', {status: 0, body: {}}, flow); return; }
  if (open) { accountRecoveryOpen = open; accountRecoveryTell('banner', base + ' The request did start. It is shown below.'); return; }
  if (reply.status === 401) { accountRecoverySignedOut(); return; }
  accountRecoveryStep(flow, 'send', base + (reply.ok ? ' No request is open, and your code may have been used up. Send a new code to try again.' : ' Check My account before you try again.'));
}

// Sends a code to the remaining contact.
async function accountRecoverySend(button) {
  const flow = accountRecoveryFlow;
  if (!flow || flow.busy || button.disabled) return;
  flow.busy = true; button.disabled = true;
  accountRecoverySay('');
  const back = focusKeeper();
  const reply = await accountRecoveryCall('/code', {kind: flow.lost});
  flow.busy = false;
  if (accountRecoveryFlow !== flow) return;
  if (reply.ok) { flow.until = Date.now() + accountRecoveryResendMs; accountRecoveryStep(flow, 'code'); return; }
  await accountRecoveryFail('code', flow, reply, back, () => { button.disabled = false; });
}

// Sends a code again, to wherever the current step is waiting for one.
async function accountRecoveryResend(button) {
  const flow = accountRecoveryFlow;
  if (!flow || flow.busy || button.disabled) return;
  flow.busy = true; button.disabled = true;
  accountRecoverySay('');
  const back = focusKeeper();
  const toNew = flow.step === 'newcode';
  const reply = await accountRecoveryCall(toNew ? '/new-code' : '/code', toNew ? {} : {kind: flow.lost});
  flow.busy = false;
  if (accountRecoveryFlow !== flow) return;
  if (reply.ok) {
    flow.until = Date.now() + accountRecoveryResendMs;
    if (toNew) accountRecoverySent(flow, 'sent');
    accountRecoveryCountdown(flow);
    accountRecoverySay('We are sending a new code.');
    back(accountRecoveryField(flow));
    return;
  }
  if (toNew && flow.sent !== 'sent') accountRecoverySent(flow, accountRecoveryRefusedCode(reply)); // an earlier code may still be on its way
  await accountRecoveryFail(toNew ? 'newCode' : 'code', flow, reply, back, () => { button.disabled = false; });
}

// The code on the remaining contact.
async function accountRecoveryCheck(form) {
  const flow = accountRecoveryFlow, field = form.elements.code, button = form.querySelector('[type=submit]'), code = field.value.trim();
  if (!flow || flow.busy || !code || button.disabled) return;
  flow.busy = true; button.disabled = true;
  accountRecoverySay('');
  const back = focusKeeper();
  const reply = await accountRecoveryCall('/check', {code});
  flow.busy = false;
  if (accountRecoveryFlow !== flow) return;
  if (field.isConnected) field.value = '';
  if (!reply.ok) { await accountRecoveryFail('check', flow, reply, back, () => { button.disabled = false; }); return; }
  if (flow.mode === 'start') { flow.until = 0; accountRecoveryStep(flow, 'new'); return; }
  // Completing: the code for the new contact is asked for at once; the 15 minutes are running.
  flow.until = 0; flow.sent = 'asking';
  accountRecoveryStep(flow, 'newcode');
  await accountRecoveryAskNew(flow);
}
// A code that was not sent: the server said so ('refused'), or nobody knows ('unknown').
function accountRecoveryRefusedCode(reply) {
  return reply.status > 0 && (reply.status < 500 || ['email_unavailable', 'whatsapp_unavailable', 'sign_in_unavailable'].includes(reply.body.error)) ? 'refused' : 'unknown';
}
async function accountRecoveryAskNew(flow) {
  flow.busy = true;
  accountRecoverySay('Sending the code…');
  const back = focusKeeper();
  const reply = await accountRecoveryCall('/new-code', {});
  flow.busy = false;
  if (accountRecoveryFlow !== flow) return;
  if (reply.ok) { flow.until = Date.now() + accountRecoveryResendMs; accountRecoverySent(flow, 'sent'); accountRecoveryCountdown(flow); accountRecoverySay(''); return; }
  accountRecoverySent(flow, accountRecoveryRefusedCode(reply));
  await accountRecoveryFail('newCode', flow, reply, back);
}

// Starts the request with the new contact. The server waits for the email provider, so this can take several seconds.
async function accountRecoveryStart(form) {
  const flow = accountRecoveryFlow, button = form.querySelector('[type=submit]'), value = form.elements.value.value.trim();
  if (!flow || flow.busy || !value || button.disabled) return;
  flow.busy = true; button.disabled = true;
  accountRecoverySay('Starting the request. This can take a few seconds.');
  const back = focusKeeper(), person = accountRecoveryPerson;
  const reply = await accountRecoveryCall('', {kind: flow.lost, value});
  flow.busy = false;
  if (accountRecoveryPerson !== person) return;
  const open = reply.status === 201 ? accountRecoveryClean(reply.body.recovery) : null;
  if (open) {
    accountRecoveryOpen = open;
    accountRecoveryLeave();
    accountRecoveryNote = null;
    accountRecoveryPaint();
    back(document.getElementById('account-recovery-open-heading'));
    return;
  }
  if (accountRecoveryFlow !== flow) { accountRecoveryLeft('start', reply.ok ? {status: 0, body: {}} : reply, flow); return; }
  await accountRecoveryFail('start', flow, reply.ok ? {status: 0, body: {}} : reply, back, () => { button.disabled = false; });
}

// The code on the new contact, and the replacement.
async function accountRecoveryComplete(form) {
  const flow = accountRecoveryFlow, field = form.elements.code, button = form.querySelector('[type=submit]'), code = field.value.trim();
  if (accountRecoveryEnding && !flow?.busy) { accountRecoverySay('The request is being cancelled. Wait for the answer.'); return; }
  if (!flow || flow.busy || accountRecoveryEnding || !code || button.disabled) return;
  const person = accountRecoveryPerson;
  flow.busy = true; button.disabled = true; accountRecoveryEnding = true;
  accountRecoverySay('');
  const back = focusKeeper();
  const reply = await accountRecoveryCall('/complete', {code});
  flow.busy = false;
  if (accountRecoveryPerson !== person) return;
  accountRecoveryEnding = false;
  if (field.isConnected) field.value = '';
  if (!reply.ok || reply.body.completed !== true) {
    if (reply.ok) Object.assign(reply, {status: 0, ok: false});
    if (accountRecoveryFlow !== flow) { accountRecoveryLeft('complete', reply, flow); return; }
    await accountRecoveryFail('complete', flow, reply, back, () => { button.disabled = false; });
    return;
  }
  const done = accountRecoveryOpen;
  accountRecoveryLeave();
  accountRecoveryOpen = null;
  accountSignInForgetContacts(true);   // the old contact must not stay on screen while the list is read again
  accountRecoveryNote = {where: 'banner', focus: true, announce: false,
    text: 'Your ' + accountRecoveryWord(done?.kind || flow.lost) + ' was replaced' + (done ? ' with ' + accountRecoveryShowValue(done.kind, done.value) : '') + '. Your other devices were signed out; this one stays signed in.'};
  if (!accountRecoveryOnline()) { accountRecoveryAskAgain = true; accountRecoveryPaint(); return; }
  // The page is read again so My account shows the new contact; the note appears with it and takes focus, or by itself if that takes long.
  const slow = setTimeout(accountRecoveryPaint, 3000);
  await loadSession();
  clearTimeout(slow);
  accountRecoveryPaint();
}

// The member cancels without a code.
async function accountRecoveryCancelRequest(button) {
  if (button.disabled) return;
  if (accountRecoveryEnding) { accountRecoverySay('The replacement is being completed. Wait for the answer before you cancel.'); return; }
  button.disabled = true; accountRecoveryEnding = true;
  const flow = accountRecoveryFlow, person = accountRecoveryPerson, back = focusKeeper();
  const reply = await accountRecoveryCall('/cancel', {});
  if (accountRecoveryPerson !== person) return;
  accountRecoveryEnding = false;
  if (reply.ok || (reply.status === 409 && reply.body.error === 'no_open_request')) {
    accountRecoveryOpen = null;
    accountRecoveryTell('banner', reply.ok ? 'The request was cancelled. Nothing about your contacts was changed.' : accountRecoveryClosed);
    if (!reply.ok) accountSignInFillContacts(false, true); // it may have been completed in another tab
    return;
  }
  const answer = accountRecoveryAnswer('cancel', reply.status, reply.body.error, accountRecoveryContext(flow));
  if (answer.then === 'signin') { accountRecoverySignedOut(); return; }
  if (answer.then === 'ended') { accountRecoveryTell('start', answer.text); return; }
  accountRecoverySay(answer.text);
  button.disabled = false;
  back(button);
  if (accountSignInUnknown(reply.status, reply.body.error)) accountRecoveryReload(); // it may have happened
}

// ---- what the session says ----
// Called with each read of the session. A request that was open and is not any more is said, without saying who ended it.
function accountRecoverySeen(recovery) {
  const before = accountRecoveryOpen, next = accountRecoveryClean(recovery);
  if (JSON.stringify(before) === JSON.stringify(next)) return;
  accountRecoveryOpen = next;
  accountRecoveryTries = 0;
  if (before && !next) {
    accountRecoveryTell('banner', 'The request to replace your lost ' + accountRecoveryWord(before.kind) + ' is no longer open. It was cancelled or completed, or it ran out of time. Check My account for your current contacts.', {focus: false});
    accountSignInFillContacts(false, true); // it may have been completed
    return;
  }
  accountRecoveryPaint();
}
async function accountRecoveryReload() {
  const person = accountRecoveryPerson, writes = accountRecoveryWrites;
  const reply = await accountRecoveryCall('', null, 'GET');
  if (accountRecoveryPerson !== person || accountRecoveryWrites !== writes) return;
  if (reply.ok) accountRecoverySeen(reply.body.recovery);
  else if (reply.status === 401 && typeof loadSession === 'function') loadSession(true);
}
// Repaint when the wait ends, and look again when the 7 days do. A look that does not say the request is over is repeated, later each time (5 minutes at most).
function accountRecoverySchedule() {
  clearTimeout(accountRecoveryTimer);
  const open = accountRecoveryOpen;
  if (!open || !document.querySelector('[data-account-recovery-banner]')) return;
  const now = Date.now(), ready = accountRecoveryReadyMs(open), end = Date.parse(open.expiresAt);
  const next = now < ready && ready < end ? ready : now < end ? end : now + (accountRecoveryTries ? Math.min(5000 * 2 ** (accountRecoveryTries - 1), 5 * 60 * 1000) : 0);
  accountRecoveryTimer = setTimeout(async () => {
    if (Date.now() < end) { accountRecoveryPaint(); return; }
    accountRecoveryTries++;
    await accountRecoveryReload();
    if (accountRecoveryOpen === open) accountRecoverySchedule();
  }, Math.min(next - now + 50, 2 ** 31 - 1));
}
// Everything is forgotten when the session is over or the person changes.
function accountRecoveryForget() {
  accountRecoveryPerson++;
  accountRecoveryEnding = false;
  accountRecoveryHold = null;
  accountRecoveryTries = 0;
  accountRecoveryAskAgain = false;
  clearTimeout(accountRecoveryTimer);
  accountRecoveryLeave();
  accountRecoveryOpen = null;
  accountRecoveryNote = null;
  accountSignInForgetContacts();
}

// ---- the member list (another Admin's open request) ----
function accountRecoveryMemberLine(m) {
  if (!m.recovery) return '';
  return '<span class="status recovery-flag">Contact replacement open (lost ' + e(m.recovery.kind) + '). Can be completed from ' + e(accountRecoveryWhen(m.recovery.readyAt)) + '. Open until ' + e(accountRecoveryWhen(m.recovery.expiresAt)) + '.' +
    (m.id === account.id ? ' This is your own request: manage it at the top of your home page.' : '') + '</span>';
}
function accountRecoveryMemberButton(m, label) {
  return m.recovery && m.id !== account.id ? '<button class="danger" data-recovery-cancel-member aria-label="Cancel contact replacement for ' + e(label) + '">Cancel contact replacement</button>' : '';
}
async function accountRecoveryCancelMember(button) {
  const row = button.closest('[data-member-id]');
  if (!row || button.disabled) return;
  const id = row.dataset.memberId, m = members.find(x => x.id === id), label = m ? (m.name || m.email || 'this member') : 'this member', person = accountRecoveryPerson;
  const back = focusKeeper();
  for (const control of row.querySelectorAll('button,select')) control.disabled = true;
  let text = '';
  try {
    await api('members/' + encodeURIComponent(id) + '/recovery/cancel', {method: 'POST', body: '{}', limit: accountSignInTimeoutMs});
    text = 'The contact replacement for ' + label + ' was cancelled.';
  } catch (err) {
    const answer = accountRecoveryAnswer('adminCancel', err.status ? err.status : 0, err.message);
    if (accountRecoveryPerson !== person) return;
    if (err.status === 401) { await loadSession(); return; }
    text = answer.text;
  }
  if (accountRecoveryPerson !== person) return;
  await loadMembers();
  if (accountRecoveryPerson !== person) return;
  notice(text);
  for (const control of row.querySelectorAll('button,select')) control.disabled = false;
  memberFocus(id, 'data-recovery-cancel-member', back);
}

// ---- events ----
main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-recovery-lost')) { accountRecoveryBegin('start', button.dataset.recoveryLost); }
  else if (button.hasAttribute('data-recovery-send')) accountRecoverySend(button);
  else if (button.hasAttribute('data-recovery-resend')) accountRecoveryResend(button);
  else if (button.hasAttribute('data-recovery-leave')) {
    const flow = accountRecoveryFlow;
    if (flow?.busy) { accountRecoverySay('Wait for the answer. It takes a few seconds at most, or half a minute if the connection is lost.'); return; }
    accountRecoveryLeave();
    accountRecoveryPaint();
    accountRecoveryFocus(flow?.mode === 'start' ? '[data-recovery-key="lost-' + flow.lost + '"]' : '[data-recovery-key="complete"]');
  } else if (button.hasAttribute('data-recovery-complete')) { if (accountRecoveryOpen) accountRecoveryBegin('complete', accountRecoveryOpen.kind); }
  else if (button.hasAttribute('data-recovery-cancel-request')) accountRecoveryCancelRequest(button);
  else if (button.hasAttribute('data-recovery-dismiss')) {
    accountRecoveryNote = null;
    accountRecoveryPaint();
    accountRecoveryFocus(accountRecoveryOpen ? '#account-recovery-open-heading' : 'main h1');
  } else if (button.hasAttribute('data-recovery-cancel-member')) accountRecoveryCancelMember(button);
});
main.addEventListener('submit', event => {
  const form = event.target.closest('[data-recovery-form]');
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.recoveryForm;
  if (kind === 'check') accountRecoveryCheck(form);
  else if (kind === 'start') accountRecoveryStart(form);
  else if (kind === 'complete') accountRecoveryComplete(form);
});
// Offline, none of this is offered; back online it returns.
window.addEventListener('offline', () => accountRecoveryPaint());
window.addEventListener('online', () => {
  accountRecoveryPaint();
  if (accountRecoveryAskAgain) { accountRecoveryAskAgain = false; accountRecoveryReload(); accountSignInFillContacts(false, true); }
});
