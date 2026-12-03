// Sign-in contacts and hashing. Every top-level name here starts with "auth"
// because scripts/build.mjs concatenates the Worker modules into one scope.
// FIELD_AUTH_SECRET keys the HMACs directly and, through HKDF, the AES-GCM
// sealing of queued WhatsApp codes. Nothing here logs or returns a secret.
const authSecretMin = 32;
const authSealInfo = 'mt-auth-seal-v1';
const authSealSalt = 'mitzvah-tank-sign-in';
const authSealPattern = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
const authEmailLocal = /^[^\s<>@,;:"()[\]\\\x00-\x1f\x7f]+$/;
const authEmailDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

// Ready only if long enough and not reused as any other token, secret or key the Worker is
// configured with (any env value whose name says TOKEN, SECRET, KEY or PASSWORD).
const authOtherSecretName = /TOKEN|SECRET|KEY|PASSWORD/i;
export function authSecretReady(env) {
  if (typeof env?.FIELD_AUTH_SECRET !== 'string' || env.FIELD_AUTH_SECRET.length < authSecretMin) return false;
  for (const name of Object.keys(env)) {
    if (name !== 'FIELD_AUTH_SECRET' && authOtherSecretName.test(name) && env[name] === env.FIELD_AUTH_SECRET) return false;
  }
  return true;
}

// Returns {kind:'phone'|'email', value} in the one stored form, or null.
// Phones are digits only: 04xx xxx xxx becomes 614xxxxxxxx; 61... is accepted
// bare; every other country needs a leading "+". 8 to 15 digits after normalising.
export function authContact(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  const text = value.trim();
  if (text.includes('@')) return authEmail(text);
  return authPhone(text);
}

function authEmail(text) {
  const email = text.toLowerCase();
  if (email.length > 254) return null;
  const at = email.indexOf('@');
  const local = email.slice(0, at), domain = email.slice(at + 1);
  if (local.length < 1 || local.length > 64 || domain.includes('@')) return null;
  if (!authEmailLocal.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  if (!authEmailDomain.test(domain)) return null;
  return {kind: 'email', value: email};
}

function authPhone(text) {
  const plus = text.startsWith('+');
  const body = (plus ? text.slice(1) : text).replace(/[\s().-]/g, '');
  if (!/^[0-9]+$/.test(body)) return null;
  let digits = body;
  if (!plus) {
    // Without "+", only the two Australian forms are accepted, so a mistyped
    // foreign number can never become a code sent to a stranger.
    if (/^04[0-9]{8}$/.test(digits)) digits = '61' + digits.slice(1);
    else if (/^610[0-9]{9}$/.test(digits)) digits = '61' + digits.slice(3);
    else if (!/^61[1-9][0-9]{8}$/.test(digits)) return null;
  } else if (digits.startsWith('0')) return null;
  else if (/^610[0-9]{9}$/.test(digits)) digits = '61' + digits.slice(3);
  if (digits.length < 8 || digits.length > 15) return null;
  return {kind: 'phone', value: digits};
}

function authBytes(text) { return new TextEncoder().encode(text); }

function authB64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function authUnb64(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// HMAC-SHA-256 (lowercase hex) of purpose + "\n" + value under FIELD_AUTH_SECRET.
// The purpose keeps one use of the key from standing in for another.
export async function authMac(env, purpose, value) {
  if (!authSecretReady(env)) throw new Error('auth_secret_missing');
  if (typeof purpose !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(purpose) || typeof value !== 'string') throw new Error('auth_mac_input');
  const key = await crypto.subtle.importKey('raw', authBytes(env.FIELD_AUTH_SECRET), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, authBytes(purpose + '\n' + value)));
  return Array.from(sig, b => b.toString(16).padStart(2, '0')).join('');
}

async function authSealKey(env, usage) {
  if (!authSecretReady(env)) throw new Error('auth_secret_missing');
  const base = await crypto.subtle.importKey('raw', authBytes(env.FIELD_AUTH_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt: authBytes(authSealSalt), info: authBytes(authSealInfo)},
    base, {name: 'AES-GCM', length: 256}, false, [usage]);
}

// AES-GCM with a fresh random 96-bit IV on every call. Output: v1.<iv>.<ciphertext+tag>.
export async function authSeal(env, text) {
  if (typeof text !== 'string') throw new Error('auth_seal_input');
  const key = await authSealKey(env, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: authBytes(authSealInfo)}, key, authBytes(text)));
  return 'v1.' + authB64(iv) + '.' + authB64(sealed);
}

// Rejects (never returns garbage) for any value that was altered, truncated,
// sealed under another secret, or not produced by authSeal.
export async function authOpen(env, sealed) {
  if (typeof sealed !== 'string' || !authSealPattern.test(sealed)) throw new Error('auth_open_failed');
  const [, iv, body] = sealed.split('.');
  const key = await authSealKey(env, 'decrypt');
  try {
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: authUnb64(iv), additionalData: authBytes(authSealInfo)}, key, authUnb64(body));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('auth_open_failed');
  }
}

// ---- Code challenges and sessions -------------------------------------------------
// Routes: POST /api/auth/start | verify | sign-out | sign-out-everywhere. Identity here
// comes only from the session cookie, never from a platform identity header.
const authSessionCookie = '__Host-mt_session';
const authChallengeCookie = '__Host-mt_challenge';
const authCookieFlags = '; Path=/; Secure; HttpOnly; SameSite=Lax';
const authCodeMs = 10 * 60 * 1000;
const authResendMs = 60 * 1000;
const authHourMs = 60 * 60 * 1000;
const authDayMs = 24 * authHourMs;
const authIdleMs = 30 * authDayMs;
const authTotalMs = 90 * authDayMs;
const authLiveMax = 3, authHourMax = 5, authDayMax = 10, authAddressHourMax = 30;
const authSiteHourMax = 60, authSiteDayMax = 300, authSiteEmailDayMax = 90;
const authEmailTimeoutMs = 10000;
// True while no Admin has ever existed: no active admin row and no row marked owner_bootstrap
// (the marker stays through demotion and revocation; see members.mjs).
const authNoAdminEver = "NOT EXISTS (SELECT 1 FROM account_members WHERE owner_bootstrap=1 OR role='admin')";
const authTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const authChallengePattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

function authCookieValue(request, name) {
  const raw = request.headers.get('Cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// Constant-time comparison of two strings (MACs, hashes).
function authEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = authBytes(a), y = authBytes(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Six digits by rejection sampling: 4294 * 10^6 is the largest multiple of 10^6 below 2^32.
function authRandomCode() {
  const word = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(word);
    if (word[0] < 4294000000) return String(word[0] % 1000000).padStart(6, '0');
  }
}

function authRandomToken() { return authB64(crypto.getRandomValues(new Uint8Array(32))); }

async function authSha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', authBytes(text)));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

function authCookie(name, value, maxAge) {
  return name + '=' + value + '; Max-Age=' + maxAge + authCookieFlags;
}

function authReply(body, status, cookies = []) {
  const response = json(body, status);
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}

// The one normalised address in FIELD_INITIAL_ADMIN_EMAIL, or null when unset or not an email.
function authInitialAdmin(env) {
  const contact = typeof env?.FIELD_INITIAL_ADMIN_EMAIL === 'string' ? authContact(env.FIELD_INITIAL_ADMIN_EMAIL) : null;
  return contact?.kind === 'email' ? contact.value : null;
}

function authEmailReady(env) {
  return typeof env?.FIELD_EMAIL_API_KEY === 'string' && env.FIELD_EMAIL_API_KEY.length > 0 &&
    typeof env?.FIELD_EMAIL_FROM === 'string' && env.FIELD_EMAIL_FROM.length > 0;
}

// Resend over global fetch, 10 s limit. The key is read from env and never logged. Resolves true
// only when the provider accepted the message; every failure (setting, network, timeout, status)
// is false, so no error text, which could carry the address or the key, ever travels.
export async function authSendEmail(env, to, code, challengeId) {
  if (!authEmailReady(env)) return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), authEmailTimeoutMs);
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      signal: abort.signal,
      headers: {'Authorization': 'Bearer ' + env.FIELD_EMAIL_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'mt-signin-' + challengeId},
      body: JSON.stringify({
        from: env.FIELD_EMAIL_FROM,
        to: [to],
        subject: 'Your Mitzvah Tank sign-in code',
        text: 'Your sign-in code is ' + code + '. It works for 10 minutes. If you did not ask for it, ignore this email.'
      })
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Delivery of one code. Email is sent here. A phone code is queued for the relay inside the start
// batch (authJobStatement), so nothing is sent here and the code is neither stored nor logged. Failures are
// swallowed on purpose: an error message could carry the key or the code.
export async function authDeliver(env, contact, code, challengeId) {
  try {
    if (contact?.kind === 'email') await authSendEmail(env, contact.value, code, challengeId);
  } catch {
    // intentionally silent
  }
}

// cf-connecting-ip only (forwarded headers are client-controlled). IPv6 is cut to its /64 and
// written canonically, IPv4-mapped IPv6 equals IPv4. Returns null when the header is absent.
function authAddressKey(request) {
  const raw = request.headers.get('cf-connecting-ip');
  if (!raw || !raw.trim()) return null;
  let text = raw.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = list => list.length === 4 && list.every(n => /^[0-9]{1,3}$/.test(n) && Number(n) < 256) ? '4:' + list.map(Number).join('.') : null;
  if (!text.includes(':')) return v4(text.split('.')) || 'x:' + text.slice(0, 100);
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail) {
    const octets = tail[1].split('.').map(Number);
    if (octets.some(n => n > 255)) return 'x:' + text.slice(0, 100);
    text = text.slice(0, -tail[1].length) + ((octets[0] << 8) | octets[1]).toString(16) + ':' + ((octets[2] << 8) | octets[3]).toString(16);
  }
  const halves = text.split('::');
  if (halves.length > 2) return 'x:' + text.slice(0, 100);
  const part = x => x === '' ? [] : x.split(':');
  const head = part(halves[0]), back = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - back.length;
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(fill, 0)).fill('0'), ...back] : head;
  if (groups.length !== 8 || !groups.every(g => /^[0-9a-f]{1,4}$/.test(g))) return 'x:' + text.slice(0, 100);
  const numbers = groups.map(g => parseInt(g, 16));
  if (numbers.slice(0, 5).every(n => n === 0) && numbers[5] === 0xffff) return '4:' + [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join('.');
  return '6:' + numbers.slice(0, 4).map(n => n.toString(16)).join(':');
}

async function authBody(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return {status: 415};
  const body = await readJSON(request);
  const value = body.value;
  return value && typeof value === 'object' && !Array.isArray(value) ? {value} : {status: 400};
}

export async function authRequest(request, env, ctx) {
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  const handlers = {'start': authStart, 'verify': authVerify, 'sign-out': authSignOut, 'sign-out-everywhere': authSignOutEverywhere,
    'check/start': authCheckStart, 'check/verify': authCheckVerify, 'contact-link/start': authLinkStart, 'contact-link/redeem': authLinkRedeem, 'options': authOptions};
  const action = path.slice('/api/auth/'.length);
  if (!path.startsWith('/api/auth/') || !Object.hasOwn(handlers, action)) return json({error: 'not_found'}, 404);
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (crossOrigin(request)) return json({error: 'origin_mismatch'}, 403);
  try {
    return await handlers[action](request, env, ctx);
  } catch {
    return json({error: 'sign_in_unavailable'}, 503);
  }
}

// Who a code is for, as SQL giving member_id, invite_id and boot (all NULL/0 for an unknown contact:
// nothing is delivered and nothing can be claimed). `tokenHash` is the hash of the invite or contact link.
function authKnownSql(q, d) {
  const isContact = () => 'c.kind=' + q(d.contact.kind) + ' AND c.value=' + q(d.contact.value);
  const member = sql => '(' + sql + ') AS member_id, NULL AS invite_id, 0 AS boot';
  const held = 'SELECT c.member_id FROM account_contacts c JOIN account_members m ON m.id=c.member_id WHERE ';
  if (d.purpose === 'invite') {
    return 'NULL AS member_id, (SELECT id FROM crew_invites WHERE token_hash=' + q(d.tokenHash) + " AND status='pending' AND expires_at>" + q(new Date(d.now).toISOString()) +
      ' AND ' + (d.contact.kind === 'email' ? 'email' : 'phone') + '=' + q(d.contact.value) + ') AS invite_id, 0 AS boot';
  }
  // Replacing a lost contact: the Admin's remaining contact (both must be verified), then the new one.
  if (d.purpose === 'recovery') return member(held + 'c.member_id=' + q(d.memberId) + ' AND ' + isContact() + ' AND c.verified_at IS NOT NULL AND ' + authAdminSql(q, d.memberId) +
    ' AND (SELECT count(*) FROM account_contacts b WHERE b.member_id=c.member_id AND b.verified_at IS NOT NULL)=2');
  if (d.purpose === 'recovery_new') return member('SELECT r.member_id FROM account_recoveries r WHERE r.member_id=' + q(d.memberId) + ' AND r.kind=' + q(d.contact.kind) + ' AND r.new_value=' + q(d.contact.value) +
    ' AND ' + authRecoveryRipe(q, d.now) + ' AND ' + authAdminSql(q, d.memberId) + ' AND ' + authFreeSql(q, d.contact, d.memberId));
  // The member's own verified contact.
  if (d.purpose === 'check') return member(held + 'c.member_id=' + q(d.memberId) + ' AND ' + isContact() + " AND c.verified_at IS NOT NULL AND m.status='active'");
  // My account: a contact no one else holds.
  if (d.purpose === 'contact' && d.sessionId) return member("SELECT m.id FROM account_members m WHERE m.status='active' AND m.id=" + q(d.memberId) + ' AND ' + authFreeSql(q, d.contact, d.memberId));
  // A contact link: exactly the unverified contact it was made for.
  if (d.purpose === 'contact') return member(held + "m.status='active' AND c.verified_at IS NULL AND " + isContact() + ' AND c.link_hash=' + q(d.tokenHash) + ' AND c.link_expires_at>' + q(d.now));
  // Sign-in. `boot` is 1 only for FIELD_INITIAL_ADMIN_EMAIL while no Admin has ever existed (the
  // owner_bootstrap marker, or any admin row) and no member holds that address. It is the same statement
  // for every contact; only the bound flag differs.
  return '(' + held + isContact() + " AND c.verified_at IS NOT NULL AND m.status='active') AS member_id, NULL AS invite_id, " +
    'CASE WHEN ' + q(d.initial ? 1 : 0) + '=1 AND ' + authNoAdminEver + ' AND NOT EXISTS (SELECT 1 FROM account_contacts WHERE kind=' + q(d.contact.kind) + ' AND value=' + q(d.contact.value) + ') AND NOT EXISTS (SELECT 1 FROM account_members WHERE lower(email)=' + q(d.contact.value) + ') THEN 1 ELSE 0 END AS boot';
}

