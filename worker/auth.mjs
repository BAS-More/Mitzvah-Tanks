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
  const handlers = {'start': authStart, 'verify': authVerify, 'sign-out': authSignOut, 'sign-out-everywhere': authSignOutEverywhere, 'options': authOptions};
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

// One batch (one transaction) holds every limit check and write, so concurrent requests
// cannot both slip under a limit. The challenge row is inserted only if the rolling 60 s,
// three-live, per-hour and per-day limits all pass; counters move only if it was inserted,
// and the site counters only if a delivery was reserved (a known contact, under the site caps).
// Known and unknown contacts run the same statements, differing only in bound values.
function authStartStatements(env, d) {
  const params = [];
  const q = value => { params.push(value); return '?'; };
  const count = (scope, window, bucket) =>
    '(SELECT COALESCE((SELECT count FROM account_send_counts WHERE scope=' + q(scope) + ' AND window=' + q(window) + ' AND bucket=' + q(bucket) + '),0))';
  const invite = d.purpose === 'invite';
  // `boot` is 1 only for FIELD_INITIAL_ADMIN_EMAIL while no Admin has ever existed (the owner_bootstrap
  // marker, or any admin row) and no member holds that address. It is the same statement for every
  // contact; only the bound flag differs.
  const known = invite
    ? 'NULL AS member_id, (SELECT id FROM crew_invites WHERE token_hash=' + q(d.tokenHash) + " AND status='pending' AND expires_at>" + q(new Date(d.now).toISOString()) + ' AND ' + (d.contact.kind === 'email' ? 'email' : 'phone') + '=' + q(d.contact.value) + ') AS invite_id, 0 AS boot'
    : '(SELECT c.member_id FROM account_contacts c JOIN account_members m ON m.id=c.member_id WHERE c.kind=' + q(d.contact.kind) + ' AND c.value=' + q(d.contact.value) + " AND c.verified_at IS NOT NULL AND m.status='active') AS member_id, NULL AS invite_id, " +
      'CASE WHEN ' + q(d.initial ? 1 : 0) + '=1 AND ' + authNoAdminEver + ' AND NOT EXISTS (SELECT 1 FROM account_contacts WHERE kind=' + q(d.contact.kind) + ' AND value=' + q(d.contact.value) + ') AND NOT EXISTS (SELECT 1 FROM account_members WHERE lower(email)=' + q(d.contact.value) + ') THEN 1 ELSE 0 END AS boot';
  const email = d.contact.kind === 'email';
  const insert = 'WITH k AS (SELECT ' + known + ') INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,invite_id,browser_mac,code_mac,created_at,expires_at,deliver) SELECT ' +
    [q(d.id), q(d.purpose), q(d.contact.kind), q(d.contactMac)].join(',') + ',k.member_id,k.invite_id,' + [q(d.browserMac), q(d.codeMac), q(d.now), q(d.now + authCodeMs)].join(',') +
    ',CASE WHEN (k.member_id IS NOT NULL OR k.invite_id IS NOT NULL OR k.boot=1) AND ' +
    count('site:all', 'hour', d.hourBucket) + '<' + q(authSiteHourMax) +
    ' AND ' + count('site:all', 'day', d.dayBucket) + '<' + q(authSiteDayMax) +
    (email ? ' AND ' + count('site:email', 'day', d.dayBucket) + '<' + q(authSiteEmailDayMax) : '') + ' THEN 1 ELSE 0 END FROM k WHERE ' +
    'NOT EXISTS (SELECT 1 FROM account_challenges WHERE contact_mac=' + q(d.contactMac) + ' AND created_at>' + q(d.now - authResendMs) + ') AND ' +
    '(SELECT count(*) FROM account_challenges WHERE contact_mac=' + q(d.contactMac) + ' AND expires_at>' + q(d.now) + ' AND used_at IS NULL)<' + q(authLiveMax) + ' AND ' +
    count('contact:' + d.contactMac, 'hour', d.hourBucket) + '<' + q(authHourMax) + ' AND ' + count('contact:' + d.contactMac, 'day', d.dayBucket) + '<' + q(authDayMax) +
    (d.addressMac ? ' AND ' + count('addr:' + d.addressMac, 'hour', d.hourBucket) + '<' + q(authAddressHourMax) : '') +
    ' RETURNING id,member_id,invite_id,deliver';
  const statements = [env.DB.prepare(insert).bind(...params)];
  const bump = (scope, window, bucket, lifetime, onlyDelivered) =>
    env.DB.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) SELECT ?,?,?,1,?,? WHERE EXISTS (SELECT 1 FROM account_challenges WHERE id=?' +
      (onlyDelivered ? ' AND deliver=1' : '') + ') ON CONFLICT(scope,window,bucket) DO UPDATE SET count=count+1,updated_at=excluded.updated_at')
      .bind(scope, window, bucket, d.now, bucket + lifetime + authHourMs, d.id);
  statements.push(bump('contact:' + d.contactMac, 'hour', d.hourBucket, authHourMs, false), bump('contact:' + d.contactMac, 'day', d.dayBucket, authDayMs, false));
  if (d.addressMac) statements.push(bump('addr:' + d.addressMac, 'hour', d.hourBucket, authHourMs, false));
  statements.push(bump('site:all', 'hour', d.hourBucket, authHourMs, true), bump('site:all', 'day', d.dayBucket, authDayMs, true));
  if (email) statements.push(bump('site:email', 'day', d.dayBucket, authDayMs, true));
  if (d.job) statements.push(authJobStatement(env, d.job, d.id));
  return statements;
}