// The member's own limits for one contact, as a condition on their own recorded requests ('member:' scope): none in the last
// 60 s, fewer than three in the last ten minutes (the life of a code), and under the hour and day caps.
function authOwnOk(q, d) {
  const scope = 'member:' + d.memberMac;
  const since = ms => "(SELECT COALESCE(SUM(count),0) FROM account_send_counts WHERE scope=" + q(scope) + " AND window='minute' AND bucket>" + q(d.now - ms) + ')';
  const total = (window, bucket) => '(SELECT COALESCE((SELECT count FROM account_send_counts WHERE scope=' + q(scope) + ' AND window=' + q(window) + ' AND bucket=' + q(bucket) + '),0))';
  // The address limit does not depend on the contact, but a request it refuses is not one of the member's own: it is not recorded.
  const address = () => d.addressMac ? ' AND (SELECT COALESCE((SELECT count FROM account_send_counts WHERE scope=' + q('addr:' + d.addressMac) + " AND window='hour' AND bucket=" + q(d.hourBucket) + '),0))<' + q(authAddressHourMax) : '';
  return since(authResendMs) + '=0 AND ' + since(authCodeMs) + '<' + q(authLiveMax) + ' AND ' + total('hour', d.hourBucket) + '<' + q(authHourMax) + ' AND ' + total('day', d.dayBucket) + '<' + q(authDayMax) + address();
}

// One batch (one transaction) holds every limit check and write, so concurrent requests
// cannot both slip under a limit. The challenge row is inserted only if the rolling 60 s,
// three-live, per-hour and per-day limits all pass; counters move only if it was inserted,
// and the site counters only if a delivery was reserved (a known contact, under the site caps).
// Known and unknown contacts run the same statements, differing only in bound values.
// A signed-in member's own-contact request is the exception to "only if inserted": it is recorded under the member's own
// 'member:' scope whenever their own limits and the address limit pass, even if the shared limits then make no challenge.
function authStartStatements(env, d) {
  const params = [];
  const q = value => { params.push(value); return '?'; };
  const count = (scope, window, bucket) =>
    '(SELECT COALESCE((SELECT count FROM account_send_counts WHERE scope=' + q(scope) + ' AND window=' + q(window) + ' AND bucket=' + q(bucket) + '),0))';
  const known = authKnownSql(q, d);
  const email = d.contact.kind === 'email';
  const insert = 'WITH k AS (SELECT ' + known + ') INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,invite_id,browser_mac,code_mac,created_at,expires_at,session_id,deliver) SELECT ' +
    [q(d.id), q(d.purpose), q(d.contact.kind), q(d.contactMac)].join(',') + ',k.member_id,k.invite_id,' + [q(d.browserMac), q(d.codeMac), q(d.now), q(d.now + authCodeMs), q(d.sessionId ?? null)].join(',') +
    ',CASE WHEN (k.member_id IS NOT NULL OR k.invite_id IS NOT NULL OR k.boot=1) AND ' +
    count('site:all', 'hour', d.hourBucket) + '<' + q(authSiteHourMax) +
    ' AND ' + count('site:all', 'day', d.dayBucket) + '<' + q(authSiteDayMax) +
    (email ? ' AND ' + count('site:email', 'day', d.dayBucket) + '<' + q(authSiteEmailDayMax) : '') + ' THEN 1 ELSE 0 END FROM k WHERE ' +
    'NOT EXISTS (SELECT 1 FROM account_challenges WHERE contact_mac=' + q(d.contactMac) + ' AND created_at>' + q(d.now - authResendMs) + ') AND ' +
    '(SELECT count(*) FROM account_challenges WHERE contact_mac=' + q(d.contactMac) + ' AND expires_at>' + q(d.now) + ' AND used_at IS NULL)<' + q(authLiveMax) + ' AND ' +
    count('contact:' + d.contactMac, 'hour', d.hourBucket) + '<' + q(authHourMax) + ' AND ' + count('contact:' + d.contactMac, 'day', d.dayBucket) + '<' + q(authDayMax) +
    (d.addressMac ? ' AND ' + count('addr:' + d.addressMac, 'hour', d.hourBucket) + '<' + q(authAddressHourMax) : '') +
    (d.memberMac ? ' AND ' + authOwnOk(q, d) : '') +
    ' RETURNING id,member_id,invite_id,deliver';
  const statements = [env.DB.prepare(insert).bind(...params)];
  const bump = (scope, window, bucket, lifetime, onlyDelivered) =>
    env.DB.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT ?,?,?,1,?,? WHERE EXISTS (SELECT 1 FROM account_challenges WHERE id=?' +
      (onlyDelivered ? ' AND deliver=1' : '') + ') ON CONFLICT(scope,window,bucket) DO UPDATE SET count=count+1,updated_at=excluded.updated_at')
      .bind(scope, window, bucket, d.now, bucket + lifetime + authHourMs, d.id);
  statements.push(bump('contact:' + d.contactMac, 'hour', d.hourBucket, authHourMs, false), bump('contact:' + d.contactMac, 'day', d.dayBucket, authDayMs, false));
  // This member's own request for this contact is recorded whenever their own limits let it through, whether or not the shared
  // limits then let a challenge be made: what they are told depends on their own requests alone. A 'minute' row per request
  // (its time is the bucket) serves the 60 second and three-live rules. The hour and day counters follow it, each only if the
  // statement just before it changed a row (changes()), so they move exactly when the request was recorded.
  if (d.memberMac) {
    const own = 'member:' + d.memberMac;
    const ownParams = [];
    const oq = value => { ownParams.push(value); return '?'; };
    statements.push(env.DB.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT " + [oq(own), "'minute'", oq(d.now), '1', oq(d.now), oq(d.now + authCodeMs)].join(',') + ' WHERE ' + authOwnOk(oq, d)).bind(...ownParams));
    const marked = (window, bucket, lifetime) => env.DB.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT ?,?,?,1,?,? WHERE changes()>0 ON CONFLICT(scope,window,bucket) DO UPDATE SET count=count+1,updated_at=excluded.updated_at")
      .bind(own, window, bucket, d.now, bucket + lifetime + authHourMs);
    statements.push(marked('hour', d.hourBucket, authHourMs), marked('day', d.dayBucket, authDayMs));
  }
  // After the member's own rows: their check of the address limit must see the count the challenge insert saw.
  if (d.addressMac) statements.push(bump('addr:' + d.addressMac, 'hour', d.hourBucket, authHourMs, false));
  statements.push(bump('site:all', 'hour', d.hourBucket, authHourMs, true), bump('site:all', 'day', d.dayBucket, authDayMs, true));
  if (email) statements.push(bump('site:email', 'day', d.dayBucket, authDayMs, true));
  if (d.job) statements.push(authJobStatement(env, d.job, d.id));
  return statements;
}

// When a signed-in person's send is refused: the time to try again (ms), or null when no limit refuses it. It is read in the
// same batch, just before authStartStatements, from the same limits. An own verified contact (check, recovery) is judged by
// its own counts. A new contact value may be another person's, so its per-contact limits are judged only by codes this member
// asked for, counted per member and contact for the whole hour and day (the challenge rows are cleaned up long before):
// what its holder (or anyone else) did never changes the answer, and neither does whether it is held. The address
// and site limits do not depend on the contact. A send refused only by other people's use keeps the plain reply.
function authLimitStatement(env, d) {
  const params = [];
  const q = value => { params.push(value); return '?'; };
  const full = (scope, window, bucket, max, until) =>
    'CASE WHEN COALESCE((SELECT count FROM account_send_counts WHERE scope=' + q(scope) + ' AND window=' + q(window) + ' AND bucket=' + q(bucket) + '),0)>=' + q(max) + ' THEN ' + q(until) + ' ELSE 0 END';
  const mine = d.purpose === 'contact' || d.purpose === 'recovery_new';
  const rows = () => ' FROM account_challenges WHERE contact_mac=' + q(d.contactMac);
  const own = () => ' FROM account_send_counts WHERE scope=' + q('member:' + d.memberMac) + " AND window='minute'";
  const used = (window, bucket, max, until) => full((mine ? 'member:' + d.memberMac : 'contact:' + d.contactMac), window, bucket, max, until);
  const hourEnd = d.hourBucket + authHourMs, dayEnd = d.dayBucket + authDayMs;
  // A send stopped by a site limit still starts the 60 seconds.
  const site = end => Math.max(end, d.now + authResendMs);
  const times = [
    mine ? 'COALESCE((SELECT max(bucket)+' + q(authResendMs) + own() + ' AND bucket>' + q(d.now - authResendMs) + '),0)'
      : 'COALESCE((SELECT max(created_at)+' + q(authResendMs) + rows() + ' AND created_at>' + q(d.now - authResendMs) + '),0)',
    mine ? 'COALESCE((SELECT bucket+' + q(authCodeMs) + own() + ' AND bucket>' + q(d.now - authCodeMs) + ' ORDER BY bucket DESC LIMIT 1 OFFSET ' + q(authLiveMax - 1) + '),0)'
      : 'COALESCE((SELECT expires_at' + rows() + ' AND expires_at>' + q(d.now) + ' AND used_at IS NULL ORDER BY expires_at DESC LIMIT 1 OFFSET ' + q(authLiveMax - 1) + '),0)',
    used('hour', d.hourBucket, authHourMax, hourEnd), used('day', d.dayBucket, authDayMax, dayEnd),
    full('site:all', 'hour', d.hourBucket, authSiteHourMax, site(hourEnd)), full('site:all', 'day', d.dayBucket, authSiteDayMax, site(dayEnd))
  ];
  if (d.contact.kind === 'email') times.push(full('site:email', 'day', d.dayBucket, authSiteEmailDayMax, site(dayEnd)));
  if (d.addressMac) times.push(full('addr:' + d.addressMac, 'hour', d.hourBucket, authAddressHourMax, hourEnd));
  const sql = 'SELECT max(' + times.join(',') + ') AS retry_at';
  return env.DB.prepare(sql).bind(...params);
}

async function authStart(request, env, ctx) {
  if (!authSecretReady(env) || !env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const parsed = await authBody(request);
  if (!parsed.value) return json({error: parsed.status === 415 ? 'expected_json' : 'invalid_request'}, parsed.status);
  const {contact: rawContact, inviteToken} = parsed.value;
  if (inviteToken !== undefined && inviteToken !== null && (typeof inviteToken !== 'string' || inviteToken.length > 200)) return json({error: 'invalid_request'}, 400);
  const contact = authContact(rawContact);
  if (!contact) return json({error: 'invalid_contact'}, 400);
  const invited = typeof inviteToken === 'string';
  return authSendCode(request, env, ctx, {
    contact, purpose: invited ? 'invite' : 'signin',
    tokenHash: invited ? await authSha256Hex(inviteToken) : null,
    initial: !invited && contact.kind === 'email' && authInitialAdmin(env) === contact.value
  });
}

// The only way a code is sent: sign-in, invite, extra check, own contact, contact link and contact recovery. `d` is
// {contact, purpose} plus what authKnownSql needs for that purpose: tokenHash, memberId, sessionId, initial.
async function authSendCode(request, env, ctx, d) {
  const {contact} = d;
  // Settings and the relay's check-in, not the contact, decide this answer, so it tells nothing about
  // membership, the link or who holds the contact. It comes before any lookup or write.
  if (contact.kind === 'email' && !authEmailReady(env)) return json({error: 'email_unavailable'}, 503);
  if (contact.kind === 'phone' && !await authWhatsAppAvailable(env, Date.now())) return json({error: 'whatsapp_unavailable'}, 503);
  const now = Date.now();
  const id = crypto.randomUUID(), secret = authRandomToken(), code = authRandomCode();
  const address = authAddressKey(request);
  const send = {
    ...d, id, now,
    contactMac: await authMac(env, 'contact', contact.kind + ':' + contact.value),
    browserMac: await authMac(env, 'browser', secret),
    codeMac: await authMac(env, 'code', id + ':' + code),
    addressMac: address ? await authMac(env, 'address', address) : null,
    memberMac: d.sessionId && (d.purpose === 'contact' || d.purpose === 'recovery_new') ? await authMac(env, 'member', d.memberId + ':' + contact.kind + ':' + contact.value) : null,
    hourBucket: Math.floor(now / authHourMs) * authHourMs,
    dayBucket: Math.floor(now / authDayMs) * authDayMs,
    job: await authJobDraft(env, contact, id, code)
  };
  const signedIn = d.sessionId ? [authLimitStatement(env, send)] : [];
  const results = await env.DB.batch([...signedIn, ...authStartStatements(env, send)]);
  // Signed in: a refusal is said, with the time, and any challenge this browser holds is kept.
  const retryAt = signedIn.length ? results[0].results?.[0]?.retry_at : 0;
  if (retryAt) return authReply({error: 'too_many_requests', retryAt: new Date(retryAt).toISOString()}, 429);
  const saved = results[signedIn.length].results?.[0];
  // Refused by a limit: the same reply. A browser with no challenge cookie gets a decoy of the
  // same shape (it never matches a stored challenge); one that has a cookie keeps its live one.
  if (!saved) {
    // Anonymous: a browser that already holds a challenge keeps it (a double click must not replace a live one), so a refused send
    // shows as "no Set-Cookie" there: a known signal that someone asked for this contact recently. A signed-in own-contact request
    // (memberMac) always gets the decoy, so its reply looks exactly like an accepted one.
    const decoy = authCookieValue(request, authChallengeCookie) && !send.memberMac ? [] : [authCookie(authChallengeCookie, crypto.randomUUID() + '.' + authRandomToken(), authCodeMs / 1000)];
    return authReply({sent: true}, 202, decoy);
  }
  if (saved.deliver === 1) {
    // After the reply: a macrotask, so the reply is built and returned before any outbound work starts.
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(new Promise(resolve => setTimeout(resolve, 0)).then(() => authDeliver(env, contact, code, id)));
    else await authDeliver(env, contact, code, id);
  }
  return authReply({sent: true}, 202, [authCookie(authChallengeCookie, id + '.' + secret, authCodeMs / 1000)]);
}

async function authVerify(request, env) {
  if (!authSecretReady(env) || !env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const parsed = await authBody(request);
  if (!parsed.value || typeof parsed.value.code !== 'string' || parsed.value.code.length > 64) return json({error: 'invalid_request'}, parsed.status || 400);
  const wrong = () => json({error: 'wrong_or_expired_code'}, 401);
  const match = authChallengePattern.exec(authCookieValue(request, authChallengeCookie) || '');
  if (!match) return wrong();
  const [, id, secret] = match;
  const code = parsed.value.code.replace(/\s+/g, '');
  const now = Date.now();
  const [browserMac, codeMac, row] = await Promise.all([
    authMac(env, 'browser', secret), authMac(env, 'code', id + ':' + code),
    env.DB.prepare('SELECT browser_mac,code_mac,member_id,invite_id,purpose,deliver,contact_kind,contact_mac FROM account_challenges WHERE id=?').bind(id).first()
  ]);
  // A request that does not hold this browser's cookie cannot touch the challenge at all.
  if (!row || !authEqual(row.browser_mac, browserMac)) return wrong();
  const live = 'id=? AND used_at IS NULL AND verified_at IS NULL AND expires_at>? AND attempts<5';
  if (authEqual(row.code_mac, codeMac)) {
    if (!row.member_id && !row.invite_id && row.purpose === 'signin' && row.deliver === 1 && row.contact_kind === 'email') {
      const reply = await authClaimFirstAdmin(env, {id, now, browserMac, codeMac, contactMac: row.contact_mac});
      if (reply) return reply;
    }
    // Bind the code to the contact it was sent to: that contact must still be one of this member's
    // verified contacts, and not re-verified since the challenge was created (checked in the claim).
    let contactValue = '';
    if (row.member_id) {
      const owned = await env.DB.prepare('SELECT value FROM account_contacts WHERE member_id=? AND kind=? AND verified_at IS NOT NULL').bind(row.member_id, row.contact_kind).all();
      for (const own of owned.results || []) {
        if (authEqual(await authMac(env, 'contact', row.contact_kind + ':' + own.value), row.contact_mac)) contactValue = own.value;
      }
    }
    // One batch: the session is inserted only while the challenge is still live and its contact still
    // verified, then the conditional UPDATE claims it. Two simultaneous requests get one session.
    const token = authRandomToken();
    const [made, claim] = await env.DB.batch([authClaimSession(env, id, contactValue, await authSha256Hex(token), now), env.DB.prepare('UPDATE account_challenges SET used_at=CASE WHEN purpose=\'invite\' THEN NULL ELSE ? END,verified_at=? WHERE ' + live +
      " AND purpose IN ('signin','invite') AND (member_id IS NOT NULL OR invite_id IS NOT NULL)" +
      // An invite proof is recorded only while its invitation is still pending and unexpired, so it is refused here, not at redemption.
      " AND (invite_id IS NULL OR EXISTS (SELECT 1 FROM crew_invites i WHERE i.id=account_challenges.invite_id AND i.status='pending' AND i.expires_at>?))" +
      ' AND (member_id IS NULL OR EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=account_challenges.member_id AND k.kind=account_challenges.contact_kind AND k.value=? AND k.verified_at IS NOT NULL AND k.verified_at<=account_challenges.created_at)) RETURNING purpose,member_id')
      .bind(now, now, id, now, new Date(now).toISOString(), contactValue)]);
    const claimed = claim.results?.[0];
    if (claimed) {
      if (claimed.purpose === 'invite') return authReply({verified: true}, 200);
      if (!made.results?.length) return wrong();
      return authReply({signedIn: true}, 200, [authCookie(authSessionCookie, token, authTotalMs / 1000), authCookie(authChallengeCookie, '', 0)]);
    }
  }
  await env.DB.prepare('UPDATE account_challenges SET attempts=attempts+1 WHERE ' + live).bind(id, now).run();
  return wrong();
}

// First Admin. Only a delivered code, held by the browser that asked for it, for exactly the
// normalised FIELD_INITIAL_ADMIN_EMAIL (read again now), while no Admin has ever existed and no member
// holds that address. One batch (one transaction): the member, its verified contact, the used challenge
// and the session are all written or none are. Each statement is conditional on the one before, and
// the "no Admin ever" test is in the first, so two simultaneous claims make exactly one Admin.
// Returns a Response when the claim succeeded, else null (the caller answers like any wrong code).
async function authClaimFirstAdmin(env, c) {
  const email = authInitialAdmin(env);
  if (!email || !authEqual(await authMac(env, 'contact', 'email:' + email), c.contactMac)) return null;
  const memberId = crypto.randomUUID(), token = authRandomToken();
  const challenge = "EXISTS (SELECT 1 FROM account_challenges WHERE id=? AND purpose='signin' AND member_id IS NULL AND invite_id IS NULL AND deliver=1 AND contact_kind='email' AND contact_mac=? AND browser_mac=? AND code_mac=? AND used_at IS NULL AND verified_at IS NULL AND expires_at>? AND attempts<5)";
  const created = 'EXISTS (SELECT 1 FROM account_members WHERE id=? AND owner_bootstrap=1)';
  const batch = await env.DB.batch([
    env.DB.prepare("INSERT INTO account_members(id,subject,name,email,status,role,version,owner_bootstrap) SELECT ?,?,?,?,'active','admin',1,1 WHERE " + authNoAdminEver +
      ' AND NOT EXISTS (SELECT 1 FROM account_contacts WHERE kind=\'email\' AND value=?) AND NOT EXISTS (SELECT 1 FROM account_members WHERE lower(email)=?) AND ' + challenge + ' RETURNING id')
      .bind(memberId, 'member:' + memberId, email, email, email, email, c.id, c.contactMac, c.browserMac, c.codeMac, c.now),
    env.DB.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) SELECT ?,'email',?,?,? WHERE " + created).bind(memberId, email, c.now, c.now, memberId),
    env.DB.prepare('UPDATE account_challenges SET used_at=?,verified_at=? WHERE id=? AND used_at IS NULL AND ' + created + ' RETURNING id').bind(c.now, c.now, c.id, memberId),
    env.DB.prepare("INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) SELECT ?,?,?,?,?,?,?,'email' WHERE " + created + ' AND EXISTS (SELECT 1 FROM account_challenges WHERE id=? AND used_at=?) RETURNING id')
      .bind(crypto.randomUUID(), await authSha256Hex(token), memberId, c.now, c.now, c.now + authTotalMs, c.now, memberId, c.id, c.now)
  ]);
  if (!batch[3].results?.[0]) return null;
  return authReply({signedIn: true}, 200, [authCookie(authSessionCookie, token, authTotalMs / 1000), authCookie(authChallengeCookie, '', 0)]);
}

// Housekeeping, run by the jobs endpoint. Deletes only rows that are already dead, at most
// authCleanupMax per table per run, so a backlog (a whole day's counters expire together) drains
// over several runs and no one transaction grows without bound. Each table's batch is separate:
// one failing does not stop the others, and the run still rejects so the jobs report says failed.
// Code jobs go first, then the challenges of the very same capped set (no job outlives its
// challenge); sessions past their 90-day end or 30 idle days (the tests authSession applies);
// send counters whose window has closed. Contact replacements have their own job (authRecoveryTick).
// Members, contacts and invites are never touched.
const authCleanupMax = 1000;
export async function authCleanup(env) {
  const now = Date.now(), cap = authCleanupMax;
  const expired = 'SELECT id FROM account_challenges WHERE expires_at<=? ORDER BY rowid LIMIT ' + cap;
  const groups = [
    [env.DB.prepare('DELETE FROM account_code_jobs WHERE rowid IN (SELECT rowid FROM account_code_jobs WHERE expires_at<=? LIMIT ' + cap + ')').bind(now),
      env.DB.prepare('DELETE FROM account_code_jobs WHERE challenge_id IN (' + expired + ')').bind(now),
      env.DB.prepare('DELETE FROM account_challenges WHERE id IN (' + expired + ')').bind(now)],
    [env.DB.prepare('DELETE FROM account_sessions WHERE rowid IN (SELECT rowid FROM account_sessions WHERE expires_at<=? OR last_used_at<=? LIMIT ' + cap + ')').bind(now, now - authIdleMs)],
    [env.DB.prepare('DELETE FROM account_send_counts WHERE rowid IN (SELECT rowid FROM account_send_counts WHERE expires_at<=? LIMIT ' + cap + ')').bind(now)]
  ];
  let failed = false;
  for (const group of groups) {
    try { await env.DB.batch(group); } catch { failed = true; }
  }
  if (failed) throw new Error('auth_cleanup_failed');
}

// Inserts a session for an active member and returns the Set-Cookie value. checked_at is set
// only when the member has exactly one verified contact: with two, the sign-in code does not
// stand in for the separate check sent to the other contact.
export async function authCreateSession(env, memberId, signedInKind = null) {
  const token = authRandomToken(), now = Date.now();
  const saved = await env.DB.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) ' +
    'SELECT ?,?,m.id,?,?,?,CASE WHEN (SELECT count(*) FROM account_contacts WHERE member_id=m.id AND verified_at IS NOT NULL)=1 THEN ? END,? ' +
    "FROM account_members m WHERE m.id=? AND m.status='active' RETURNING id")
    .bind(crypto.randomUUID(), await authSha256Hex(token), now, now, now + authTotalMs, now, signedInKind, memberId).first();
  if (!saved) throw new Error('auth_member_inactive');
  return authCookie(authSessionCookie, token, authTotalMs / 1000);
}

// {memberId, sessionId, checkedAt} for a live session of an active member, else null.
// Dies at 30 days idle or 90 days in total; last_used_at moves at most hourly.
export async function authSession(request, env) {
  const token = authCookieValue(request, authSessionCookie);
  if (!token || !authTokenPattern.test(token) || !env?.DB) return null;
  const now = Date.now();
  const row = await env.DB.prepare('SELECT s.id,s.member_id,s.checked_at,s.checked_fallback,s.signed_in_kind,s.last_used_at FROM account_sessions s JOIN account_members m ON m.id=s.member_id ' +
    "WHERE s.token_hash=? AND s.expires_at>? AND s.last_used_at>? AND m.status='active'").bind(await authSha256Hex(token), now, now - authIdleMs).first();
  if (!row) return null;
  if (row.last_used_at <= now - authHourMs) {
    await env.DB.prepare('UPDATE account_sessions SET last_used_at=? WHERE id=? AND last_used_at<=?').bind(now, row.id, now - authHourMs).run();
  }
  return {memberId: row.member_id, sessionId: row.id, checkedAt: row.checked_at, checkedFallback: row.checked_fallback === 1, signedInKind: row.signed_in_kind};
}

const authClearSession = () => authCookie(authSessionCookie, '', 0);

async function authSignOut(request, env) {
  if (!env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const token = authCookieValue(request, authSessionCookie);
  if (token && authTokenPattern.test(token)) await env.DB.prepare('DELETE FROM account_sessions WHERE token_hash=?').bind(await authSha256Hex(token)).run();
  return authReply({signedOut: true}, 200, [authClearSession()]);
}

async function authSignOutEverywhere(request, env) {
  if (!env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const session = await authSession(request, env);
  if (!session) return json({error: 'sign_in_required'}, 401);
  await env.DB.prepare('DELETE FROM account_sessions WHERE member_id=?').bind(session.memberId).run();
  return authReply({signedOut: true}, 200, [authClearSession()]);
}

// ---- WhatsApp sign-in codes (queue for the relay) ------------------------------------
// FIELD_AUTH_ENABLE_WHATSAPP must be exactly 'true'. FIELD_AUTH_RELAY_TOKEN (claim-code only) must be
// 32+ characters and differ from FIELD_AUTH_SECRET and every other token, secret or key the Worker
// holds, or claim-code refuses and WhatsApp counts as unavailable.
const authHeartbeatFreshS = 60;
const authClaimTries = 10;

const authRelayTokenShape = /^[!-~]{32,512}$/;
export function authRelayReady(env) {
  const token = env?.FIELD_AUTH_RELAY_TOKEN;
  // The same shape authRelayAuthorized accepts from the relay (32 to 512 printable ASCII characters, no space), so a token
  // that makes WhatsApp available is always one the relay can present.
  if (typeof token !== 'string' || !authRelayTokenShape.test(token) || !authSecretReady(env)) return false;
  for (const name of Object.keys(env)) {
    if (name !== 'FIELD_AUTH_RELAY_TOKEN' && authOtherSecretName.test(name) && env[name] === token) return false;
  }
  return true;
}

// Constant time: both sides are hashed to equal length before the byte-wise comparison.
export async function authRelayAuthorized(request, env) {
  const bearer = /^Bearer (.*)$/.exec(request.headers.get('Authorization') || ''), provided = bearer && authRelayTokenShape.test(bearer[1]) ? bearer : null;
  if (!provided || !authRelayReady(env)) return false;
  const [left, right] = await Promise.all([authSha256Hex(env.FIELD_AUTH_RELAY_TOKEN), authSha256Hex(provided[1])]);
  return authEqual(left, right);
}

// The settings half of authWhatsAppAvailable: the switch and a usable code token.
export function authWhatsAppReady(env) {
  return env?.FIELD_AUTH_ENABLE_WHATSAPP === 'true' && authRelayReady(env);
}

// True only with the switch on, a usable code token, and a paired heartbeat that reports codes:true
// and is under 60 s old. Reads no member data.
export async function authWhatsAppAvailable(env, nowMs) {
  if (!authWhatsAppReady(env) || !env.DB) return false;
  const fresh = await env.DB.prepare("SELECT 1 AS ok FROM field_wa_heartbeat WHERE singleton=1 AND state='paired' AND codes=1 AND seen_at>?")
    .bind(Math.floor(nowMs / 1000) - authHeartbeatFreshS).first();
  return !!fresh;
}

// "WhatsApp is out", the one rule: the switch is off or its settings are invalid, or there has been no good check-in (paired,
// reporting codes) for ten minutes. Far longer than the 60 s for sending, so a missed check-in never counts. The SQL form is
// for use inside a claim.
const authOutageS = 10 * 60;
function authWhatsAppOutSql(q, env, nowMs) {
  if (!authWhatsAppReady(env)) return '1=1';
  const since = Math.floor(nowMs / 1000) - authOutageS;
  return "NOT EXISTS (SELECT 1 FROM field_wa_heartbeat WHERE singleton=1 AND (good_at>" + q(since) + " OR (state='paired' AND codes=1 AND seen_at>" + q(since) + ')))';
}
// A read that fails is not an outage.
async function authWhatsAppOut(env, nowMs) {
  try { return !!(await authSql(env, q => 'SELECT ' + authWhatsAppOutSql(q, env, nowMs) + ' AS gone').first())?.gone; } catch { return false; }
}

// POST /api/auth/options -> {whatsapp: boolean}. The same test the phone start uses; says nothing about members.
async function authOptions(request, env) {
  let whatsapp = false;
  try { whatsapp = await authWhatsAppAvailable(env, Date.now()); } catch { whatsapp = false; }
  return json({whatsapp}, 200);
}

// The phone and the code are sealed together with the job id, so a sealed value moved to another
// job fails to open as that job's. Done for every phone start, known or not, so the work is the same.
export async function authJobDraft(env, contact, challengeId, code) {
  if (contact?.kind !== 'phone') return null;
  const id = crypto.randomUUID();
  return {id, sealedPhone: await authSeal(env, id + ':' + contact.value), sealedCode: await authSeal(env, id + ':' + code)};
}

// Queued only if the challenge was marked deliver=1 (a known contact under the site caps); in the same
// batch as the counters, so counters and job stand or fall together.
export function authJobStatement(env, job, challengeId) {
  return env.DB.prepare("INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,status,created_at,expires_at) SELECT ?,id,?,?,'queued',created_at,expires_at FROM account_challenges WHERE id=? AND deliver=1")
    .bind(job.id, job.sealedPhone, job.sealedCode, challengeId);
}

async function authJobOpen(env, sealed, jobId) {
  const plain = await authOpen(env, sealed);
  if (!plain.startsWith(jobId + ':')) throw new Error('auth_open_failed');
  return plain.slice(jobId.length + 1);
}

const authJobErase = "UPDATE account_code_jobs SET status='expired',sealed_phone=NULL,sealed_code=NULL WHERE status='queued' AND ";

// Whether challenge `c` may still be delivered to the phone, per purpose; a purpose not listed never is.
// Sign-in and check: the phone is still a verified contact of the member, not re-verified since the
// challenge (the same binding as verify). Check and own contact: the session that asked is still live, so
// signing out stops delivery; the same for both codes of a contact replacement. Own contact: nobody else holds the phone. Contact link: the unverified
// contact with a live link, not replaced since the challenge. Invite challenges have no member; their invitation must still be pending and unexpired.
function authClaimRules(q, phone, now) {
  const own = () => "EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=c.member_id AND k.kind='phone' AND k.value=" + q(phone);
  const verified = () => own() + ' AND k.verified_at IS NOT NULL AND k.verified_at<=c.created_at)';
  const session = () => 'EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=c.session_id AND s.member_id=c.member_id AND s.expires_at>' + q(now) + ' AND s.last_used_at>' + q(now - authIdleMs) + ')';
  const free = () => "NOT EXISTS (SELECT 1 FROM account_contacts k WHERE k.kind='phone' AND k.value=" + q(phone) + ' AND k.member_id<>c.member_id)';
  const link = () => own() + ' AND k.verified_at IS NULL AND k.created_at<=c.created_at AND k.link_hash IS NOT NULL AND k.link_expires_at>' + q(now) + ')';
  const active = "EXISTS (SELECT 1 FROM account_members m WHERE m.id=c.member_id AND m.status='active')";
  // An invite challenge: the invitation it was made for is still pending and unexpired (checked now, as at verify and redeem).
  const invite = "(c.purpose='invite' AND c.member_id IS NULL AND EXISTS (SELECT 1 FROM crew_invites i WHERE i.id=c.invite_id AND i.status='pending' AND i.expires_at>" + q(new Date(now).toISOString()) + '))';
  return '(' + invite + ' OR (' + active + ' AND (' + [
    "(c.purpose='signin' AND " + verified() + ')',
    "(c.purpose='check' AND " + verified() + ' AND ' + session() + ')',
    "(c.purpose='contact' AND c.session_id IS NOT NULL AND " + session() + ' AND ' + free() + ')',
    "(c.purpose='contact' AND c.session_id IS NULL AND " + link() + ')',
    "(c.purpose='recovery' AND " + verified() + ' AND ' + session() + ')',
    "(c.purpose='recovery_new' AND " + session() + ' AND ' + free() + " AND EXISTS (SELECT 1 FROM account_members a WHERE a.id=c.member_id AND a.role='admin')" +
      " AND EXISTS (SELECT 1 FROM account_recoveries r WHERE r.member_id=c.member_id AND r.kind='phone' AND r.new_value=" + q(phone) + ' AND ' + authRecoveryRipe(q, now) + '))'
  ].join(' OR ') + ')))';
}

// Hands the relay the oldest deliverable code, at most once. The single conditional UPDATE both
// claims and erases the sealed values; it succeeds only for an unexpired job whose challenge is
// unused, unverified and under five attempts, and only while authClaimRules still holds for its
// purpose. Anything that fails is erased, so a relay outage never delivers a stale code.
export async function authClaimCode(env, nowMs) {
  if (env?.FIELD_AUTH_ENABLE_WHATSAPP !== 'true' || !authRelayReady(env) || !env.DB) return null;
  await env.DB.prepare(authJobErase + '(expires_at<=? OR EXISTS (SELECT 1 FROM account_challenges c WHERE c.id=account_code_jobs.challenge_id AND (c.used_at IS NOT NULL OR c.verified_at IS NOT NULL OR c.attempts>=5 OR c.expires_at<=?)))')
    .bind(nowMs, nowMs).run();
  for (let i = 0; i < authClaimTries; i++) {
    const row = await env.DB.prepare("SELECT j.id,j.sealed_phone,j.sealed_code,c.contact_mac FROM account_code_jobs j JOIN account_challenges c ON c.id=j.challenge_id WHERE j.status='queued' ORDER BY j.created_at,j.id LIMIT 1").first();
    if (!row) return null;
    let phone = null, code = null;
    try {
      phone = await authJobOpen(env, row.sealed_phone, row.id);
      code = await authJobOpen(env, row.sealed_code, row.id);
      if (!/^[0-9]{6}$/.test(code) || !authEqual(await authMac(env, 'contact', 'phone:' + phone), row.contact_mac)) phone = code = null;
    } catch {
      phone = code = null;
    }
    const claimed = phone === null ? null : (await authSql(env, q => "UPDATE account_code_jobs SET status='claimed',sealed_phone=NULL,sealed_code=NULL,claimed_at=" + q(nowMs) + ' WHERE id=' + q(row.id) +
      " AND status='queued' AND expires_at>" + q(nowMs) + ' AND EXISTS (SELECT 1 FROM account_challenges c WHERE c.id=account_code_jobs.challenge_id AND c.used_at IS NULL AND c.verified_at IS NULL AND c.attempts<5 AND c.expires_at>' + q(nowMs) +
      ' AND ' + authClaimRules(q, phone, nowMs) + ') RETURNING id').all()).results?.[0];
    if (claimed) return {id: row.id, phone, code};
    // Lost the race (already claimed, so this erase touches nothing) or not deliverable: never offer it again.
    await env.DB.prepare(authJobErase + 'id=?').bind(row.id).run();
  }
  return null;
}

// ---- Invites, contacts and the extra check -----------------------------------------
// A code entered in the last 15 minutes ("the check") is needed for sensitive actions. Routes:
// POST /api/auth/check/start | check/verify | contact-link/start | contact-link/redeem,
// GET|POST /api/account/contacts, POST /api/account/contacts/verify,
// POST /api/account/members/:id/contact (Admin).
const authCheckMs = 15 * 60 * 1000;
const authLinkMs = 7 * authDayMs;
const authLiveSql = 'id=? AND used_at IS NULL AND verified_at IS NULL AND expires_at>? AND attempts<5';
const authWrongCode = () => json({error: 'wrong_or_expired_code'}, 401);
const authCodeValid = code => typeof code === 'string' && code.length <= 64;

export function authRecent(identity) {
  const at = identity?.checkedAt, now = Date.now();
  return Number.isSafeInteger(at) && at <= now && now - at < authCheckMs;
}

// null when the caller's session has a recent check, else the Response to send.
async function authCheckGate(request, env) {
  const session = await authSession(request, env);
  if (!session) return json({error: 'unauthenticated'}, 401);
  return authRecent(session) ? null : json({error: 'check_required'}, 403);
}

// Once WhatsApp is on, an Admin without both contacts verified reaches only My account. While it is out, one with a verified email is let in.
async function authAdminNeedsContacts(request, env) {
  if (env?.FIELD_AUTH_ENABLE_WHATSAPP !== 'true') return false;
  const session = await authSession(request, env);
  if (!session) return false;
  const short = await env.DB.prepare("SELECT EXISTS (SELECT 1 FROM account_contacts e WHERE e.member_id=m.id AND e.kind='email' AND e.verified_at IS NOT NULL) AS email FROM account_members m WHERE m.id=? AND m.status='active' AND m.role='admin' AND " +
    '(SELECT count(*) FROM account_contacts c WHERE c.member_id=m.id AND c.verified_at IS NOT NULL)<2').bind(session.memberId).first();
  return !!short && !(short.email && await authWhatsAppOut(env, Date.now()));
}

// The session insert for authVerify. The session takes the challenge's id, so one challenge can
// never make two sessions. Must run in the same batch as, and before, the claim.
function authClaimSession(env, challengeId, contactValue, tokenHash, now) {
  return env.DB.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) ' +
    'SELECT h.id,?,m.id,?,?,?,CASE WHEN (SELECT count(*) FROM account_contacts WHERE member_id=m.id AND verified_at IS NOT NULL)=1 THEN ? END,h.contact_kind ' +
    "FROM account_challenges h JOIN account_members m ON m.id=h.member_id AND m.status='active' WHERE h.id=? AND h.purpose='signin' " +
    'AND h.used_at IS NULL AND h.verified_at IS NULL AND h.expires_at>? AND h.attempts<5 ' +
    'AND EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=m.id AND k.kind=h.contact_kind AND k.value=? AND k.verified_at IS NOT NULL AND k.verified_at<=h.created_at) RETURNING id')
    .bind(tokenHash, now, now, now + authTotalMs, now, challengeId, now, contactValue);
}