async function authStart(request, env, ctx) {
  if (!authSecretReady(env) || !env.DB) return json({error: 'sign_in_unavailable'}, 503);
  const parsed = await authBody(request);
  if (!parsed.value) return json({error: parsed.status === 415 ? 'expected_json' : 'invalid_request'}, parsed.status);
  const {contact: rawContact, inviteToken} = parsed.value;
  if (inviteToken !== undefined && inviteToken !== null && (typeof inviteToken !== 'string' || inviteToken.length > 200)) return json({error: 'invalid_request'}, 400);
  const contact = authContact(rawContact);
  if (!contact) return json({error: 'invalid_contact'}, 400);
  // Settings, not the contact, decide this answer, so it tells nothing about membership. It comes
  // before any lookup or write.
  if (contact.kind === 'email' && !authEmailReady(env)) return json({error: 'email_unavailable'}, 503);
  if (contact.kind === 'phone' && !await authWhatsAppAvailable(env, Date.now())) return json({error: 'whatsapp_unavailable'}, 503);
  const initialAdmin = authInitialAdmin(env);
  const now = Date.now();
  const id = crypto.randomUUID(), secret = authRandomToken(), code = authRandomCode();
  const invited = typeof inviteToken === 'string';
  const address = authAddressKey(request);
  const statements = authStartStatements(env, {
    id, now, contact, purpose: invited ? 'invite' : 'signin',
    initial: !invited && contact.kind === 'email' && initialAdmin === contact.value,
    tokenHash: invited ? await authSha256Hex(inviteToken) : null,
    contactMac: await authMac(env, 'contact', contact.kind + ':' + contact.value),
    browserMac: await authMac(env, 'browser', secret),
    codeMac: await authMac(env, 'code', id + ':' + code),
    addressMac: address ? await authMac(env, 'address', address) : null,
    hourBucket: Math.floor(now / authHourMs) * authHourMs,
    dayBucket: Math.floor(now / authDayMs) * authDayMs,
    job: await authJobDraft(env, contact, id, code)
  });
  const saved = (await env.DB.batch(statements))[0].results?.[0];
  // Refused by a limit: the same reply. A browser with no challenge cookie gets a decoy of the
  // same shape (it never matches a stored challenge); one that has a cookie keeps its live one.
  if (!saved) {
    const decoy = authCookieValue(request, authChallengeCookie) ? [] : [authCookie(authChallengeCookie, crypto.randomUUID() + '.' + authRandomToken(), authCodeMs / 1000)];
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
    // One conditional UPDATE claims the challenge; of two simultaneous requests only one gets a row.
    const claimed = (await env.DB.prepare('UPDATE account_challenges SET used_at=CASE WHEN purpose=\'invite\' THEN NULL ELSE ? END,verified_at=? WHERE ' + live +
      " AND purpose IN ('signin','invite') AND (member_id IS NOT NULL OR invite_id IS NOT NULL)" +
      ' AND (member_id IS NULL OR EXISTS (SELECT 1 FROM account_contacts k WHERE k.member_id=account_challenges.member_id AND k.kind=account_challenges.contact_kind AND k.value=? AND k.verified_at IS NOT NULL AND k.verified_at<=account_challenges.created_at)) RETURNING purpose,member_id')
      .bind(now, now, id, now, contactValue).all()).results?.[0];
    if (claimed) {
      if (claimed.purpose === 'invite') return authReply({verified: true}, 200);
      try {
        const session = await authCreateSession(env, claimed.member_id);
        return authReply({signedIn: true}, 200, [session, authCookie(authChallengeCookie, '', 0)]);
      } catch (error) {
        if (error?.message !== 'auth_member_inactive') throw error;
        return wrong();
      }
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
    env.DB.prepare("INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at) SELECT ?,?,?,?,?,?,? WHERE " + created + ' AND EXISTS (SELECT 1 FROM account_challenges WHERE id=? AND used_at=?) RETURNING id')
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
// send counters whose window has closed. Members, contacts and invites are never touched.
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
export async function authCreateSession(env, memberId) {
  const token = authRandomToken(), now = Date.now();
  const saved = await env.DB.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at) ' +
    'SELECT ?,?,m.id,?,?,?,CASE WHEN (SELECT count(*) FROM account_contacts WHERE member_id=m.id AND verified_at IS NOT NULL)=1 THEN ? END ' +
    "FROM account_members m WHERE m.id=? AND m.status='active' RETURNING id")
    .bind(crypto.randomUUID(), await authSha256Hex(token), now, now, now + authTotalMs, now, memberId).first();
  if (!saved) throw new Error('auth_member_inactive');
  return authCookie(authSessionCookie, token, authTotalMs / 1000);
}

// {memberId, sessionId, checkedAt} for a live session of an active member, else null.
// Dies at 30 days idle or 90 days in total; last_used_at moves at most hourly.
export async function authSession(request, env) {
  const token = authCookieValue(request, authSessionCookie);
  if (!token || !authTokenPattern.test(token) || !env?.DB) return null;
  const now = Date.now();
  const row = await env.DB.prepare('SELECT s.id,s.member_id,s.checked_at,s.last_used_at FROM account_sessions s JOIN account_members m ON m.id=s.member_id ' +
    "WHERE s.token_hash=? AND s.expires_at>? AND s.last_used_at>? AND m.status='active'").bind(await authSha256Hex(token), now, now - authIdleMs).first();
  if (!row) return null;
  if (row.last_used_at <= now - authHourMs) {
    await env.DB.prepare('UPDATE account_sessions SET last_used_at=? WHERE id=? AND last_used_at<=?').bind(now, row.id, now - authHourMs).run();
  }
  return {memberId: row.member_id, sessionId: row.id, checkedAt: row.checked_at};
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

export function authRelayReady(env) {
  const token = env?.FIELD_AUTH_RELAY_TOKEN;
  if (typeof token !== 'string' || token.length < authSecretMin || !authSecretReady(env)) return false;
  for (const name of Object.keys(env)) {
    if (name !== 'FIELD_AUTH_RELAY_TOKEN' && authOtherSecretName.test(name) && env[name] === token) return false;
  }
  return true;
}

// Constant time: both sides are hashed to equal length before the byte-wise comparison.
export async function authRelayAuthorized(request, env) {
  const provided = (request.headers.get('Authorization') || '').match(/^Bearer ([^\s]{32,512})$/);
  if (!provided || !authRelayReady(env)) return false;
  const [left, right] = await Promise.all([authSha256Hex(env.FIELD_AUTH_RELAY_TOKEN), authSha256Hex(provided[1])]);
  return authEqual(left, right);
}

// True only with the switch on, a usable code token, and a paired heartbeat that reports codes:true
// and is under 60 s old. Reads no member data.
export async function authWhatsAppAvailable(env, nowMs) {
  if (env?.FIELD_AUTH_ENABLE_WHATSAPP !== 'true' || !authRelayReady(env) || !env.DB) return false;
  const fresh = await env.DB.prepare("SELECT 1 AS ok FROM field_wa_heartbeat WHERE singleton=1 AND state='paired' AND codes=1 AND seen_at>?")
    .bind(Math.floor(nowMs / 1000) - authHeartbeatFreshS).first();
  return !!fresh;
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

// Hands the relay the oldest deliverable code, at most once. The single conditional UPDATE both
// claims and erases the sealed values; it succeeds only for an unexpired job whose challenge is
// unused, unverified and under five attempts, and whose phone is still a verified contact of the
// member (not re-verified since the challenge: the same binding as verify). Invite challenges
// have no member. Anything that fails is erased, so a relay outage never delivers a stale code.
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
    const claimed = phone === null ? null : (await env.DB.prepare("UPDATE account_code_jobs SET status='claimed',sealed_phone=NULL,sealed_code=NULL,claimed_at=? WHERE id=? AND status='queued' AND expires_at>? AND EXISTS (" +
      'SELECT 1 FROM account_challenges c WHERE c.id=account_code_jobs.challenge_id AND c.used_at IS NULL AND c.verified_at IS NULL AND c.attempts<5 AND c.expires_at>? AND (c.member_id IS NULL OR EXISTS (' +
      "SELECT 1 FROM account_contacts k WHERE k.member_id=c.member_id AND k.kind='phone' AND k.value=? AND k.verified_at IS NOT NULL AND k.verified_at<=c.created_at))) RETURNING id")
      .bind(nowMs, row.id, nowMs, nowMs, phone).all()).results?.[0];
    if (claimed) return {id: row.id, phone, code};
    // Lost the race (already claimed, so this erase touches nothing) or not deliverable: never offer it again.
    await env.DB.prepare(authJobErase + 'id=?').bind(row.id).run();
  }
  return null;
}