// The challenge this browser's cookie opens, or null. Without the cookie's secret nothing is touched.
async function authOwnChallenge(request, env) {
  const match = authChallengePattern.exec(authCookieValue(request, authChallengeCookie) || '');
  if (!match) return null;
  const browserMac = await authMac(env, 'browser', match[2]);
  const row = await env.DB.prepare('SELECT id,purpose,contact_kind,contact_mac,member_id,invite_id,session_id,browser_mac,code_mac,expires_at,used_at,verified_at FROM account_challenges WHERE id=?').bind(match[1]).first();
  return row && authEqual(row.browser_mac, browserMac) ? row : null;
}

async function authCodeMatches(env, row, code) {
  return authEqual(row.code_mac, await authMac(env, 'code', row.id + ':' + code.replace(/\s+/g, '')));
}

async function authMiss(env, id) {
  await env.DB.prepare('UPDATE account_challenges SET attempts=attempts+1 WHERE ' + authLiveSql).bind(id, Date.now()).run();
  return authWrongCode();
}

async function authJsonBody(request, env) {
  if (!authSecretReady(env) || !env.DB) return {refused: json({error: 'sign_in_unavailable'}, 503)};
  const parsed = await authBody(request);
  return parsed.value ? {value: parsed.value} : {refused: json({error: parsed.status === 415 ? 'expected_json' : 'invalid_request'}, parsed.status)};
}

async function authVerifiedContacts(env, memberId) {
  return (await env.DB.prepare('SELECT kind,value FROM account_contacts WHERE member_id=? AND verified_at IS NOT NULL ORDER BY kind').bind(memberId).all()).results || [];
}

// The contact the check code goes to: the one not signed in with, or the only one. Strict: when that
// channel is down the check waits. The one exception is authCheckFallback.
function authCheckTarget(session, contacts) {
  if (contacts.length < 2) return contacts[0] || null;
  if (!session.signedInKind) return null;
  return contacts.find(c => c.kind !== session.signedInKind) || null;
}

// While WhatsApp is out, an active Admin's check meant for the phone goes to their own verified email instead; else null.
// Email being down changes nothing, and other members wait.
async function authCheckFallback(env, session, target, contacts) {
  if (target?.kind !== 'phone') return null;
  const email = contacts.find(c => c.kind === 'email');
  if (!email || !await authWhatsAppOut(env, Date.now())) return null;
  return (await authSql(env, q => 'SELECT ' + authAdminSql(q, session.memberId) + ' AS admin').first())?.admin ? email : null;
}

async function authCheckStart(request, env, ctx) {
  if (!authSecretReady(env) || !env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const session = await authSession(request, env);
  if (!session) return json({error: 'sign_in_required'}, 401);
  const contacts = await authVerifiedContacts(env, session.memberId), target = authCheckTarget(session, contacts);
  if (!target) return json({error: 'check_unavailable'}, 409);
  const fallback = await authCheckFallback(env, session, target, contacts), contact = fallback || target;
  const reply = await authSendCode(request, env, ctx, {contact, purpose: 'check', memberId: session.memberId, sessionId: session.sessionId});
  return reply.status === 202 ? authReply({sent: true, kind: contact.kind, ...(fallback ? {fallback: 'whatsapp_unavailable'} : {})}, 202, reply.headers.getSetCookie()) : reply;
}

async function authCheckVerify(request, env) {
  const body = await authJsonBody(request, env);
  if (body.refused) return body.refused;
  if (!authCodeValid(body.value.code)) return json({error: 'invalid_request'}, 400);
  const session = await authSession(request, env);
  if (!session) return json({error: 'sign_in_required'}, 401);
  const row = await authOwnChallenge(request, env);
  if (!row || row.purpose !== 'check' || row.session_id !== session.sessionId) return authWrongCode();
  if (!await authCodeMatches(env, row, body.value.code)) return authMiss(env, row.id);
  const sentTo = async c => !!c && authEqual(await authMac(env, 'contact', c.kind + ':' + c.value), row.contact_mac);
  const contacts = await authVerifiedContacts(env, session.memberId);
  let target = authCheckTarget(session, contacts), fallback = false;
  if (!await sentTo(target)) {
    target = await authCheckFallback(env, session, target, contacts); fallback = true;
    if (!await sentTo(target)) return authMiss(env, row.id);
  }
  const now = Date.now();
  // The last condition: the target is still the only contact that may receive this session's check, or, for a code sent to
  // the email because WhatsApp was out, WhatsApp is still out and the member still an active Admin.
  const extra = [], q = value => { extra.push(value); return '?'; };
  const still = fallback ? authWhatsAppOutSql(q, env, now) + ' AND ' + authAdminSql(q, session.memberId)
    : '(SELECT count(*) FROM account_contacts k JOIN account_sessions s ON s.member_id=k.member_id WHERE s.id=account_challenges.session_id AND k.verified_at IS NOT NULL AND (k.kind=' + q(target.kind) + ' OR s.signed_in_kind IS NOT k.kind))=1';
  const [claim, marked] = await env.DB.batch([
    env.DB.prepare('UPDATE account_challenges SET used_at=?,verified_at=? WHERE ' + authLiveSql + " AND purpose='check' AND session_id=? AND member_id=? " +
      'AND EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=account_challenges.member_id AND k.kind=? AND k.value=? AND k.verified_at IS NOT NULL AND k.verified_at<=account_challenges.created_at) ' +
      'AND ' + still + ' RETURNING id')
      .bind(now, now, row.id, now, session.sessionId, session.memberId, target.kind, target.value, ...extra),
    env.DB.prepare("UPDATE account_sessions SET checked_at=?,checked_fallback=? WHERE id=? AND EXISTS (SELECT 1 FROM account_challenges WHERE id=? AND purpose='check' AND session_id=account_sessions.id AND used_at=? AND verified_at=?) RETURNING id")
      .bind(now, fallback ? 1 : 0, session.sessionId, row.id, now, now)
  ]);
  if (!claim.results?.length || !marked.results?.length) return authMiss(env, row.id);
  return authReply({checked: true, checkedAt: now}, 200, [authCookie(authChallengeCookie, '', 0)]);
}

// True when no other member holds the contact (an active or revoked member's stored email counts too).
function authFreeSql(q, contact, memberId) {
  return 'NOT EXISTS (SELECT 1 FROM account_contacts f WHERE f.kind=' + q(contact.kind) + ' AND f.value=' + q(contact.value) + ' AND f.member_id<>' + q(memberId) + ')' +
    (contact.kind === 'email' ? ' AND NOT EXISTS (SELECT 1 FROM account_members f WHERE lower(f.email)=' + q(contact.value) + " AND f.status IN ('active','revoked') AND f.id<>" + q(memberId) + ')' : '');
}

function authSql(env, build) {
  const params = [];
  const sql = build(value => { params.push(value); return '?'; });
  return env.DB.prepare(sql).bind(...params);
}

function authBodyContact(value) {
  const contact = authContact(value?.value);
  return contact && contact.kind === value.kind ? contact : null;
}

const authNormalCheck = () => json({error: 'normal_check_required'}, 403);

// My account: the caller's own contacts. Never another member's.
export async function authContactsRequest(request, env, ctx) {
  const path = new URL(request.url).pathname;
  const verify = path === '/api/account/contacts/verify';
  if (path === authRecoveryPath || path.startsWith(authRecoveryPath + '/')) return authRecoveryRequest(request, env, ctx);
  if (!verify && path !== '/api/account/contacts') return json({error: 'not_found'}, 404);
  if (request.method !== 'GET' && crossOrigin(request)) return json({error: 'origin_mismatch'}, 403);
  if (!(request.method === 'POST' || (!verify && request.method === 'GET'))) return json({error: 'method_not_allowed'}, 405, {Allow: verify ? 'POST' : 'GET, POST'});
  if (!env.DB) return json({error: 'account_store_unavailable'}, 503);
  try {
    const session = await authSession(request, env);
    if (!session) return json({error: 'unauthenticated'}, 401);
    if (request.method === 'GET') {
      const rows = (await env.DB.prepare('SELECT kind,value,verified_at FROM account_contacts WHERE member_id=? ORDER BY kind').bind(session.memberId).all()).results || [];
      return json({contacts: rows.map(r => ({kind: r.kind, value: r.value, verified: r.verified_at !== null})), checkedAt: session.checkedAt, checkRecent: authRecent(session)});
    }
    if (!authRecent(session)) return json({error: 'check_required'}, 403);
    // A check passed by email because WhatsApp was out changes no contact of one's own: for someone holding one contact
    // the 24 hour route stays the only way.
    if (session.checkedFallback) return authNormalCheck();
    const body = await authJsonBody(request, env);
    if (body.refused) return body.refused;
    const contact = authBodyContact(body.value);
    if (!contact) return json({error: 'invalid_contact'}, 400);
    return verify ? await authOwnContactVerify(request, env, session, contact, body.value.code) : await authOwnContactStart(request, env, ctx, session, contact);
  } catch { return json({error: 'account_store_unavailable'}, 503); }
}

// Nothing is written to the contact until the code sent to it comes back. A contact held by someone
// else gets the same reply and no code.
async function authOwnContactStart(request, env, ctx, session, contact) {
  if ((await authVerifiedContacts(env, session.memberId)).some(c => c.kind === contact.kind && c.value === contact.value)) return json({error: 'already_verified'}, 409);
  return authSendCode(request, env, ctx, {contact, purpose: 'contact', memberId: session.memberId, sessionId: session.sessionId});
}

async function authOwnContactVerify(request, env, session, contact, code) {
  if (!authCodeValid(code)) return json({error: 'invalid_request'}, 400);
  const row = await authOwnChallenge(request, env);
  if (!row || row.purpose !== 'contact' || row.session_id !== session.sessionId || row.member_id !== session.memberId) return authWrongCode();
  const sameContact = authEqual(row.contact_mac, await authMac(env, 'contact', contact.kind + ':' + contact.value));
  if (!sameContact || !await authCodeMatches(env, row, code)) return authMiss(env, row.id);
  const now = Date.now(), member = session.memberId;
  const done = q => "EXISTS (SELECT 1 FROM account_challenges d WHERE d.purpose='contact' AND d.id=" + q(row.id) + ' AND d.session_id=' + q(session.sessionId) + ' AND d.used_at=' + q(now) + ' AND d.verified_at=' + q(now) + ')';
  const replaces = q => done(q) + ' AND EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=' + q(member) + ' AND o.kind=' + q(contact.kind) + ' AND o.value<>' + q(contact.value) + ')';
  const result = await env.DB.batch([
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ',verified_at=' + q(now) + ' WHERE id=' + q(row.id) + ' AND used_at IS NULL AND verified_at IS NULL AND expires_at>' + q(now) + ' AND attempts<5' +
      " AND purpose='contact' AND session_id=" + q(session.sessionId) + ' AND member_id=' + q(member) +
      " AND EXISTS (SELECT 1 FROM account_sessions s JOIN account_members m ON m.id=s.member_id WHERE m.status='active' AND s.id=" + q(session.sessionId) + ' AND s.checked_fallback=0 AND s.checked_at>' + q(now - authCheckMs) + ')' +
      ' AND ' + authFreeSql(q, contact, member) + ' RETURNING id'),
    authSql(env, q => 'DELETE FROM account_sessions WHERE member_id=' + q(member) + ' AND ' + replaces(q) + ' RETURNING id'),
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ' WHERE used_at IS NULL AND member_id=' + q(member) + ' AND ' + replaces(q)),
    // A second contact: checks made under the one-contact rule end, so the next one goes to the other contact. Before the insert below.
    authSql(env, q => 'UPDATE account_sessions SET checked_at=NULL WHERE member_id=' + q(member) + ' AND ' + done(q) +
      ' AND NOT EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=' + q(member) + ' AND o.kind=' + q(contact.kind) + ' AND o.verified_at IS NOT NULL)'),
    ...(contact.kind === 'email' ? [authSql(env, q => 'UPDATE account_members SET email=' + q(contact.value) + ' WHERE id=' + q(member) + ' AND ' + done(q))] : []),
    authSql(env, q => 'UPDATE account_contacts SET value=' + q(contact.value) + ',verified_at=' + q(now) + ',created_at=' + q(now) + ',link_hash=NULL,link_expires_at=NULL WHERE member_id=' + q(member) + ' AND kind=' + q(contact.kind) + ' AND ' + done(q)),
    authSql(env, q => 'INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) SELECT ' + [q(member), q(contact.kind), q(contact.value), q(now), q(now)].join(',') +
      ' WHERE ' + done(q) + ' AND NOT EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=' + q(member) + ' AND o.kind=' + q(contact.kind) + ')')
  ]);
  if (!result[0].results?.length) {
    if ((await authSession(request, env))?.checkedFallback) return authNormalCheck();
    const free = await authSql(env, q => 'SELECT 1 AS free WHERE ' + authFreeSql(q, contact, member)).first();
    return free ? authMiss(env, row.id) : json({error: 'contact_unavailable'}, 409);
  }
  const signedOut = (result[1].results || []).length > 0;
  return authReply({verified: true, signedOut}, 200, [authCookie(authChallengeCookie, '', 0), ...(signedOut ? [authClearSession()] : [])]);
}

// Admin replaces another member's contact. Sessions and outstanding codes end at once; the new contact
// is unverified until the member opens the single-use link (shown once, stored as a hash) and enters a
// code sent to that contact. An Admin can never do this to their own account.
export async function authMemberContactRequest(request, env) {
  const match = /^\/api\/account\/members\/([a-f\d-]{36})\/contact$/.exec(new URL(request.url).pathname);
  if (!match) return json({error: 'not_found'}, 404);
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (crossOrigin(request)) return json({error: 'origin_mismatch'}, 403);
  if (!env.DB) return json({error: 'account_store_unavailable'}, 503);
  try {
    const session = await authSession(request, env);
    const actor = session && await currentAccount(request, env);
    if (!actor) return json({error: 'unauthenticated'}, 401);
    if (actor.status !== 'active' || actor.role !== 'admin' || actor.positionId !== 'admin') return json({error: 'forbidden'}, 403);
    if (!authRecent(session)) return json({error: 'check_required'}, 403);
    const target = match[1];
    if (target === actor.id) return json({error: 'own_contact'}, 403);
    const body = await authBody(request);
    if (!body.value) return json({error: body.status === 415 ? 'expected_json' : 'invalid_request'}, body.status);
    const contact = authBodyContact(body.value);
    if (!contact) return json({error: 'invalid_contact'}, 400);
    const token = authRandomToken(), hash = await authSha256Hex(token), now = Date.now(), expires = now + authLinkMs;
    const allowed = q => inviteAdmin.replace('?', () => q(actor.id)) +
      ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ' AND s.checked_at>' + q(now - authCheckMs) + ')' +
      " AND EXISTS (SELECT 1 FROM account_members t WHERE t.status='active' AND t.id=" + q(target) + ') AND ' + authFreeSql(q, contact, target) +
      ' AND NOT EXISTS (SELECT 1 FROM account_contacts v WHERE v.verified_at IS NOT NULL AND v.member_id=' + q(target) + ' AND v.kind=' + q(contact.kind) + ' AND v.value=' + q(contact.value) + ')';
    const done = q => 'EXISTS (SELECT 1 FROM account_contacts d WHERE d.link_hash=' + q(hash) + ')';
    const result = await env.DB.batch([
      authSql(env, q => 'UPDATE account_contacts SET value=' + q(contact.value) + ',verified_at=NULL,created_at=' + q(now) + ',link_hash=' + q(hash) + ',link_expires_at=' + q(expires) +
        ' WHERE member_id=' + q(target) + ' AND kind=' + q(contact.kind) + ' AND ' + allowed(q)),
      authSql(env, q => 'INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at,link_hash,link_expires_at) SELECT ' + [q(target), q(contact.kind), q(contact.value)].join(',') + ',NULL,' + [q(now), q(hash), q(expires)].join(',') +
        ' WHERE NOT EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=' + q(target) + ' AND o.kind=' + q(contact.kind) + ') AND ' + allowed(q)),
      authSql(env, q => 'DELETE FROM account_sessions WHERE member_id=' + q(target) + ' AND ' + done(q)),
      authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ' WHERE used_at IS NULL AND member_id=' + q(target) + ' AND ' + done(q)),
      ...(contact.kind === 'email' ? [authSql(env, q => 'UPDATE account_members SET email=' + q(contact.value) + ' WHERE id=' + q(target) + ' AND ' + done(q))] : []),
      authSql(env, q => 'SELECT member_id FROM account_contacts WHERE link_hash=' + q(hash))
    ]);
    if (result.at(-1).results?.length) return json({contact: {kind: contact.kind, value: contact.value, verified: false}, token, expiresAt: new Date(expires).toISOString()}, 201);
    const still = await currentAccount(request, env);
    if (!still) return json({error: 'unauthenticated'}, 401);
    if (still.role !== 'admin' || still.positionId !== 'admin') return json({error: 'forbidden'}, 403);
    const member = await env.DB.prepare('SELECT status FROM account_members WHERE id=?').bind(target).first();
    if (!member) return json({error: 'not_found'}, 404);
    if (member.status !== 'active') return json({error: 'member_not_active'}, 409);
    const free = await authSql(env, q => 'SELECT 1 AS free WHERE ' + authFreeSql(q, contact, target)).first();
    return json({error: free ? 'already_verified' : 'contact_unavailable'}, 409);
  } catch { return json({error: 'account_store_unavailable'}, 503); }
}

// A contact link sends a code only for the exact contact it was made for; any other pair gets the same reply.
async function authLinkStart(request, env, ctx) {
  const body = await authJsonBody(request, env);
  if (body.refused) return body.refused;
  const {token} = body.value, contact = authContact(body.value.contact);
  if (typeof token !== 'string' || !authTokenPattern.test(token)) return json({error: 'invalid_link'}, 400);
  if (!contact) return json({error: 'invalid_contact'}, 400);
  return authSendCode(request, env, ctx, {contact, purpose: 'contact', tokenHash: await authSha256Hex(token)});
}

// Link, code and this browser's challenge together verify the contact and sign in, in one batch.
async function authLinkRedeem(request, env) {
  const body = await authJsonBody(request, env);
  if (body.refused) return body.refused;
  const {token, code} = body.value;
  if (typeof token !== 'string' || !authTokenPattern.test(token) || !authCodeValid(code)) return json({error: 'invalid_request'}, 400);
  const row = await authOwnChallenge(request, env);
  if (!row || row.purpose !== 'contact' || row.session_id !== null) return authWrongCode();
  if (!row.member_id || !await authCodeMatches(env, row, code)) return authMiss(env, row.id);
  const hash = await authSha256Hex(token), now = Date.now(), sessionToken = authRandomToken(), sessionHash = await authSha256Hex(sessionToken);
  const held = await env.DB.prepare('SELECT kind,value FROM account_contacts WHERE link_hash=? AND member_id=?').bind(hash, row.member_id).first();
  if (!held || !authEqual(await authMac(env, 'contact', held.kind + ':' + held.value), row.contact_mac)) return authMiss(env, row.id);
  // `h` is the challenge, `c` the unverified contact the link was made for.
  const open = q => "h.purpose='contact' AND h.session_id IS NULL AND h.used_at IS NULL AND h.verified_at IS NULL AND h.attempts<5 AND h.id=" + q(row.id) + ' AND h.expires_at>' + q(now) +
    ' AND c.member_id=h.member_id AND c.kind=h.contact_kind AND c.verified_at IS NULL AND c.created_at<=h.created_at AND c.value=' + q(held.value) + ' AND c.link_hash=' + q(hash) + ' AND c.link_expires_at>' + q(now) + " AND m.id=h.member_id AND m.status='active'";
  const tables = ' FROM account_challenges h, account_contacts c, account_members m WHERE ';
  const result = await env.DB.batch([
    authSql(env, q => 'INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) SELECT h.id,' + [q(sessionHash), 'm.id', q(now), q(now), q(now + authTotalMs)].join(',') +
      ',CASE WHEN NOT EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=m.id AND o.verified_at IS NOT NULL) THEN ' + q(now) + ' END,h.contact_kind' + tables + open(q) + ' RETURNING id'),
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ',verified_at=' + q(now) + ' WHERE id=' + q(row.id) + ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.token_hash=' + q(sessionHash) + ')'),
    // As for an own second contact: checks that other sessions made under the one-contact rule end.
    authSql(env, q => 'UPDATE account_sessions SET checked_at=NULL WHERE member_id=' + q(row.member_id) + ' AND token_hash<>' + q(sessionHash) + ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.token_hash=' + q(sessionHash) + ')'),
    authSql(env, q => 'UPDATE account_contacts SET verified_at=' + q(now) + ',link_hash=NULL,link_expires_at=NULL WHERE link_hash=' + q(hash) + ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.token_hash=' + q(sessionHash) + ')')
  ]);
  if (!result[0].results?.length) return authMiss(env, row.id);
  return authReply({signedIn: true}, 200, [authCookie(authSessionCookie, sessionToken, authTotalMs / 1000), authCookie(authChallengeCookie, '', 0)]);
}

// ---- Replacing a lost contact (Admin) ------------------------------------------------
// An Admin who lost one of two contacts replaces it using the other: a code on the remaining contact
// (kept in account_sessions.recovery_at, apart from checked_at, so it authorises nothing else), a notice
// by email, 24 hours, then a fresh code there and a code on the new contact. Own routes, all under
// /api/account/contacts/recovery: GET, POST, POST code | check | new-code | complete | cancel. Another
// Admin: POST /api/account/members/:id/recovery/cancel. States: pending (the notice is being sent; counts
// as nothing but the member's one place), open, cancelled, completed. The triggers in 0012 cancel a
// pending or open request when either contact, the status, role or position changes, or any code is
// proved on the lost contact, whichever statement does it; the writes below test the same things again.
const authRecoveryPath = '/api/account/contacts/recovery';
const authRecoveryWaitMs = authDayMs;
const authRecoveryWindowMs = 7 * authDayMs;
const authRecoverySendingMs = 5 * 60 * 1000;
const authRecoveryRetryMs = 15 * 60 * 1000;
const authRecoveryDayMax = 3;
// Per run: calls made for completion notices, and how long new ones are started: a call that then takes its
// whole timeout ends at 28 s, inside the 30 s a host may give the work after a reply.
const authRecoveryCallMax = 20;
const authRecoveryCallMs = 18 * 1000;
const authOtherKind = {phone: 'email', email: 'phone'};

const authAdminSql = (q, id) => inviteAdmin.replace('?', () => q(id));
// `r` is open and inside its window; ripe: the wait is over too.
const authRecoveryLive = (q, now) => "r.state='open' AND r.opened_at>=" + q(now - authRecoveryWaitMs - authRecoveryWindowMs);
const authRecoveryRipe = (q, now) => authRecoveryLive(q, now) + ' AND r.opened_at<=' + q(now - authRecoveryWaitMs);
// Open but past its window, or left over from a start that never finished sending.
const authRecoveryDead = (q, now) => "((state='open' AND opened_at<" + q(now - authRecoveryWaitMs - authRecoveryWindowMs) + ") OR (state='pending' AND created_at<=" + q(now - authRecoverySendingMs) + '))';
// The session is live and holds a code entered in the last 15 minutes on the contact of kind `kind`.
const authRecoveryProof = (q, s, kind, now) => 'EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(s.sessionId) + ' AND s.member_id=' + q(s.memberId) + ' AND s.expires_at>' + q(now) + ' AND s.last_used_at>' + q(now - authIdleMs) +
  ' AND s.recovery_kind=' + q(kind) + ' AND s.recovery_at>' + q(now - authCheckMs) + ' AND s.recovery_at<=' + q(now) + ')';
// Both old contacts are exactly as they were at the start.
const authRecoveryUnchanged = 'EXISTS (SELECT 1 FROM account_contacts l WHERE l.member_id=account_recoveries.member_id AND l.kind=account_recoveries.kind AND l.value=account_recoveries.lost_value AND l.verified_at=account_recoveries.lost_verified_at)' +
  ' AND EXISTS (SELECT 1 FROM account_contacts o WHERE o.member_id=account_recoveries.member_id AND o.kind<>account_recoveries.kind AND o.value=account_recoveries.remaining_value AND o.verified_at=account_recoveries.remaining_verified_at)';

const authRecoveryTimes = r => ({startedAt: new Date(r.opened_at).toISOString(), readyAt: new Date(r.opened_at + authRecoveryWaitMs).toISOString(),
  expiresAt: new Date(r.opened_at + authRecoveryWaitMs + authRecoveryWindowMs).toISOString()});

const authRecoveryRow = (env, memberId, now) => authSql(env, q => 'SELECT * FROM account_recoveries r WHERE r.member_id=' + q(memberId) + ' AND ' + authRecoveryLive(q, now)).first();

// The member's own open request, or null.
async function authRecoveryOwn(env, memberId) {
  const r = await authRecoveryRow(env, memberId, Date.now());
  return r ? {kind: r.kind, value: r.new_value, ...authRecoveryTimes(r)} : null;
}

// For the Admin member list: member id to open request, without any contact value.
async function authRecoveryList(env) {
  const rows = (await authSql(env, q => 'SELECT r.member_id,r.kind,r.opened_at FROM account_recoveries r WHERE ' + authRecoveryLive(q, Date.now())).all()).results || [];
  return new Map(rows.map(r => [r.member_id, {kind: r.kind, ...authRecoveryTimes(r)}]));
}

async function authRecoveryRequest(request, env, ctx) {
  const action = new URL(request.url).pathname.slice(authRecoveryPath.length + 1);
  const handlers = {'': authRecoveryStart, 'code': authRecoveryCode, 'check': authRecoveryCheck, 'new-code': authRecoveryNewCode, 'complete': authRecoveryComplete, 'cancel': authRecoveryCancel};
  if (!Object.hasOwn(handlers, action)) return json({error: 'not_found'}, 404);
  const read = action === '' && request.method === 'GET';
  if (!read && crossOrigin(request)) return json({error: 'origin_mismatch'}, 403);
  if (!read && request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: action === '' ? 'GET, POST' : 'POST'});
  if (!env.DB) return json({error: 'account_store_unavailable'}, 503);
  try {
    const session = await authSession(request, env);
    if (!session) return json({error: 'unauthenticated'}, 401);
    if (!await authSql(env, q => 'SELECT 1 AS ok WHERE ' + authAdminSql(q, session.memberId)).first()) return json({error: 'forbidden'}, 403);
    if (read) return json({recovery: await authRecoveryOwn(env, session.memberId)});
    const body = await authJsonBody(request, env);
    if (body.refused) return body.refused;
    return await handlers[action](request, env, ctx, session, body.value);
  } catch { return json({error: 'account_store_unavailable'}, 503); }
}

// {lost, remaining} for a lost contact of `kind`, or null unless both are verified.
async function authRecoveryPair(env, memberId, kind) {
  const contacts = await authVerifiedContacts(env, memberId);
  const lost = contacts.find(c => c.kind === kind), remaining = contacts.find(c => c.kind === authOtherKind[kind]);
  return lost && remaining ? {lost, remaining} : null;
}

// Sends a code to the remaining contact. `kind` is the kind of the lost one.
async function authRecoveryCode(request, env, ctx, session, body) {
  if (typeof body.kind !== 'string' || !Object.hasOwn(authOtherKind, body.kind)) return json({error: 'invalid_request'}, 400);
  const pair = await authRecoveryPair(env, session.memberId, body.kind);
  if (!pair) return json({error: 'two_contacts_required'}, 409);
  const reply = await authSendCode(request, env, ctx, {contact: pair.remaining, purpose: 'recovery', memberId: session.memberId, sessionId: session.sessionId});
  return reply.status === 202 ? authReply({sent: true, kind: pair.remaining.kind}, 202, reply.headers.getSetCookie()) : reply;
}

async function authRecoveryCheck(request, env, ctx, session, body) {
  if (!authCodeValid(body.code)) return json({error: 'invalid_request'}, 400);
  const row = await authOwnChallenge(request, env);
  if (!row || row.purpose !== 'recovery' || row.session_id !== session.sessionId || row.member_id !== session.memberId) return authWrongCode();
  if (!await authCodeMatches(env, row, body.code)) return authMiss(env, row.id);
  const contact = (await authVerifiedContacts(env, session.memberId)).find(c => c.kind === row.contact_kind);
  if (!contact || !authEqual(await authMac(env, 'contact', contact.kind + ':' + contact.value), row.contact_mac)) return authMiss(env, row.id);
  const now = Date.now();
  const [claim, marked] = await env.DB.batch([
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ',verified_at=' + q(now) + ' WHERE id=' + q(row.id) + ' AND used_at IS NULL AND verified_at IS NULL AND attempts<5 AND expires_at>' + q(now) +
      " AND purpose='recovery' AND session_id=" + q(session.sessionId) + ' AND member_id=' + q(session.memberId) + ' AND ' + authAdminSql(q, session.memberId) +
      ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ' AND s.member_id=' + q(session.memberId) + ')' +
      ' AND EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=account_challenges.member_id AND k.kind=account_challenges.contact_kind AND k.value=' + q(contact.value) + ' AND k.verified_at IS NOT NULL AND k.verified_at<=account_challenges.created_at) RETURNING id'),
    authSql(env, q => 'UPDATE account_sessions SET recovery_at=' + q(now) + ',recovery_kind=' + q(contact.kind) + ' WHERE id=' + q(session.sessionId) + " AND EXISTS (SELECT 1 FROM account_challenges d WHERE d.purpose='recovery' AND d.session_id=account_sessions.id AND d.id=" + q(row.id) +
      ' AND d.used_at=' + q(now) + ' AND d.verified_at=' + q(now) + ') RETURNING id')
  ]);
  if (!claim.results?.length || !marked.results?.length) return authMiss(env, row.id);
  return authReply({checked: true, checkedAt: now}, 200, [authCookie(authChallengeCookie, '', 0)]);
}

// Why a write that needs the session's proof was refused (about the caller's own account only), or null.
async function authRecoveryRefused(env, session, kind, now) {
  if (!await authSql(env, q => "SELECT 1 AS ok FROM account_sessions s JOIN account_members m ON m.id=s.member_id WHERE m.status='active' AND s.id=" + q(session.sessionId) + ' AND s.expires_at>' + q(now) + ' AND s.last_used_at>' + q(now - authIdleMs)).first()) return json({error: 'unauthenticated'}, 401);
  if (!await authSql(env, q => 'SELECT 1 AS ok WHERE ' + authAdminSql(q, session.memberId)).first()) return json({error: 'forbidden'}, 403);
  if (!await authSql(env, q => 'SELECT 1 AS ok WHERE ' + authRecoveryProof(q, session, kind, now)).first()) return json({error: 'recovery_code_required'}, 403);
  return null;
}

const authRecoveryCount = (q, scope, bucket) => "COALESCE((SELECT count FROM account_send_counts WHERE window='day' AND scope=" + q(scope) + ' AND bucket=' + q(bucket) + '),0)';
// Adds `n` to a day counter when the condition `when(q)` holds (a function, so its values bind in order).
const authRecoveryBump = (q, scope, bucket, n, now, when) => 'INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT ' + q(scope) + ",'day'," + [q(bucket), q(n), q(now), q(bucket + authDayMs + authHourMs)].join(',') +
  ' WHERE ' + when(q) + ' ON CONFLICT(scope,window,bucket) DO UPDATE SET count=count+excluded.count,updated_at=excluded.updated_at';

// Nobody is told whether another member holds the new contact: that is decided when its code is sent and
// in the completing write. The row is 'pending' until the provider has accepted the whole notice. Storing
// it spends the code and one of the member's starts for the day; both come back only when nothing can have
// been sent. The work from there to the decision is handed to waitUntil, so that a browser that goes away
// does not leave a notice about an undecided request.
async function authRecoveryStart(request, env, ctx, session, body) {
  const contact = authBodyContact(body);
  if (!contact) return json({error: 'invalid_contact'}, 400);
  const member = session.memberId, pair = await authRecoveryPair(env, member, contact.kind);
  if (!pair) return json({error: 'two_contacts_required'}, 409);
  if (pair.lost.value === contact.value) return json({error: 'same_contact'}, 409);
  const rest = pair.remaining.kind, now = Date.now(), id = crypto.randomUUID();
  const refused = await authRecoveryRefused(env, session, rest, now);
  if (refused) return refused;
  if (!authEmailReady(env)) return json({error: 'email_unavailable'}, 503);
  const lostMac = await authMac(env, 'contact', pair.lost.kind + ':' + pair.lost.value);
  const notice = await authRecoveryPeople(env, member, [pair.lost, pair.remaining]);
  const work = authRecoverySubmit(env, session, {contact, pair, lostMac, notice, now, id});
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(work.catch(() => {}));
  return await work;
}

async function authRecoverySubmit(env, session, {contact, pair, lostMac, notice, now, id}) {
  const member = session.memberId, rest = pair.remaining.kind, people = notice.to;
  const isPending = q => "EXISTS (SELECT 1 FROM account_recoveries r WHERE r.state='pending' AND r.id=" + q(id) + ')';
  const day = Math.floor(now / authDayMs) * authDayMs, mine = 'recovery:' + member;
  const saved = await env.DB.batch([
    authSql(env, q => 'DELETE FROM account_recoveries WHERE member_id=' + q(member) + ' AND ' + authRecoveryDead(q, now)),
    authSql(env, q => 'INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at,notice_to,notice_name) SELECT ' +
      [q(id), 'l.member_id', 'l.kind', 'l.value', 'l.verified_at', q(lostMac), 'o.value', 'o.verified_at', q(contact.value)].join(',') + ",'pending'," + [q(now), q(JSON.stringify(people)), q(notice.name)].join(',') +
      ' FROM account_contacts l JOIN account_contacts o ON o.member_id=l.member_id AND o.kind<>l.kind WHERE l.member_id=' + q(member) + ' AND l.kind=' + q(contact.kind) + ' AND l.value=' + q(pair.lost.value) + ' AND l.verified_at IS NOT NULL' +
      ' AND o.value=' + q(pair.remaining.value) + ' AND o.verified_at IS NOT NULL AND o.verified_at<=(SELECT s.recovery_at FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ')' +
      ' AND ' + authAdminSql(q, member) + ' AND ' + authRecoveryProof(q, session, rest, now) +
      " AND NOT EXISTS (SELECT 1 FROM account_recoveries r WHERE r.state IN ('pending','open') AND r.member_id=" + q(member) + ')' +
      ' AND ' + authRecoveryCount(q, mine, day) + '<' + q(authRecoveryDayMax) + ' AND ' + authRecoveryCount(q, 'site:email', day) + '+' + q(people.length) + '<=' + q(authSiteEmailDayMax) + ' RETURNING id'),
    authSql(env, q => authRecoveryBump(q, 'site:email', day, people.length, now, isPending)),
    authSql(env, q => authRecoveryBump(q, mine, day, 1, now, isPending)),
    authSql(env, q => 'SELECT recovery_at FROM account_sessions WHERE id=' + q(session.sessionId) + ' AND ' + isPending(q)),
    authSql(env, q => 'UPDATE account_sessions SET recovery_at=NULL,recovery_kind=NULL WHERE id=' + q(session.sessionId) + ' AND ' + isPending(q))
  ]);
  if (!saved[1].results?.length) {
    const why = await authRecoveryRefused(env, session, rest, now);
    if (why) return why;
    if (await authSql(env, q => "SELECT 1 AS ok FROM account_recoveries WHERE state IN ('pending','open') AND member_id=" + q(member)).first()) return json({error: 'request_open'}, 409);
    if (await authSql(env, q => 'SELECT 1 AS ok WHERE ' + authRecoveryCount(q, mine, day) + '>=' + q(authRecoveryDayMax)).first()) return json({error: 'too_many_requests'}, 429);
    if (await authSql(env, q => 'SELECT 1 AS ok WHERE ' + authRecoveryCount(q, 'site:email', day) + '+' + q(people.length) + '>' + q(authSiteEmailDayMax)).first()) return json({error: 'email_unavailable'}, 503);
    return json({error: 'two_contacts_required'}, 409);
  }
  // Sent before the reply, because the answer depends on it. A clear refusal, with the request and the
  // session still there, takes everything back. After anything else the messages may have gone: the request
  // is closed, but the start, the code and the allowance stay spent.
  const told = await authRecoverySend(env, id, 'start', people, notice.name, pair.lost.kind, pair);
  const close = () => authSql(env, q => "UPDATE account_recoveries SET state='cancelled' WHERE state='pending' AND id=" + q(id));
  if (told !== 'sent') {
    const undo = q => isPending(q) + ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ' AND s.member_id=' + q(member) + ')';
    const lower = (q, scope, n) => 'UPDATE account_send_counts SET count=max(count-' + q(n) + ",0) WHERE window='day' AND scope=" + q(scope) + ' AND bucket=' + q(day);
    await env.DB.batch([
      ...(['invalid', 'refused'].includes(told) ? [
        authSql(env, q => lower(q, 'site:email', people.length)),
        authSql(env, q => lower(q, mine, 1) + ' AND ' + undo(q)),
        authSql(env, q => 'UPDATE account_sessions SET recovery_at=' + q(saved[4].results[0].recovery_at) + ',recovery_kind=' + q(rest) + ' WHERE recovery_at IS NULL AND id=' + q(session.sessionId) + ' AND ' + undo(q)),
        authSql(env, q => 'DELETE FROM account_recoveries WHERE id=' + q(id) + ' AND ' + undo(q))
      ] : []),
      close()
    ]);
    return json({error: 'email_unavailable'}, 503);
  }
  const opened = Date.now();
  const alive = q => 'EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ' AND s.member_id=' + q(member) + ' AND s.expires_at>' + q(opened) + ' AND s.last_used_at>' + q(opened - authIdleMs) + ')';
  const [made] = await env.DB.batch([
    authSql(env, q => "UPDATE account_recoveries SET state='open',opened_at=" + q(opened) + " WHERE state='pending' AND id=" + q(id) + ' AND ' + authAdminSql(q, member) + ' AND ' + authRecoveryUnchanged + ' AND ' + alive(q) + ' RETURNING kind,new_value,opened_at'),
    close()
  ]);
  const row = made.results?.[0];
  if (row) return json({recovery: {kind: row.kind, value: row.new_value, ...authRecoveryTimes(row)}}, 201);
  return await authSql(env, q => 'SELECT 1 AS ok WHERE ' + alive(q)).first() ? json({error: 'request_cancelled'}, 409) : json({error: 'unauthenticated'}, 401);
}

// The verified emails of the other active Admins.
const authRecoveryOthersSql = member => "SELECT c.value FROM account_contacts c JOIN account_members m ON m.id=c.member_id WHERE c.kind='email' AND c.verified_at IS NOT NULL AND m.status='active' AND m.role='admin' AND m.id<>" + member;

// Who is told: every other active Admin with a verified email, and the member's own old contacts that are
// emails (the remaining one, the lost one). `to` holds each address once; `name` is the member's.
async function authRecoveryPeople(env, memberId, oldContacts) {
  const others = (await authSql(env, q => authRecoveryOthersSql(q(memberId))).all()).results || [];
  const member = await env.DB.prepare("SELECT COALESCE(NULLIF(profile_name,''),name) AS name FROM account_members WHERE id=?").bind(memberId).first();
  // Only letters, spaces, apostrophes and hyphens of a name, so a name cannot carry a link or look like a code.
  const name = (member?.name || '').replace(/[^\p{L}\p{M}' -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'without a name';
  return {to: [...new Set([...oldContacts.filter(c => c.kind === 'email').map(c => c.value), ...others.map(o => o.value)])], name};
}

function authRecoveryText(stage, kind, name) {
  const what = kind === 'phone' ? 'phone number' : 'email address';
  if (name === null) {
    return stage === 'start'
      ? 'Someone signed in to your Mitzvah Tank account asked to replace its ' + what + ', saying it is lost. It can be completed after 24 hours, for 7 days. If this was not you, or you still have it, sign in the usual way with the old ' + what + ', which cancels the request, or cancel it in My account.'
      : 'The ' + what + ' of your Mitzvah Tank account has been replaced, and every other device was signed out. If this was not you, tell another Admin at once.';
  }
  return stage === 'start'
    ? 'The Admin ' + name + ' asked to replace a lost ' + what + ' on Mitzvah Tank. It can be completed after 24 hours, for 7 days. If you are not sure it is really them, ask them in person, or sign in the usual way and cancel it in Members.'
    : 'The ' + what + ' of the Admin ' + name + ' on Mitzvah Tank has been replaced. If you are not sure it was really them, sign in the usual way and revoke their access in Members.';
}

// One call to Resend: an array of addresses goes to the batch endpoint, one message per person, a string
// to the single one. The member's own addresses get the text without a name. 'sent' (accepted), 'invalid'
// (400 or 422) or 'refused' (other answers after which nothing can have been sent), else 'unknown': it may
// have been. Like authSendEmail it never logs or returns an error text. The idempotency key covers the
// body, so it is never used again with another one.
async function authRecoverySend(env, id, stage, people, name, kind, {lost, remaining}) {
  const own = [lost, remaining].filter(c => c.kind === 'email').map(c => c.value);
  const message = to => ({from: env.FIELD_EMAIL_FROM, to: [to],
    subject: stage === 'start' ? 'Request to replace an Admin contact' : 'An Admin contact was replaced', text: authRecoveryText(stage, kind, own.includes(to) ? null : name)});
  const body = JSON.stringify(Array.isArray(people) ? people.map(message) : message(people));
  const key = 'mt-recovery-' + id + '-' + stage + '-' + await authSha256Hex(body);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), authEmailTimeoutMs);
  try {
    const response = await fetch('https://api.resend.com/emails' + (Array.isArray(people) ? '/batch' : ''), {
      method: 'POST',
      redirect: 'manual',
      signal: abort.signal,
      headers: {'Authorization': 'Bearer ' + env.FIELD_EMAIL_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': key},
      body
    });
    if (response.ok) return 'sent';
    if ([400, 422].includes(response.status)) return 'invalid';
    return [401, 403, 404, 413].includes(response.status) ? 'refused' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
}

// The notice after completion. The replacement already stands, so a failure never undoes it: whoever
// claims the attempt (at most one per 15 minutes) tries, and the minute job tries again until it is
// done or 7 days have passed. The addresses and the name are the ones stored with the request, so
// nothing done after completion changes who is told, and it does not wait for the daily email allowance
// (it was counted at completion). One batch call; if that is invalid, so that one bad address does not
// silence the others, one message per address, from then on. notice_to holds the addresses still open:
// each leaves it when accepted, or when invalid on its own and another was accepted (notice_refused then
// makes the job report it once). While none was accepted, invalid for all means a fault of the sender or the
// account, so they stay. Those that stay go to the back, for the next attempt. `budget` bounds the calls and the time.
async function authRecoveryDone(env, id, budget) {
  if (!authEmailReady(env)) return false;
  const now = Date.now();
  const row = (await authSql(env, q => 'UPDATE account_recoveries SET notice_tried_at=' + q(now) + " WHERE state='completed' AND notice_sent_at IS NULL AND id=" + q(id) + ' AND (notice_tried_at IS NULL OR notice_tried_at<=' + q(now - authRecoveryRetryMs) + ') RETURNING *').all()).results?.[0];
  if (!row) return true;
  const contacts = {lost: {kind: row.kind, value: row.lost_value}, remaining: {kind: authOtherKind[row.kind], value: row.remaining_value}};
  const send = people => { budget.calls--; return authRecoverySend(env, id, 'done', people, row.notice_name, row.kind, contacts); };
  const save = (open, bad = 0, accepted = 1) => authSql(env, q => 'UPDATE account_recoveries SET notice_to=' + q(JSON.stringify(open)) + ',notice_accepted=' + q(accepted) + ',notice_refused=max(notice_refused,' + q(bad) + ')' + (open.length ? '' : ',notice_sent_at=' + q(Date.now())) + ' WHERE id=' + q(id)).run();
  let open = JSON.parse(row.notice_to), accepted = row.notice_accepted, held = [];   // held: invalid in this run
  if (!row.notice_single) {
    const told = await send(open);
    if (told === 'sent') { await save([]); return true; }
    if (told !== 'invalid') return false;
    await env.DB.prepare('UPDATE account_recoveries SET notice_single=1 WHERE id=?').bind(id).run();
  }
  for (const to of [...open]) {
    if (!authRecoveryMay(budget)) break;
    const told = await send(to);
    if (told === 'sent') accepted = 1;
    if (told === 'invalid') held.push(to);
    open = open.filter(x => x !== to);
    if (told !== 'sent') open.push(to);
    const dropped = accepted ? held : [];
    open = open.filter(x => !dropped.includes(x));
    if (accepted) held = [];
    await save(open, dropped.length ? 1 : 0, accepted);
  }
  return !open.length;
}

const authRecoveryBudget = () => ({calls: authRecoveryCallMax, until: Date.now() + authRecoveryCallMs});
const authRecoveryMay = budget => budget.calls > 0 && Date.now() < budget.until;

// The minute job for contact replacements: deletes those that are over and sends the notices that are due.
// Rejects while a notice that was tried is unsent (an attempt that may be under way is not counted) or
// waits without email settings, when one was given up unsent, and once for addresses refused for good.
export async function authRecoveryTick(env) {
  const now = Date.now(), cap = authCleanupMax;
  let failed = false;
  try {
    const gone = await authSql(env, q => "DELETE FROM account_recoveries WHERE rowid IN (SELECT rowid FROM account_recoveries WHERE state='cancelled' OR " + authRecoveryDead(q, now) +
      " OR (state='completed' AND ((notice_sent_at IS NOT NULL AND notice_refused=0) OR completed_at<=" + q(now - authRecoveryWindowMs) + ')) LIMIT ' + cap + ") RETURNING state='completed' AND (notice_sent_at IS NULL OR notice_refused=1) AS unsent").all();
    if (gone.results?.some(x => x.unsent)) failed = true;
  } catch { failed = true; }
  const waiting = "SELECT id FROM account_recoveries WHERE state='completed' AND notice_sent_at IS NULL AND ";
  const ready = authEmailReady(env), budget = authRecoveryBudget();
  if (ready) {
    const due = (await env.DB.prepare(waiting + '(notice_tried_at IS NULL OR notice_tried_at<=?) LIMIT 5').bind(now - authRecoveryRetryMs).all()).results || [];
    for (const row of due) {
      if (!authRecoveryMay(budget)) break;
      if (!await authRecoveryDone(env, row.id, budget)) failed = true;
    }
  }
  if ((await env.DB.prepare('UPDATE account_recoveries SET notice_refused=0 WHERE notice_refused=1 RETURNING id').all()).results?.length) failed = true;
  if (await env.DB.prepare(waiting + (ready ? 'notice_tried_at<? LIMIT 1' : '?>0 LIMIT 1')).bind(now - authRecoveryCallMs - authEmailTimeoutMs).first()) failed = true;
  if (failed) throw new Error('auth_recovery_failed');
}

// Sends a code to the new contact once the wait is over. Held by someone else: the same reply, no code.
async function authRecoveryNewCode(request, env, ctx, session) {
  const now = Date.now(), row = await authRecoveryRow(env, session.memberId, now);
  if (!row) return json({error: 'no_open_request'}, 409);
  if (row.opened_at > now - authRecoveryWaitMs) return json({error: 'too_early'}, 409);
  const refused = await authRecoveryRefused(env, session, authOtherKind[row.kind], now);
  if (refused) return refused;
  return authSendCode(request, env, ctx, {contact: {kind: row.kind, value: row.new_value}, purpose: 'recovery_new', memberId: session.memberId, sessionId: session.sessionId});
}

// The replacement. Every condition is in the first UPDATE; the rest of the batch (one transaction) hangs
// on the random receipt only that UPDATE stores. The triggers see the row completed and leave it alone.
async function authRecoveryComplete(request, env, ctx, session, body) {
  if (!authCodeValid(body.code)) return json({error: 'invalid_request'}, 400);
  const member = session.memberId, now = Date.now(), row = await authRecoveryRow(env, member, now);
  if (!row) return json({error: 'no_open_request'}, 409);
  if (row.opened_at > now - authRecoveryWaitMs) return json({error: 'too_early'}, 409);
  const rest = authOtherKind[row.kind], contact = {kind: row.kind, value: row.new_value};
  const refused = await authRecoveryRefused(env, session, rest, now);
  if (refused) return refused;
  const challenge = await authOwnChallenge(request, env);
  if (!challenge || challenge.purpose !== 'recovery_new' || challenge.session_id !== session.sessionId || challenge.member_id !== member) return authWrongCode();
  const newMac = await authMac(env, 'contact', contact.kind + ':' + contact.value), lostMac = await authMac(env, 'contact', row.kind + ':' + row.lost_value);
  if (!authEqual(challenge.contact_mac, newMac) || !await authCodeMatches(env, challenge, body.code)) return authMiss(env, challenge.id);
  const receipt = crypto.randomUUID(), day = Math.floor(now / authDayMs) * authDayMs;
  const done = q => "EXISTS (SELECT 1 FROM account_recoveries d WHERE d.state='completed' AND d.id=" + q(row.id) + ' AND d.receipt=' + q(receipt) + ')';
  const result = await env.DB.batch([
    // Who is told is fixed here: everyone told at the start, the old email, and every Admin due now.
    authSql(env, q => "UPDATE account_recoveries SET state='completed',completed_at=" + q(now) + ',receipt=' + q(receipt) +
      ",notice_to=(SELECT json_group_array(t.value) FROM (SELECT j.value FROM json_each(account_recoveries.notice_to) j UNION SELECT CASE account_recoveries.kind WHEN 'email' THEN account_recoveries.lost_value ELSE account_recoveries.remaining_value END" +
      ' UNION ' + authRecoveryOthersSql('account_recoveries.member_id') + ') t) WHERE id=' + q(row.id) + ' AND member_id=' + q(member) +
      ' AND kind=' + q(row.kind) + ' AND new_value=' + q(contact.value) + ' AND lost_mac=' + q(lostMac) + ' AND id IN (SELECT r.id FROM account_recoveries r WHERE ' + authRecoveryRipe(q, now) + ')' +
      ' AND ' + authAdminSql(q, member) + ' AND ' + authRecoveryUnchanged + ' AND ' + authRecoveryProof(q, session, rest, now) + ' AND ' + authFreeSql(q, contact, member) +
      " AND EXISTS (SELECT 1 FROM account_challenges h WHERE h.purpose='recovery_new' AND h.id=" + q(challenge.id) + ' AND h.session_id=' + q(session.sessionId) + ' AND h.member_id=' + q(member) + ' AND h.contact_mac=' + q(newMac) +
      ' AND h.browser_mac=' + q(challenge.browser_mac) + ' AND h.code_mac=' + q(challenge.code_mac) + ' AND h.used_at IS NULL AND h.verified_at IS NULL AND h.attempts<5 AND h.expires_at>' + q(now) + ') RETURNING id'),
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ',verified_at=' + q(now) + ' WHERE id=' + q(challenge.id) + ' AND ' + done(q)),
    authSql(env, q => 'UPDATE account_contacts SET value=' + q(contact.value) + ',verified_at=' + q(now) + ',created_at=' + q(now) + ',link_hash=NULL,link_expires_at=NULL WHERE member_id=' + q(member) + ' AND kind=' + q(contact.kind) + ' AND ' + done(q)),
    ...(contact.kind === 'email' ? [authSql(env, q => 'UPDATE account_members SET email=' + q(contact.value) + ' WHERE id=' + q(member) + ' AND ' + done(q))] : []),
    authSql(env, q => 'DELETE FROM account_sessions WHERE member_id=' + q(member) + ' AND id<>' + q(session.sessionId) + ' AND ' + done(q)),
    authSql(env, q => 'UPDATE account_sessions SET recovery_at=NULL,recovery_kind=NULL,checked_at=NULL WHERE id=' + q(session.sessionId) + ' AND ' + done(q)),
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ' WHERE used_at IS NULL AND member_id=' + q(member) + ' AND ' + done(q)),
    authSql(env, q => "INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT 'site:email','day'," + q(day) + ',json_array_length(d.notice_to),' + [q(now), q(day + authDayMs + authHourMs)].join(',') + ' FROM account_recoveries d WHERE d.id=' + q(row.id) + ' AND ' + done(q) +
      ' ON CONFLICT(scope,window,bucket) DO UPDATE SET count=count+excluded.count,updated_at=excluded.updated_at')
  ]);
  if (!result[0].results?.length) {
    const still = await authRecoveryRow(env, member, now);
    if (!still || still.id !== row.id) return json({error: 'no_open_request'}, 409);
    if (still.opened_at > now - authRecoveryWaitMs) return json({error: 'too_early'}, 409);
    const why = await authRecoveryRefused(env, session, rest, now);
    if (why) return why;
    const free = await authSql(env, q => 'SELECT 1 AS free WHERE ' + authFreeSql(q, contact, member)).first();
    return free ? authMiss(env, challenge.id) : json({error: 'contact_unavailable'}, 409);
  }
  const notify = () => authRecoveryDone(env, row.id, authRecoveryBudget()).catch(() => {});
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(new Promise(resolve => setTimeout(resolve, 0)).then(notify));
  else await notify();
  return authReply({completed: true}, 200, [authCookie(authChallengeCookie, '', 0)]);
}

const authRecoveryCancelSql = (q, member, now) => "UPDATE account_recoveries SET state='cancelled' WHERE member_id=" + q(member) + " AND state IN ('pending','open') AND NOT " + authRecoveryDead(q, now);

// The member, from any of their sessions, without a code.
async function authRecoveryCancel(request, env, ctx, session) {
  const gone = (await authSql(env, q => authRecoveryCancelSql(q, session.memberId, Date.now()) + ' RETURNING id').all()).results?.[0];
  return gone ? json({cancelled: true}) : json({error: 'no_open_request'}, 409);
}

// Any other Admin, with the normal extra check.
async function authRecoveryAdminCancel(request, env) {
  const match = /^\/api\/account\/members\/([a-f\d-]{36})\/recovery\/cancel$/.exec(new URL(request.url).pathname);
  if (!match) return json({error: 'not_found'}, 404);
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (crossOrigin(request)) return json({error: 'origin_mismatch'}, 403);
  if (!env.DB) return json({error: 'account_store_unavailable'}, 503);
  try {
    const session = await authSession(request, env);
    if (!session) return json({error: 'unauthenticated'}, 401);
    const isAdmin = () => authSql(env, q => 'SELECT 1 AS ok WHERE ' + authAdminSql(q, session.memberId)).first();
    if (!await isAdmin()) return json({error: 'forbidden'}, 403);
    if (!authRecent(session)) return json({error: 'check_required'}, 403);
    const target = match[1], now = Date.now();
    if (target === session.memberId) return json({error: 'own_request'}, 403);
    const gone = (await authSql(env, q => authRecoveryCancelSql(q, target, now) + ' AND ' + authAdminSql(q, session.memberId) +
      ' AND EXISTS (SELECT 1 FROM account_sessions s WHERE s.id=' + q(session.sessionId) + ' AND s.member_id=' + q(session.memberId) + ' AND s.checked_at>' + q(now - authCheckMs) + ') RETURNING id').all()).results?.[0];
    if (gone) return json({cancelled: true});
    const fresh = await authSession(request, env);
    if (!fresh) return json({error: 'unauthenticated'}, 401);
    if (!await isAdmin()) return json({error: 'forbidden'}, 403);
    if (!authRecent(fresh)) return json({error: 'check_required'}, 403);
    const member = await env.DB.prepare('SELECT 1 AS ok FROM account_members WHERE id=?').bind(target).first();
    return json({error: member ? 'no_open_request' : 'not_found'}, member ? 409 : 404);
  } catch { return json({error: 'account_store_unavailable'}, 503); }
}

// Run in the same batch as a revocation: no session, contact link or outstanding code survives it.
function authRevokedStatements(env, memberId) {
  const gone = "EXISTS (SELECT 1 FROM account_members r WHERE r.id=? AND r.status='revoked')";
  return [
    env.DB.prepare('DELETE FROM account_sessions WHERE member_id=? AND ' + gone).bind(memberId, memberId),
    env.DB.prepare('UPDATE account_contacts SET link_hash=NULL,link_expires_at=NULL WHERE member_id=? AND ' + gone).bind(memberId, memberId),
    env.DB.prepare('UPDATE account_challenges SET used_at=? WHERE used_at IS NULL AND member_id=? AND ' + gone).bind(Date.now(), memberId, memberId)
  ];
}

// The verified, unused, unexpired invite challenge this browser holds, else null.
async function authInviteChallenge(request, env) {
  if (!authSecretReady(env)) return null;
  const row = await authOwnChallenge(request, env);
  return row && row.purpose === 'invite' && row.invite_id && row.verified_at !== null && row.used_at === null && row.expires_at > Date.now() ? row : null;
}

// Which invited contact the challenge proved: {kind, value} or null.
async function authInviteContact(env, challenge, invite) {
  const value = challenge.contact_kind === 'email' ? invite.email : invite.phone;
  if (!value || !authEqual(await authMac(env, 'contact', challenge.contact_kind + ':' + value), challenge.contact_mac)) return null;
  return {kind: challenge.contact_kind, value};
}

// Creates member, contacts and session from a pending invite in one batch. Every later statement depends
// on the acceptance id that only the winning UPDATE stores. Returns {cookies, token} or null.
async function authRedeemInvite(env, challenge, invite, contact, tokenHash, name) {
  const now = Date.now(), receipt = crypto.randomUUID(), memberId = crypto.randomUUID(), token = authRandomToken(), sessionHash = await authSha256Hex(token);
  const won = q => 'i.id=' + q(invite.id) + ' AND i.acceptance_id=' + q(receipt);
  const result = await env.DB.batch([
    authSql(env, q => "UPDATE crew_invites SET status='accepted',accepted_by=" + q('member:' + memberId) + ',acceptance_id=' + q(receipt) + ' WHERE id=' + q(invite.id) + ' AND token_hash=' + q(tokenHash) +
      " AND status='pending' AND expires_at>" + q(new Date(now).toISOString()) + ' AND ' + (contact.kind === 'email' ? 'email' : 'phone') + '=' + q(contact.value) +
      " AND (role<>'admin' OR (email IS NOT NULL AND phone IS NOT NULL))" +
      ' AND EXISTS (SELECT 1 FROM account_positions p WHERE p.id=crew_invites.position_id AND p.base_role=crew_invites.role)' +
      " AND EXISTS (SELECT 1 FROM account_challenges h WHERE h.purpose='invite' AND h.invite_id=crew_invites.id AND h.verified_at IS NOT NULL AND h.used_at IS NULL AND h.id=" + q(challenge.id) + ' AND h.expires_at>' + q(now) + ')' +
      " AND NOT EXISTS (SELECT 1 FROM account_contacts f WHERE (f.kind='email' AND f.value=crew_invites.email) OR (f.kind='phone' AND f.value=crew_invites.phone))" +
      " AND NOT EXISTS (SELECT 1 FROM account_members f WHERE lower(f.email)=crew_invites.email AND f.status IN ('active','revoked')) RETURNING id"),
    authSql(env, q => 'UPDATE account_challenges SET used_at=' + q(now) + ' WHERE used_at IS NULL AND invite_id=' + q(invite.id) + ' AND EXISTS (SELECT 1 FROM crew_invites i WHERE ' + won(q) + ')'),
    authSql(env, q => 'INSERT INTO account_members(id,subject,name,email,profile_name,role,position_id,status,version) SELECT ' + [q(memberId), q('member:' + memberId), q(name)].join(',') + ",COALESCE(i.email,'')," + q(name) + ",i.role,i.position_id,'active',1 FROM crew_invites i WHERE " + won(q)),
    ...['email', 'phone'].map(kind => authSql(env, q => 'INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) SELECT ' + [q(memberId), q(kind)].join(',') + ',i.' + kind + ',' + [q(kind === contact.kind ? now : null), q(now)].join(',') + ' FROM crew_invites i WHERE i.' + kind + ' IS NOT NULL AND ' + won(q))),
    authSql(env, q => 'INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) SELECT ' + [q(crypto.randomUUID()), q(sessionHash), q(memberId), q(now), q(now), q(now + authTotalMs), q(now), q(contact.kind)].join(',') + ' FROM crew_invites i WHERE ' + won(q))
  ]);
  if (!result[0].results?.length) return null;
  return {token, cookies: [authCookie(authSessionCookie, token, authTotalMs / 1000), authCookie(authChallengeCookie, '', 0)]};
}
