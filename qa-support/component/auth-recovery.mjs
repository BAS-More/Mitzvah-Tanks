// Replacing a lost Admin contact, through the built Worker (run `npm run build` first).
import {openChallenge} from '../challenge-cookie.mjs';
import {readFileSync as read, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {seedMember, seedContact, sessionCookie} from '../session-fixture.mjs';

const W = await import('../../dist/server/index.js');
const migrations = readdirSync('drizzle').filter(x => x.endsWith('.sql')).sort().map(f => read('drizzle/' + f, 'utf8'));
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Math.floor(Date.now() / DAY) * DAY + HOUR, origin = 'https://mitzvah.test';
const DUE = T0 + DAY, END = DUE + 7 * DAY;
let clock = T0;
Date.now = () => clock;
// Every outbound request. A code is one message object; a notice is one array (Resend's batch endpoint).
let mail = [], mailMode = 'ok', onMail = null;
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  mail.push({url: String(url), body, key: init.headers['Idempotency-Key']});
  const forced = onMail ? await onMail(body) : null;   // a status to answer with
  if (forced) return new Response('{}', {status: forced});
  if (mailMode === 'throw') throw new Error('network');
  return new Response(mailMode === '304' ? null : '{}', {status: mailMode === 'ok' ? 200 : Number(mailMode)});
};
const notices = () => mail.filter(m => Array.isArray(m.body));
const recipients = m => m.body.map(x => x.to).flat();
const mailed = to => { const m = mail.findLast(x => !Array.isArray(x.body) && x.body.to[0] === to); return m && /(?<!\d)(\d{6})(?!\d)/.exec(m.body.text)[1]; };
const wrong = c => String((Number(c) + 1) % 1e6).padStart(6, '0');

function makeHost(extra = {}) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const text of migrations) sql.exec(text);
  const h = {sql, yield: false, before: null, n: (q, ...a) => sql.prepare(q).get(...a)?.n};
  // Runs h.before.run once, just before the first statement matching h.before.match: a change between read and write.
  const tick = async queries => {
    if (h.yield) await new Promise(r => setImmediate(r));
    if (h.before && queries.some(q => h.before.match.test(q))) { const f = h.before.run; h.before = null; await f(); }
  };
  const stmt = (q, v = []) => {
    const run = () => ({results: sql.prepare(q).all(...v), success: true, meta: {}});
    return {q, bind: (...a) => stmt(q, a), execute: run, all: async () => { await tick([q]); return run(); }, run: async () => { await tick([q]); return run(); },
      first: async () => { await tick([q]); return sql.prepare(q).get(...v) ?? null; }};
  };
  h.DB = {prepare: q => stmt(q), async batch(items) {
    await tick(items.map(i => i.q));
    sql.exec('BEGIN');
    try { const r = items.map(i => i.execute()); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; }
  }};
  h.env = {DB: h.DB, FIELD_AUTH_SECRET: 'test-secret-'.padEnd(44, 's'), FIELD_EMAIL_API_KEY: 'fake-'.padEnd(20, 'k'), FIELD_EMAIL_FROM: 'x <x@example.invalid>',
    FIELD_AUTH_ENABLE_WHATSAPP: 'true', FIELD_AUTH_RELAY_TOKEN: 'relay-'.padEnd(44, 'q'), FIELD_JOBS_TOKEN: 'jobs-'.padEnd(44, 'j'), ...extra};
  sql.exec("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes) VALUES(1,'paired','GOWS',99999999999,1)");
  h.ids = {};
  h.person = (key, role = 'driver', contacts = {email: key + '@example.com'}, status = 'active') => {
    const id = h.ids[key] = randomUUID();
    seedMember(sql, {id, subject: 'member:' + id, name: key, email: contacts.email || '', role, status});
    for (const [kind, value] of Object.entries(contacts)) seedContact(sql, id, kind, value, T0 - DAY);
    return id;
  };
  h.as = async (key, opts = {}) => {
    const b = new Browser(h);
    const cookie = await sessionCookie(sql, h.ids[key], {createdAt: clock, checkedAt: null, signedInKind: 'email', ...opts});
    b.jar.set('__Host-mt_session', cookie.split('=')[1]);
    b.sessionId = sql.prepare('SELECT id FROM account_sessions WHERE member_id=? ORDER BY rowid DESC LIMIT 1').get(h.ids[key]).id;
    return b;
  };
  h.row = () => sql.prepare('SELECT * FROM account_recoveries ORDER BY rowid DESC LIMIT 1').get();
  h.rows = () => h.n('SELECT count(*) n FROM account_recoveries');
  h.contacts = key => Object.fromEntries(sql.prepare('SELECT kind,value FROM account_contacts WHERE member_id=?').all(h.ids[key]).map(r => [r.kind, r.value]));
  h.sent = () => h.n("SELECT COALESCE(sum(count),0) n FROM account_send_counts WHERE scope='site:email' AND window='day'");
  h.emailCount = (count, at) => sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES('site:email','day',?,?,1,?) ON CONFLICT DO UPDATE SET count=excluded.count").run(Math.floor(at / DAY) * DAY, count, END);
  h.world = () => JSON.stringify(['account_recoveries', 'account_contacts', 'account_members', 'account_sessions', 'account_send_counts'].map(n => sql.prepare('SELECT * FROM ' + n + (n === 'account_send_counts' ? ' WHERE count>0' : '') + ' ORDER BY rowid').all()));
  h.tries = key => h.n("SELECT COALESCE(sum(count),0) n FROM account_send_counts WHERE scope=?", 'recovery:' + h.ids[key]);
  h.proofOf = b => ({...sql.prepare('SELECT recovery_at,recovery_kind FROM account_sessions WHERE id=?').get(b.sessionId)});
  sql.exec("INSERT INTO account_positions(id,name,name_key,base_role,builtin) VALUES('admin','Admin','admin','admin',1),('driver','Driver','driver','driver',1)");
  h.person('ava', 'admin', {email: 'ava@example.com', phone: '61400000001'});
  h.person('ben', 'admin', {email: 'ben@example.com', phone: '61400000002'});
  h.person('cid', 'admin', {email: 'cid@example.com', phone: '61400000003'});
  h.person('dan');
  return h;
}
class Browser {
  constructor(h) { this.h = h; this.jar = new Map(); }
  async call(path, body, method = body === undefined ? 'GET' : 'POST', headers = {}, {hold = false} = {}) {
    const pending = [], cookie = [...this.jar].map(([k, v]) => k + '=' + v).join('; ');
    const res = await W.default.fetch(new Request(origin + path, {method, headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {Cookie: cookie} : {}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body)}), this.h.env, {waitUntil: p => pending.push(p)});
    const text = await res.text();
    const cookies = res.headers.getSetCookie();
    for (const c of cookies) { const pair = c.split('; ')[0], i = pair.indexOf('='); if (c.includes('Max-Age=0')) this.jar.delete(pair.slice(0, i)); else this.jar.set(pair.slice(0, i), pair.slice(i + 1)); }
    if (hold) this.pending = pending; else await Promise.all(pending);
    let json = null; try { json = JSON.parse(text); } catch {}
    return {status: res.status, json, text, cookies, error: json?.error};
  }
  get challenge() { return openChallenge(this.jar.get('__Host-mt_challenge'), this.h.env.FIELD_AUTH_SECRET).split('.')[0] || undefined; }
  async setCode(code = '135790') { this.h.sql.prepare('UPDATE account_challenges SET code_mac=? WHERE id=?').run(await W.authMac(this.h.env, 'code', this.challenge + ':' + code), this.challenge); return code; }
  twin() { const x = new Browser(this.h); x.jar = new Map(this.jar); x.sessionId = this.sessionId; return x; }
}
const R = '/api/account/contacts/recovery';
const expect = (r, status, error) => { assert.equal(r.status, status, r.text); if (error) assert.equal(r.error, error, r.text); return r; };
let passed = 0;
// Waits, in real time (the test clock is frozen), until a hook has been reached. A hook that never fires fails that test within seconds, so ALL mode goes on.
const until = async (ready, what, ms = 3000) => { const end = performance.now() + ms; while (!ready()) { if (performance.now() > end) throw new Error('the hook was never reached: ' + what); await new Promise(r => setImmediate(r)); } };
await assert.rejects(until(() => false, 'self-check', 20), /never reached: self-check/);
async function t(name, fn) { clock = T0; mail = []; mailMode = 'ok'; onMail = null; try { await fn(); passed++; } catch (e) { e.message = '[' + name + '] ' + e.message; if (process.env.ALL) { console.log('FAIL', e.message.slice(0, 400).replace(/\n/g, ' ')); process.exitCode = 1; } else throw e; } }

// A code entered on the remaining contact, for a lost contact of kind `lost`.
async function proof(b, lost = 'phone') {
  expect(await b.call(R + '/code', {kind: lost}), 202);
  expect(await b.call(R + '/check', {code: await b.setCode()}), 200);
  return b;
}
const NEW = {phone: '+61 400 000 099', email: 'fresh@example.com'};
const stored = {phone: '61400000099', email: 'fresh@example.com'};
const start = (b, lost = 'phone', value = NEW[lost]) => b.call(R, {kind: lost, value});
async function opened(h, lost = 'phone', who = 'ava') {
  const b = await proof(await h.as(who, {signedInKind: lost === 'phone' ? 'email' : 'phone'}), lost);
  expect(await start(b, lost), 201);
  return b;
}
// Proof and a code on the new contact at `at`; only the complete call is left.
async function ready(h, b, lost = 'phone', at = DUE) {
  clock = at;
  await proof(b, lost);
  expect(await b.call(R + '/new-code', {}), 202);
  return b.setCode('246802');
}
const complete = (b, code = '246802', o) => b.call(R + '/complete', {code}, 'POST', {}, o);
const ageRequest = (h, openedAt) => h.sql.prepare('UPDATE account_recoveries SET opened_at=?').run(openedAt);
const adminCancel = (b, id) => b.call('/api/account/members/' + id + '/recovery/cancel', {});
const signIn = async (h, contact) => {
  const b = new Browser(h);
  expect(await b.call('/api/auth/start', {contact}), 202);
  return expect(await b.call('/api/auth/verify', {code: await b.setCode()}), 200);
};

// ===== the whole path =====
for (const lost of ['phone', 'email']) await t('start, wait, complete: ' + lost, async () => {
  const h = makeHost(), b = await opened(h, lost), other = await h.as('ava');
  const before = h.contacts('ava');
  const own = expect(await b.call(R), 200).json.recovery;
  assert.deepEqual(own, {kind: lost, value: stored[lost], startedAt: new Date(T0).toISOString(), readyAt: new Date(DUE).toISOString(), expiresAt: new Date(END).toISOString()});
  assert.deepEqual(h.contacts('ava'), before, 'nothing changes at start');
  await ready(h, b, lost);
  mail = [];
  const r = expect(await complete(b), 200);
  assert.deepEqual(r.json, {completed: true});
  assert.deepEqual(h.contacts('ava'), {...before, [lost]: stored[lost]});
  assert.equal(h.sql.prepare('SELECT verified_at FROM account_contacts WHERE member_id=? AND kind=?').get(h.ids.ava, lost).verified_at, DUE);
  assert.equal(h.sql.prepare('SELECT email FROM account_members WHERE id=?').get(h.ids.ava).email, h.contacts('ava').email);
  assert.equal(h.row().state, 'completed');
  expect(await other.call('/api/account/session'), 401);
  assert.equal(expect(await b.call('/api/account/session'), 200).json.recovery, undefined);
  assert.deepEqual(expect(await b.call(R), 200).json, {recovery: null});
  assert.equal(notices().length, 1);
  assert.deepEqual(recipients(notices()[0]).sort(), ['ava@example.com', 'ben@example.com', 'cid@example.com']);
  clock += 2 * MIN; await signIn(h, NEW[lost]);
  const old = new Browser(h); expect(await old.call('/api/auth/start', {contact: lost === 'phone' ? '+' + before.phone : before.email}), 202);
  expect(await old.call('/api/auth/verify', {code: await old.setCode()}), 401);
});

// ===== the single code =====
await t('the code goes only to the remaining contact and authorises only this request', async () => {
  const h = makeHost(), b = await h.as('ava');
  const r = expect(await b.call(R + '/code', {kind: 'phone'}), 202);
  assert.deepEqual(r.json, {sent: true, kind: 'email'});
  expect(await b.call(R + '/check', {code: mailed('ava@example.com')}), 200);
  assert.equal(h.sql.prepare('SELECT checked_at FROM account_sessions WHERE id=?').get(b.sessionId).checked_at, null);
  const before = h.world(), dan = h.ids.dan;
  const gated = [['/api/account/members', {id: dan, version: 1, status: 'revoked'}], ['/api/account/members/' + dan, {version: 1, status: 'revoked'}, 'PATCH'],
    ['/api/account/members/' + dan + '/contact', {kind: 'email', value: 'q@example.com'}], ['/api/account/contacts', {kind: 'phone', value: '+61400000098'}],
    ['/api/account/contacts/verify', {kind: 'phone', value: '+61400000098', code: '123456'}], ['/api/invites', {email: 'n@example.com', role: 'driver'}],
    ['/api/account/positions', {name: 'X', baseRole: 'driver'}], ['/api/account/members/' + h.ids.ben + '/recovery/cancel', {}]];
  for (const [path, body, method] of gated) expect(await b.call(path, body, method), 403, 'check_required');
  assert.equal(h.world(), before);
  expect(await start(b), 201);
  for (const [path, body, method] of gated) expect(await b.call(path, body, method), 403, 'check_required');
});
await t('neither a sign-in, a strict check nor another session stands in for the code, and the code opens nothing else', async () => {
  const h = makeHost();
  expect(await start(await h.as('ava', {checkedAt: T0})), 403, 'recovery_code_required');
  const signed = new Browser(h); expect(await signed.call('/api/auth/start', {contact: 'ava@example.com'}), 202);
  const viaSignIn = await h.as('ava'); viaSignIn.jar.set('__Host-mt_challenge', signed.jar.get('__Host-mt_challenge'));
  expect(await viaSignIn.call(R + '/check', {code: mailed('ava@example.com')}), 401, 'wrong_or_expired_code');
  expect(await signed.call('/api/auth/verify', {code: mailed('ava@example.com')}), 200);
  expect(await start(signed), 403, 'recovery_code_required');
  clock += 2 * MIN;
  const a = await proof(await h.as('ava')), sibling = await h.as('ava');
  expect(await start(sibling), 403, 'recovery_code_required');
  expect(await start(a, 'email'), 403, 'recovery_code_required');          // the email code may replace only the phone
  clock += 2 * MIN;
  const c = await h.as('ava', {signedInKind: 'phone'}); expect(await c.call(R + '/code', {kind: 'phone'}), 202);
  const code = await c.setCode();
  expect(await c.call('/api/auth/verify', {code}), 401);                   // and the code opens no session or strict check
  expect(await c.call('/api/auth/check/verify', {code}), 401);
  const cross = await h.as('ava'); cross.jar.set('__Host-mt_challenge', c.jar.get('__Host-mt_challenge'));
  expect(await cross.call(R + '/check', {code}), 401);                     // nor works in another session
  assert.equal(h.rows(), 0);
});
await t('a strict-check code is not accepted as the code', async () => {
  const h = makeHost(), b = await h.as('ava', {signedInKind: 'phone'});
  expect(await b.call('/api/auth/check/start', {}), 202); const code = await b.setCode();
  expect(await b.call(R + '/check', {code}), 401, 'wrong_or_expired_code');
  expect(await start(b), 403, 'recovery_code_required');
});
await t('the code is single use, expires in ten minutes, allows five tries, and needs the contact unchanged', async () => {
  const h = makeHost(), b = await h.as('ava');
  expect(await b.call(R + '/code', {kind: 'phone'}), 202); let code = await b.setCode();
  const cookie = b.jar.get('__Host-mt_challenge');
  expect(await b.call(R + '/check', {code}), 200); b.jar.set('__Host-mt_challenge', cookie);
  expect(await b.call(R + '/check', {code}), 401);
  clock += 2 * MIN; expect(await b.call(R + '/code', {kind: 'phone'}), 202); code = await b.setCode();
  clock += 10 * MIN; expect(await b.call(R + '/check', {code}), 401);
  expect(await b.call(R + '/code', {kind: 'phone'}), 202); code = await b.setCode();
  for (let i = 0; i < 5; i++) expect(await b.call(R + '/check', {code: wrong(code)}), 401);
  expect(await b.call(R + '/check', {code}), 401);
  for (const sql of ["UPDATE account_contacts SET value='moved@example.com' WHERE value='ava@example.com'", "UPDATE account_contacts SET verified_at=NULL WHERE value='ava@example.com'",
    'UPDATE account_contacts SET verified_at=' + (T0 + 1) + " WHERE value='ava@example.com'", 'DELETE FROM account_sessions', "UPDATE account_members SET role='driver' WHERE name='ava'"]) {
    clock = T0; const g = makeHost(), c = await h2(g); g.before = {match: /purpose='recovery' AND/, run: () => g.sql.exec(sql)};
    const r = await c.call(R + '/check', {code: '135790'}); assert.equal(r.status, 401, sql); assert.equal(g.before, null, 'the race ran'); assert.equal(g.n('SELECT count(*) n FROM account_sessions WHERE recovery_at IS NOT NULL'), 0, sql);
  }
  async function h2(g) { const c = await g.as('ava'); expect(await c.call(R + '/code', {kind: 'phone'}), 202); await c.setCode(); return c; }
});
await t('code age at 15 minutes, at start and at completion; the start uses the code up', async () => {
  for (const [age, status] of [[15 * MIN - 1, 201], [15 * MIN, 403]]) {
    clock = T0; const h = makeHost(), b = await proof(await h.as('ava')); clock = T0 + age;
    expect(await start(b), status, status === 403 ? 'recovery_code_required' : undefined); assert.equal(h.rows(), status === 201 ? 1 : 0);
  }
  for (const [age, status] of [[15 * MIN - 1, 200], [15 * MIN, 403]]) {
    clock = T0; const h = makeHost(), b = await opened(h); clock = DUE; await proof(b); clock = DUE + 10 * MIN;
    expect(await b.call(R + '/new-code', {}), 202); await b.setCode('246802'); clock = DUE + age;
    expect(await complete(b), status, status === 403 ? 'recovery_code_required' : undefined);
  }
  clock = T0; const h = makeHost(), b = await opened(h); expect(await b.call(R + '/cancel', {}), 200);
  expect(await start(b), 403, 'recovery_code_required');
});

// ===== who =====
await t('who may start: only an active Admin with two verified contacts', async () => {
  const h = makeHost({FIELD_AUTH_ENABLE_WHATSAPP: 'false'});
  h.person('solo', 'admin', {email: 'solo@example.com'}); h.person('two', 'driver', {email: 'two@example.com', phone: '61400000012'});
  h.person('half', 'admin', {email: 'half@example.com'}); h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,'phone','61400000013',NULL,1)").run(h.ids.half);
  for (const [path, body] of [[R, {kind: 'phone', value: NEW.phone}], [R + '/code', {kind: 'phone'}], [R + '/check', {code: '123456'}], [R + '/new-code', {}], [R + '/complete', {code: '123456'}], [R + '/cancel', {}]]) {
    expect(await new Browser(h).call(path, body), 401, 'unauthenticated');
    expect(await (await h.as('two')).call(path, body), 403, 'forbidden');
  }
  expect(await (await h.as('two')).call(R), 403, 'forbidden'); expect(await new Browser(h).call(R), 401, 'unauthenticated');
  for (const key of ['solo', 'half']) { const b = await h.as(key); expect(await b.call(R + '/code', {kind: 'phone'}), 409, 'two_contacts_required'); expect(await start(b), 409, 'two_contacts_required'); }
  const gone = await h.as('ben'); h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id=?").run(h.ids.ben);
  expect(await gone.call(R + '/code', {kind: 'phone'}), 401, 'unauthenticated');
  assert.equal(h.rows(), 0); assert.equal(notices().length, 0);
});
await t('start is guarded in its write: role, status, contacts, session and code all rechecked', async () => {
  for (const change of ["UPDATE account_members SET role='driver' WHERE id=?", "UPDATE account_members SET status='revoked',role=NULL WHERE id=?", "UPDATE account_members SET position_id='driver' WHERE id=?", "UPDATE account_contacts SET verified_at=NULL WHERE kind='phone' AND member_id=?", "UPDATE account_contacts SET verified_at=NULL WHERE kind='email' AND member_id=?",
    "UPDATE account_contacts SET value='x@example.com' WHERE kind='email' AND member_id=?", "UPDATE account_contacts SET value='61400000077' WHERE kind='phone' AND member_id=?", 'UPDATE account_sessions SET recovery_at=NULL WHERE member_id=?', "UPDATE account_sessions SET recovery_kind='phone' WHERE member_id=?",
    'UPDATE account_sessions SET recovery_at=' + (T0 - 15 * MIN) + ' WHERE member_id=?', 'UPDATE account_sessions SET recovery_at=' + (T0 + 1) + ' WHERE member_id=?', 'UPDATE account_sessions SET expires_at=' + T0 + ' WHERE member_id=?', 'DELETE FROM account_sessions WHERE member_id=?',
    'UPDATE account_contacts SET verified_at=' + (T0 + 1) + " WHERE kind='email' AND member_id=?"]) {
    clock = T0; mail = []; const h = makeHost(), b = await proof(await h.as('ava'));
    h.before = {match: /INSERT INTO account_recoveries/, run: () => h.sql.prepare(change).run(h.ids.ava)};
    const r = await start(b); assert.ok(r.status >= 400 && r.status < 500, change + ' ' + r.text); assert.equal(h.before, null); assert.equal(h.rows(), 0, change); assert.equal(notices().length, 0, change);
  }
});
await t('bad input, unknown routes, wrong methods and cross-site requests', async () => {
  const h = makeHost(), b = await proof(await h.as('ava'));
  for (const body of [{kind: 'phone', value: 'x@example.com'}, {kind: 'phone', value: '12'}, {kind: 'fax', value: NEW.phone}, {kind: 'phone'}, {}]) expect(await b.call(R, body), 400, 'invalid_contact');
  expect(await b.call(R, {kind: 'phone', value: '0400 000 001'}), 409, 'same_contact');
  for (const body of [{}, {kind: 'fax'}, {kind: 1}]) expect(await b.call(R + '/code', body), 400, 'invalid_request');
  for (const code of [undefined, 5, 'x'.repeat(65)]) { expect(await b.call(R + '/check', {code}), 400, 'invalid_request'); expect(await b.call(R + '/complete', {code}), 400, 'invalid_request'); }
  expect(await b.call(R, {kind: 'phone', value: NEW.phone}, 'POST', {'Content-Type': 'text/plain'}), 415, 'expected_json');
  expect(await b.call(R + '/nope', {}), 404); expect(await b.call(R + '/start'), 404);
  expect(await b.call(R + '/cancel'), 405); expect(await b.call(R, {}, 'PUT'), 405); expect(await b.call(R + '/complete', {}, 'DELETE'), 405);
  // Recoveries, contacts, members, sessions, allowances and the proof (the challenges) are all compared, right after the six cross-site requests.
  const state = () => h.world() + JSON.stringify(h.sql.prepare('SELECT * FROM account_challenges ORDER BY rowid').all()), before = state();
  for (const p of ['', '/code', '/check', '/new-code', '/complete', '/cancel']) expect(await b.call(R + p, {kind: 'phone', value: NEW.phone, code: '123456'}, 'POST', {origin: 'https://evil.test'}), 403, 'origin_mismatch');
  assert.equal(state(), before, 'cross-site requests changed nothing: no proof used, no allowance charged, no row written'); assert.equal(h.rows(), 0);
  const ben = await h.as('ben', {checkedAt: T0}), mark = state();
  expect(await ben.call('/api/account/members/' + h.ids.ava + '/recovery/cancel', {}, 'POST', {origin: 'https://evil.test'}), 403, 'origin_mismatch');
  assert.equal(state(), mark); assert.equal(h.rows(), 0);
  h.env.FIELD_AUTH_SECRET = 'short'; expect(await b.call(R, {kind: 'phone', value: NEW.phone}), 503, 'sign_in_unavailable');
});

// ===== one open request =====
await t('one open request per member, also under concurrency, with one notice', async () => {
  const h = makeHost(), b = await opened(h);
  clock += 2 * MIN; await proof(b); expect(await start(b, 'phone', '+61400000055'), 409, 'request_open');
  assert.equal(h.rows(), 1); assert.equal(notices().length, 1);
  clock = T0; mail = []; const g = makeHost(), c = await proof(await g.as('ava')); g.yield = true;
  const out = await Promise.all([1, 2, 3, 4].map(() => start(c.twin())));
  assert.equal(out.filter(r => r.status === 201).length, 1); assert.ok(out.every(r => [201, 403, 409].includes(r.status)), 'the rest: already open, or the code used up'); assert.equal(g.rows(), 1); assert.equal(notices().length, 1);
  g.yield = false; await opened(g, 'phone', 'ben'); assert.equal(g.rows(), 2);      // another member's request is separate
});
await t('a finished, cancelled or expired request makes room for a new one', async () => {
  const h = makeHost(), b = await opened(h); expect(await b.call(R + '/cancel', {}), 200);
  clock += 2 * MIN; await proof(b); expect(await start(b), 201);
  ageRequest(h, clock - 8 * DAY - 1); clock += 2 * MIN; await proof(b); assert.deepEqual((await b.call(R)).json, {recovery: null});
  expect(await start(b), 201); assert.equal(h.n("SELECT count(*) n FROM account_recoveries WHERE state='open'"), 1);
  // at its last millisecond it still holds the place
  ageRequest(h, clock + 2 * MIN - 8 * DAY); clock += 2 * MIN; await proof(b); expect(await start(b), 409, 'request_open');
});
await t('three starts a day per member, counted when the request is stored, whatever becomes of it', async () => {
  // Opened, then cancelled.
  const h = makeHost();
  for (let i = 0; i < 3; i++) { const b = await opened(h); expect(await b.call(R + '/cancel', {}), 200); assert.equal(h.tries('ava'), i + 1); clock += 15 * MIN; }
  clock += HOUR; const b = await proof(await h.as('ava')), n = notices().length;
  expect(await start(b), 429, 'too_many_requests'); assert.equal(notices().length, n); assert.notEqual(h.proofOf(b).recovery_at, null);
  await opened(h, 'phone', 'ben');
  clock = T0 + DAY; await opened(h);
  // Cancelled while the notice is on its way: each code gives one notice, each day three.
  clock = T0; mail = []; const g = makeHost();
  for (let i = 0; i < 4; i++) {
    const c = await proof(await g.as('ava')); onMail = async body => { if (!Array.isArray(body)) return; onMail = null; expect(await c.twin().call(R + '/cancel', {}), 200); };
    expect(await start(c), i < 3 ? 409 : 429, i < 3 ? 'request_cancelled' : 'too_many_requests'); onMail = null; assert.equal(g.tries('ava'), Math.min(i + 1, 3)); assert.equal(notices().length, Math.min(i + 1, 3));
    if (i < 3) { assert.equal(g.proofOf(c).recovery_at, null); for (let k = 0; k < 5; k++) expect(await start(c), 403, 'recovery_code_required'); }
    clock += 15 * MIN;
  }
  assert.equal(g.sent(), 4 + 9, 'four codes and three notices of three');
});
await t('whatever leaves a doubt that something was sent keeps the place in the count, the code and the allowance spent', async () => {
  for (const mode of ['500', '503', '402', '405', '408', '409', '410', '425', '429', '451', '499', '304', 'throw']) {
    clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), was = h.sent(); mailMode = mode;
    expect(await start(b), 503, 'email_unavailable');
    assert.equal(h.tries('ava'), 1, mode); assert.equal(h.sent(), was + 3, mode); assert.deepEqual(h.proofOf(b), {recovery_at: null, recovery_kind: null}, mode); assert.equal(h.row().state, 'cancelled', mode);
    for (let i = 0; i < 5; i++) expect(await start(b), 403, 'recovery_code_required');
    assert.equal(notices().length, 1, mode);
  }
  // A loop of fresh codes against a failing provider ends at three.
  clock = T0; mail = []; const h = makeHost(), out = [];
  for (let i = 0; i < 5; i++) { mailMode = 'ok'; const b = await proof(await h.as('ava')); mailMode = '500'; out.push((await start(b)).status); clock += 15 * MIN; }
  assert.deepEqual(out, [503, 503, 503, 429, 429]); assert.equal(notices().length, 3);
  clock = T0; mail = []; mailMode = 'ok'; const g = makeHost(), k = await proof(await g.as('ava')); mailMode = '429'; for (let i = 0; i < 200; i++) await start(k); assert.equal(notices().length, 1);
});
await t('a clear refusal gives everything back, unless the request was cancelled or the session ended meanwhile', async () => {
  for (const mode of ['400', '401', '403', '404', '413', '422']) {
    clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), before = h.world(); mailMode = mode;
    expect(await start(b), 503, 'email_unavailable'); assert.equal(h.world(), before, mode);
    const at = h.proofOf(b); clock += MIN; expect(await start(b), 503); assert.deepEqual(h.proofOf(b), at, 'the code keeps its age'); mailMode = 'ok'; expect(await start(b), 201);
    assert.equal(new Set(notices().map(m => m.key)).size, notices().length, 'another request, another key');
  }
  const ends = {
    cancel: async (h, b) => expect(await b.twin().call(R + '/cancel', {}), 200),
    'sign out': h => h.sql.prepare('DELETE FROM account_sessions WHERE member_id=?').run(h.ids.ava),
    'another code entered': (h, b) => h.sql.prepare("UPDATE account_sessions SET recovery_at=?,recovery_kind='phone' WHERE id=?").run(clock, b.sessionId)
  };
  for (const [name, end] of Object.entries(ends)) {
    clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), was = h.sent(); mailMode = '422';
    onMail = async body => { if (Array.isArray(body)) { onMail = null; clock += 1; await end(h, b); } };
    expect(await start(b), 503, 'email_unavailable'); assert.equal(h.sent(), was, name + ': nothing was sent');
    if (name === 'another code entered') { assert.deepEqual(h.proofOf(b), {recovery_at: T0 + 1, recovery_kind: 'phone'}, 'not overwritten by the older one'); continue; }
    assert.equal(h.tries('ava'), 1, name); assert.equal(h.row().state, 'cancelled', name); if (name === 'cancel') assert.equal(h.proofOf(b).recovery_at, null);
  }
});
await t('a start that loses to another changes nothing', async () => {
  const h = makeHost(), a = await proof(await h.as('ava')); clock += 2 * MIN; const b = await proof(await h.as('ava')); let held;
  onMail = async body => { if (!Array.isArray(body)) return; onMail = null; const before = h.world(); expect(await start(b), 409, 'request_open'); assert.equal(h.world(), before); held = h.proofOf(b).recovery_at; };
  expect(await start(a), 201); assert.equal(held, T0 + 2 * MIN); assert.equal(h.proofOf(b).recovery_at, T0 + 2 * MIN); assert.equal(h.proofOf(a).recovery_at, null); assert.equal(h.tries('ava'), 1); assert.equal(notices().length, 1);
  clock = T0; mail = []; const g = makeHost(), cs = []; for (let i = 0; i < 3; i++) { cs.push(await proof(await g.as('ava'))); clock += 2 * MIN; }
  g.yield = true; const out = await Promise.all(cs.map(c => start(c))); g.yield = false;
  assert.deepEqual(out.map(r => r.status).sort(), [201, 409, 409]); assert.equal(g.tries('ava'), 1); assert.equal(notices().length, 1);
  assert.deepEqual(cs.map(c => g.proofOf(c).recovery_at === null), out.map(r => r.status === 201));
});
await t('a session that ends while the notice is on its way does not open the request', async () => {
  const ends = {
    'sign out everywhere': async (h, b) => expect(await b.twin().call('/api/auth/sign-out-everywhere', {}), 200),
    'sign out': async (h, b) => expect(await b.twin().call('/api/auth/sign-out', {}), 200),
    expired: (h, b) => h.sql.prepare('UPDATE account_sessions SET expires_at=? WHERE id=?').run(clock, b.sessionId),
    idle: (h, b) => h.sql.prepare('UPDATE account_sessions SET last_used_at=? WHERE id=?').run(clock - 30 * DAY, b.sessionId),
    'moved to someone else': (h, b) => h.sql.prepare('UPDATE account_sessions SET member_id=? WHERE id=?').run(h.ids.ben, b.sessionId)
  };
  for (const [name, end] of Object.entries(ends)) {
    clock = T0; mail = []; const h = makeHost(), b = await proof(await h.as('ava')), keep = await h.as('ava');
    onMail = async body => { if (Array.isArray(body)) { onMail = null; await end(h, b); } };
    const r = await start(b); assert.equal(r.status, 401, name + r.text);
    assert.equal(h.row().state, 'cancelled', name); assert.equal(h.tries('ava'), 1, name); assert.equal(h.sent(), 4, name);
  }
});
await t('the start is handed to waitUntil before the notice goes, until the request is decided', async () => {
  const run = async (mode, state) => {
    clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), held = []; let release, seen = null; mailMode = mode;
    onMail = async body => { if (!Array.isArray(body)) return; seen = held.length; await new Promise(r => { release = r; }); };
    const reply = W.authContactsRequest(new Request(origin + R, {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: [...b.jar].map(([k, v]) => k + '=' + v).join('; ')}, body: JSON.stringify({kind: 'phone', value: NEW.phone})}), h.env, {waitUntil: p => held.push(p)});
    await until(() => release, 'the notice mail');
    assert.equal(seen, 1); onMail = null; let done = false; held[0].then(() => { done = true; }); await new Promise(r => setImmediate(r)); assert.equal(done, false); assert.equal(h.row().state, 'pending');
    release(); await held[0]; assert.equal(h.row().state, state); await reply;
  };
  await run('ok', 'open'); await run('500', 'cancelled');
  // A database failure afterwards: the promise given to the platform does not reject, and nothing opens.
  clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), held = [];
  h.before = {match: /SET state='open'/, run: () => { throw new Error('gone'); }};
  const r = await W.authContactsRequest(new Request(origin + R, {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: [...b.jar].map(([k, v]) => k + '=' + v).join('; ')}, body: JSON.stringify({kind: 'phone', value: NEW.phone})}), h.env, {waitUntil: p => held.push(p)});
  assert.equal(r.status, 503); await Promise.all(held); assert.equal(h.row().state, 'pending'); assert.equal(h.tries('ava'), 1);
  // and a host without ctx
  clock = T0; const g = makeHost(), c = await proof(await g.as('ava'));
  assert.equal((await W.authContactsRequest(new Request(origin + R, {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: [...c.jar].map(([k, v]) => k + '=' + v).join('; ')}, body: JSON.stringify({kind: 'phone', value: NEW.phone})}), g.env)).status, 201);
});

// ===== notices =====
await t('notice recipients: other active Admins with a verified email, own remaining email, lost email; nobody else, once each', async () => {
  const build = () => {
    const h = makeHost(); h.person('gone', 'admin', {email: 'gone@example.com'}, 'revoked'); h.person('unv', 'admin', {phone: '61400000031'}); h.person('org', 'organiser');
    h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,'email','unv@example.com',NULL,1)").run(h.ids.unv); return h;
  };
  for (const lost of ['phone', 'email']) {
    clock = T0; mail = []; const h = build(), b = await opened(h, lost);
    assert.equal(notices().length, 1); const m = notices()[0];
    assert.equal(m.url, 'https://api.resend.com/emails/batch');
    assert.deepEqual(recipients(m).sort(), ['ava@example.com', 'ben@example.com', 'cid@example.com'], lost);
    assert.ok(m.body.every(x => x.to.length === 1), 'one person per message');
    await ready(h, b, lost); mail = []; expect(await complete(b), 200);
    assert.deepEqual(recipients(notices()[0]).sort(), ['ava@example.com', 'ben@example.com', 'cid@example.com'], lost + ' again');
    assert.equal(h.n("SELECT count(*) n FROM account_code_jobs j JOIN account_challenges c ON c.id=j.challenge_id WHERE c.purpose NOT IN ('recovery','recovery_new')"), 0, 'no phone notice');
    assert.equal(h.n('SELECT count(*) n FROM account_code_jobs'), lost === 'phone' ? 1 : 2, 'only the codes asked for');
    assert.equal(h.n("SELECT count(*) n FROM sqlite_master WHERE name='field_wa_outbox'") ? h.n('SELECT count(*) n FROM field_wa_outbox') : 0, 0);
  }
});
await t('a notice holds no code, no link, no contact value and nothing usable from a hostile name', async () => {
  const h = makeHost(); h.sql.prepare('UPDATE account_members SET profile_name=? WHERE id=?').run('Eve 123456 https://evil.example/x?code=654321 evil.com\r\nBcc: z@z.zz <b>', h.ids.ava);
  const b = await opened(h); await ready(h, b); expect(await complete(b), 200);
  assert.equal(notices().length, 2);
  for (const m of notices()) for (const x of m.body) {
    assert.deepEqual(Object.keys(x).sort(), ['from', 'subject', 'text', 'to']);
    const text = x.subject + '\n' + x.text;
    assert.doesNotMatch(text, /\d{4,}/); assert.doesNotMatch(text, /https?:|www\.|:\/\/|[a-z]\.[a-z]|@|[<>]/i, text);
    assert.doesNotMatch(x.subject, /Eve/);
    if (x.to[0] === 'ava@example.com') assert.doesNotMatch(text, /Eve/); else assert.match(text, /Eve/);
  }
});
await t('email unavailable at start: refused and nothing written', async () => {
  const cases = {'no setting': h => { delete h.env.FIELD_EMAIL_API_KEY; }, 'provider refuses': () => { mailMode = '422'; }, 'allowance used': h => h.emailCount(88, T0)};
  for (const [name, set] of Object.entries(cases)) {
    clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')); set(h); const before = h.world();
    expect(await start(b), 503, 'email_unavailable'); assert.equal(h.world(), before, name);
    assert.deepEqual((await b.call(R)).json, {recovery: null}); assert.equal((await b.call('/api/account/session')).json.recovery, undefined);
    if (name === 'provider refuses') { mailMode = 'ok'; expect(await start(b), 201); }
  }
  // No answer (the messages may have gone out): no request, but the allowance stays spent.
  clock = T0; mail = []; mailMode = 'ok'; const h = makeHost(), b = await proof(await h.as('ava')), n = h.sent(); mailMode = 'throw';
  expect(await start(b), 503, 'email_unavailable'); assert.equal(h.row().state, 'cancelled'); assert.equal(h.sent(), n + 3); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0);
  // Exactly the last of the allowance is usable.
  clock = T0; mailMode = 'ok'; const g = makeHost(), c = await proof(await g.as('ava'));
  g.emailCount(87, T0); expect(await start(c), 201); assert.equal(g.sent(), 90);
});
await t('while the notice is on its way nothing is open, and a change or cancellation in that time wins', async () => {
  const races = {
    role: h => h.sql.prepare("UPDATE account_members SET role='driver' WHERE id=?").run(h.ids.ava),
    contact: h => h.sql.prepare("UPDATE account_contacts SET value='61400000071' WHERE kind='phone' AND member_id=?").run(h.ids.ava),
    cancel: async (h, b) => { const r = await b.twin().call(R + '/cancel', {}); assert.equal(r.status, 200, r.text); },
    proved: h => signIn(h, '+61400000001')
  };
  for (const [name, change] of Object.entries(races)) {
    clock = T0; mail = []; const h = makeHost(), b = await proof(await h.as('ava'));
    onMail = async body => { if (!Array.isArray(body)) return; onMail = null; assert.deepEqual((await b.twin().call(R)).json, {recovery: null}); await change(h, b); };
    const r = await start(b); assert.equal(r.status, 409, name + ' ' + r.text); assert.equal(r.error, 'request_cancelled'); assert.equal(h.row().state, 'cancelled', name);
  }
  // The Worker died while sending: the row never counts as open and stops blocking after five minutes.
  clock = T0; onMail = null; const h = makeHost(), b = await proof(await h.as('ava'));
  h.sql.prepare("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at) VALUES('dead',?,'phone','61400000001',?,'m','ava@example.com',?,'61400000098','pending',?)").run(h.ids.ava, T0 - DAY, T0 - DAY, T0);
  expect(await start(b), 409, 'request_open'); clock = T0 + 5 * MIN - 1; expect(await start(b), 409, 'request_open');
  clock = T0 + 5 * MIN; expect(await start(b), 201); assert.equal(h.rows(), 1);
});
await t('opening is guarded too, without the automatic cancellation', async () => {
  for (const sql of ["UPDATE account_members SET role='driver' WHERE name='ava'", "UPDATE account_contacts SET value='61400000071' WHERE value='61400000001'", "UPDATE account_contacts SET verified_at=NULL WHERE value='ava@example.com'"]) {
    clock = T0; mail = []; const h = makeHost(), b = await proof(await h.as('ava')); dropTriggers(h);
    onMail = async body => { if (Array.isArray(body)) h.sql.exec(sql); };
    expect(await start(b), 409, 'request_cancelled'); onMail = null; assert.notEqual(h.row()?.state, 'open', sql);
  }
});
await t('the wait is counted from when the notice went out', async () => {
  const h = makeHost(), b = await proof(await h.as('ava')); onMail = async () => { clock += 9000; };
  expect(await start(b), 201); onMail = null; assert.equal(h.row().opened_at, T0 + 9000);
});
await t('the second notice fails after the write: the replacement stands and the minute job sends it, once', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; mailMode = '500'; const n = h.sentToday = () => h.n("SELECT count n FROM account_send_counts WHERE scope='site:email' AND bucket=?", Math.floor(DUE / DAY) * DAY), was = n();
  expect(await complete(b), 200); assert.equal(h.contacts('ava').phone, stored.phone); assert.equal(notices().length, 1);
  assert.equal(h.row().notice_sent_at, null);
  await W.authRecoveryTick(h.env); clock += 15 * MIN - 1; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(notices().length, 1, 'not before a quarter of an hour');
  clock += 1; mailMode = 'throw'; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(notices().length, 2);
  clock += 15 * MIN; mailMode = 'ok'; await W.authRecoveryTick(h.env); assert.equal(notices().length, 3); assert.equal(h.row().notice_to, '[]', 'the list goes as soon as it is accepted');
  assert.equal(new Set(notices().map(m => m.key)).size, 1, 'one idempotency key');
  assert.deepEqual(recipients(notices()[2]).sort(), ['ava@example.com', 'ben@example.com', 'cid@example.com']);
  assert.equal(n(), was + 3, 'counted once');
  clock += 15 * MIN; await W.authRecoveryTick(h.env); assert.equal(notices().length, 3); assert.equal(h.rows(), 0, 'and the record goes');
});
await t('the second notice does not wait for the email allowance, is given up after seven days, and never goes twice', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; h.emailCount(90, DUE);
  expect(await complete(b), 200); assert.equal(notices().length, 1); assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope='site:email' AND bucket=?", Math.floor(DUE / DAY) * DAY), 93, 'past the limit, and counted');
  clock += 2 * MIN; mail = []; await new Browser(h).call('/api/auth/start', {contact: 'ben@example.com'}); assert.equal(mail.length, 0, 'ordinary codes stay refused');
  clock = T0; const g = makeHost(), c = await opened(g); await ready(g, c); mailMode = '500'; expect(await complete(c), 200);
  clock = DUE + 7 * DAY - 1; await assert.rejects(W.authRecoveryTick(g.env)); assert.equal(g.rows(), 1); clock++; await assert.rejects(W.authRecoveryTick(g.env), 'dropped unsent: not ok'); assert.equal(g.rows(), 0); await W.authRecoveryTick(g.env);
  // Completion does not wait for the email.
  clock = T0; mailMode = 'ok'; const k = makeHost(), d = await opened(k); await ready(k, d); mail = [];
  expect(await complete(d, '246802', {hold: true}), 200); assert.equal(notices().length, 0); await Promise.all(d.pending); assert.equal(notices().length, 1);
  // Two senders at once (the reply's own and the job): one notice.
  clock = T0; const x = makeHost(), e = await opened(x); await ready(x, e); mail = []; x.yield = true; expect(await complete(e, '246802', {hold: true}), 200);
  await Promise.all([...e.pending, W.authRecoveryTick(x.env), W.authRecoveryTick(x.env)]); assert.equal(notices().length, 1);
  // Two jobs that both saw it due: one notice.
  clock = T0; const v = makeHost(), w = await opened(v); await ready(v, w); mailMode = '500'; expect(await complete(w), 200); clock += 15 * MIN; mailMode = 'ok'; mail = []; v.yield = true;
  await Promise.all([1, 2, 3].map(() => W.authRecoveryTick(v.env))); assert.equal(notices().length, 1);
  // The lost address has since become another Admin's: still one message to it, and that Admin's old address is told too.
  clock = T0; const u = makeHost(), z = await opened(u, 'email'); await ready(u, z, 'email'); mail = []; expect(await complete(z, '246802', {hold: true}), 200);
  u.sql.exec("UPDATE account_contacts SET value='ava@example.com' WHERE value='ben@example.com'"); await Promise.all(z.pending); assert.deepEqual(recipients(notices()[0]).sort(), ['ava@example.com', 'ben@example.com', 'cid@example.com']);
  // Without a ctx the same is awaited.
  clock = T0; const y = makeHost(), f = await opened(y); await ready(y, f); mail = [];
  const res = await W.authContactsRequest(new Request(origin + R + '/complete', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: [...f.jar].map(([k, v]) => k + '=' + v).join('; ')}, body: JSON.stringify({code: '246802'})}), y.env);
  assert.equal(res.status, 200); assert.equal(notices().length, 1);
});
await t('the second notice goes to everyone told at the start and everyone due at completion, whatever happens to them since', async () => {
  const everyone = ['ava@example.com', 'ben@example.com', 'cid@example.com'];
  // P2: the allowance drained, completion, the others revoked.
  let h = makeHost(), b = await opened(h); await ready(h, b); h.emailCount(90, clock); mail = []; expect(await complete(b), 200); assert.deepEqual(recipients(notices()[0]).sort(), everyone);
  // D1: drained by codes nobody asked for.
  clock = T0; mail = []; h = makeHost(); for (let i = 0; i < 12; i++) h.person('m' + i); b = await opened(h); await ready(h, b);
  h.emailCount(80, clock); for (let i = 0; i < 12; i++) await new Browser(h).call('/api/auth/start', {contact: 'm' + i + '@example.com'});
  assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope='site:email' AND bucket=?", Math.floor(DUE / DAY) * DAY), 90, 'drained'); mail = []; expect(await complete(b), 200); assert.deepEqual(recipients(notices()[0]).sort(), everyone);
  // Changed between completion and the retry, the retry sends the same body under the same key.
  const changes = {
    revoked: async (h, b) => { for (const k of ['ben', 'cid']) h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id=?").run(h.ids[k]); },
    'email changed': h => h.sql.exec("UPDATE account_contacts SET value='else@example.com' WHERE value='ben@example.com'"),
    'contacts deleted': h => h.sql.exec("DELETE FROM account_contacts WHERE value IN ('ben@example.com','cid@example.com')"),
    'member deleted': h => { for (const k of ['ben', 'cid']) { h.sql.prepare('DELETE FROM account_contacts WHERE member_id=?').run(h.ids[k]); h.sql.prepare('DELETE FROM account_members WHERE id=?').run(h.ids[k]); } },
    'member demoted and renamed': h => { h.sql.exec("UPDATE account_members SET role='driver' WHERE name='cid'"); h.sql.prepare("UPDATE account_members SET profile_name='Nobody' WHERE id=?").run(h.ids.ava); },
    'another Admin added': h => h.person('new', 'admin')
  };
  for (const [name, change] of Object.entries(changes)) for (const lost of ['phone', 'email']) {
    clock = T0; mail = []; mailMode = 'ok'; h = makeHost(); b = await opened(h, lost); await ready(h, b, lost); mail = []; mailMode = '500'; expect(await complete(b), 200);
    await change(h, b); mailMode = 'ok'; clock += 15 * MIN; await W.authRecoveryTick(h.env);
    assert.equal(notices().length, 2, name); assert.deepEqual(recipients(notices()[1]).sort(), everyone, name); assert.deepEqual(notices()[1].body, notices()[0].body, name); assert.equal(notices()[1].key, notices()[0].key, name);
  }
  // Changed between the start and completion: both the old and the new list.
  clock = T0; mail = []; mailMode = 'ok'; h = makeHost(); b = await opened(h); h.person('new', 'admin'); h.person('unv', 'admin', {phone: '61400000041'}); h.person('rev', 'admin', {email: 'rev@example.com'}, 'revoked');
  h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,'email','unv@example.com',NULL,1)").run(h.ids.unv);
  h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id=?").run(h.ids.ben); h.sql.exec("UPDATE account_contacts SET value='cid2@example.com' WHERE value='cid@example.com'");
  await ready(h, b); mail = []; expect(await complete(b), 200);
  assert.deepEqual(recipients(notices()[0]).sort(), ['ava@example.com', 'ben@example.com', 'cid2@example.com', 'cid@example.com', 'new@example.com']); assert.equal(h.n("SELECT count n FROM account_send_counts WHERE scope='site:email' AND bucket=?", Math.floor(DUE / DAY) * DAY), 1 + 5);
  // The list is made in the completing write, not read before it.
  clock = T0; mail = []; h = makeHost(); b = await opened(h); await ready(h, b); mail = []; h.before = {match: /SET state='completed'/, run: () => h.person('late', 'admin')}; expect(await complete(b), 200);
  assert.ok(recipients(notices()[0]).includes('late@example.com'));
  // A refused completion leaves the list as it was.
  clock = T0; h = makeHost(); b = await opened(h); const list = h.row().notice_to; assert.deepEqual(JSON.parse(list).sort(), everyone); h.person('new', 'admin'); await ready(h, b); expect(await complete(b, '000001'), 401); assert.equal(h.row().notice_to, list);
});
await t('the second notice is counted once, for the request it is about, and the lost address gets the text without a name', async () => {
  const h = makeHost(), b = await opened(h, 'email'), other = await opened(h, 'phone', 'ben'), n = () => h.n("SELECT count n FROM account_send_counts WHERE scope='site:email' AND bucket=?", Math.floor(DUE / DAY) * DAY) || 0;
  await ready(h, b, 'email'); let was = n();
  h.before = {match: /SET state='completed'/, run: () => h.sql.prepare('UPDATE account_sessions SET recovery_at=NULL WHERE id=?').run(b.sessionId)}; expect(await complete(b), 403, 'recovery_code_required'); assert.equal(n(), was, 'a refused completion counts nothing');
  clock += 2 * MIN; h.sql.prepare("UPDATE account_sessions SET recovery_at=?,recovery_kind='phone' WHERE id=?").run(clock, b.sessionId); mail = []; expect(await complete(b), 200); assert.equal(n(), was + 3); assert.equal(h.rows(), 2);
  for (const m of notices()[0].body) (m.to[0] === 'ava@example.com' ? assert.doesNotMatch : assert.match)(m.text, / ava /);
});
await t('an idempotency key is never used with another body', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; mailMode = '500'; expect(await complete(b), 200);
  h.env.FIELD_EMAIL_FROM = 'y <y@example.invalid>'; clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); h.env.FIELD_EMAIL_FROM = 'x <x@example.invalid>'; clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env));
  const n = notices(); assert.equal(n.length, 3); assert.notEqual(n[0].key, n[1].key); assert.equal(n[0].key, n[2].key); assert.ok(n.every(m => m.key.length <= 256 && !/@|example/.test(m.key)));
});
await t('the minute job says failed while a second notice is unsent, and logs nothing about it', async () => {
  const tick = async h => (await (await W.default.fetch(new Request(origin + '/api/v1/jobs/tick', {method: 'POST', headers: {Authorization: 'Bearer ' + h.env.FIELD_JOBS_TOKEN}}), h.env, {waitUntil() {}})).json()).jobs.recovery;
  const lines = [], old = {}; for (const k of ['log', 'warn', 'error', 'info']) { old[k] = console[k]; console[k] = (...a) => lines.push(a.join(' ')); }
  try {
    const h = makeHost(), b = await opened(h); await ready(h, b); assert.equal(await tick(h), 'ok'); mailMode = '403'; expect(await complete(b), 200);
    assert.equal(await tick(h), 'ok', 'that attempt may still be under way'); clock += 28_000; assert.equal(await tick(h), 'ok'); clock += 1; assert.equal(await tick(h), 'failed'); clock += 15 * MIN; assert.equal(await tick(h), 'failed'); assert.equal(notices().length, 3);
    delete h.env.FIELD_EMAIL_API_KEY; clock += 15 * MIN; assert.equal(await tick(h), 'failed'); h.env.FIELD_EMAIL_API_KEY = 'fake-'.padEnd(20, 'k');
    mailMode = 'ok'; assert.equal(await tick(h), 'ok'); assert.equal(notices().length, 4); assert.equal(await tick(h), 'ok'); assert.equal(h.rows(), 0);
    // Never tried (the reply's own attempt was lost, or email is not configured).
    clock = T0; const g = makeHost(), c = await opened(g); await ready(g, c); delete g.env.FIELD_EMAIL_API_KEY; expect(await complete(c), 200); assert.equal(await tick(g), 'failed'); g.env.FIELD_EMAIL_API_KEY = 'fake-'.padEnd(20, 'k'); mail = []; assert.equal(await tick(g), 'ok'); assert.equal(notices().length, 1);
    clock += HOUR; g.before = {match: /FROM account_recoveries WHERE state='completed' AND notice_sent_at IS NULL AND \(/, run: () => { throw new Error('gone'); }}; assert.equal(await tick(g), 'failed'); assert.equal(await tick(g), 'ok');
  } finally { Object.assign(console, old); }
  assert.doesNotMatch(lines.join(), /@|614|recover/i);
});
await t('the retry gap: rows tried just now do not take the places of one that is due', async () => {
  const h = makeHost(); mailMode = '500';
  const put = (i, tried) => { const k = 'a' + i, id = h.person(k, 'admin', {email: k + '@example.com', phone: '6140000010' + i}); h.sql.prepare("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at,opened_at,completed_at,notice_tried_at) VALUES(?,?,'phone','x',1,'m','y',1,'z','completed',1,?,?,?)").run('r' + i, id, T0, T0, tried); };
  for (let i = 0; i < 6; i++) put(i, i < 5 ? T0 - MIN : T0 - 15 * MIN);
  const tried = () => h.sql.prepare('SELECT notice_tried_at t FROM account_recoveries ORDER BY id').all().map(r => r.t);
  await assert.rejects(W.authRecoveryTick(h.env)); assert.deepEqual(tried(), [...Array(5).fill(T0 - MIN), T0]); assert.equal(notices().length, 1);
  // Six due at once: five, then the sixth.
  clock = T0 + HOUR; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(tried().filter(x => x === clock).length, 5); await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(tried().filter(x => x === clock).length, 6); assert.equal(notices().length, 7);
});
const singles = () => mail.filter(m => !Array.isArray(m.body) && m.url === 'https://api.resend.com/emails' && m.body.subject === 'An Admin contact was replaced');
const to = m => m.body.to[0];
// Answers per address: the batch is refused whenever it is asked to refuse, single messages by address.
const answers = (batch, one = {}) => { onMail = async body => Array.isArray(body) ? batch : body.subject === 'An Admin contact was replaced' ? one[body.to[0]] : undefined; };
await t('a completion notice refused as a batch goes one by one; one bad address does not silence the others', async () => {
  const everyone = ['ava@example.com', 'ben@example.com', 'cid@example.com'];
  for (const status of [400, 422]) {
    clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; answers(status, {'ben@example.com': status});
    expect(await complete(b), 200); assert.equal(notices().length, 1); assert.deepEqual(singles().map(to).sort(), everyone); assert.equal(new Set(mail.map(m => m.key)).size, 4, 'own keys');
    for (const m of singles()) { assert.deepEqual(Object.keys(m.body).sort(), ['from', 'subject', 'text', 'to']); assert.equal(m.body.to.length, 1); assert.deepEqual(m.body, notices()[0].body.find(x => x.to[0] === to(m))); }
    assert.notEqual(h.row().notice_sent_at, null); assert.equal(h.row().notice_to, '[]');
    const n = mail.length; await assert.rejects(W.authRecoveryTick(h.env), 'the refused address is reported'); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0); clock += HOUR; await W.authRecoveryTick(h.env); assert.equal(mail.length, n);
  }
  // Every address accepted one by one: nothing to report.
  clock = T0; mail = []; onMail = null; const g = makeHost(), c = await opened(g); await ready(g, c); answers(422); expect(await complete(c), 200); await W.authRecoveryTick(g.env); assert.equal(g.rows(), 0);
  // Refused in the job's own run: that run says failed, the next does not.
  clock = T0; mail = []; onMail = null; const k = makeHost(), d = await opened(k); await ready(k, d); answers(500); expect(await complete(d), 200); answers(422, {'cid@example.com': 400}); clock += 15 * MIN;
  await assert.rejects(W.authRecoveryTick(k.env)); assert.notEqual(k.row().notice_sent_at, null); await W.authRecoveryTick(k.env); assert.equal(k.rows(), 0);
  // No run for a week: the refused address is still reported, as the record goes.
  clock = T0; mail = []; onMail = null; const u = makeHost(), v = await opened(u); await ready(u, v); answers(422, {'cid@example.com': 422}); expect(await complete(v), 200); clock = DUE + 7 * DAY; await assert.rejects(W.authRecoveryTick(u.env)); await W.authRecoveryTick(u.env); assert.equal(u.rows(), 0);
  // A failing delete is reported.
  u.before = {match: /DELETE FROM account_recoveries/, run: () => { throw new Error('gone'); }}; await assert.rejects(W.authRecoveryTick(u.env)); await W.authRecoveryTick(u.env);
  // A job that runs while the rest is still being sent reports it; nothing reports it again.
  clock = T0; mail = []; onMail = null; const q = makeHost(), r = await opened(q); await ready(q, r); let inside = 0;
  onMail = async body => { if (Array.isArray(body)) return 422; if (to({body}) === 'ben@example.com') return 422; if (to({body}) === 'cid@example.com') { inside++; await assert.rejects(W.authRecoveryTick(q.env)); } };
  expect(await complete(r), 200); assert.equal(inside, 1); assert.equal(q.row().notice_refused, 0); await W.authRecoveryTick(q.env); assert.equal(q.rows(), 0);
  // Two runs at once: one report.
  clock = T0; mail = []; onMail = null; const z = makeHost(), y = await opened(z); await ready(z, y); answers(422, {'cid@example.com': 422}); expect(await complete(y), 200); z.yield = true;
  const out = await Promise.allSettled([1, 2, 3].map(() => W.authRecoveryTick(z.env))); assert.equal(out.filter(o => o.status === 'rejected').length, 1);
  onMail = null;
});
await t('an address is dropped only once another was accepted; a notice refused for everyone is kept and tried again', async () => {
  const everyone = ['ava@example.com', 'ben@example.com', 'cid@example.com'], prep = async () => { clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; return [h, b]; };
  for (const status of [400, 422]) {
    // Everyone refused: kept, failed on every run, and sent once the sender is put right.
    const [h, b] = await prep(), all = Object.fromEntries(everyone.map(x => [x, status])); answers(status, all); expect(await complete(b), 200);
    assert.equal(singles().length, 3); assert.deepEqual(JSON.parse(h.row().notice_to).sort(), everyone); assert.deepEqual([h.row().notice_sent_at, h.row().notice_refused, h.row().notice_accepted], [null, 0, 0]);
    clock += 15 * MIN - 1; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(singles().length, 3); clock += 1;
    for (let i = 2; i < 5; i++) { await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(singles().length, 3 * i); assert.equal(h.row().notice_sent_at, null); clock += 15 * MIN; }
    onMail = null; h.env.FIELD_EMAIL_FROM = 'y <y@example.invalid>'; await W.authRecoveryTick(h.env); assert.deepEqual(singles().slice(-3).map(to).sort(), everyone); assert.equal(notices().length, 1); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0);
  }
  // To the end of the week, then given up.
  let [h, b] = await prep(); answers(422, Object.fromEntries(everyone.map(x => [x, 422]))); expect(await complete(b), 200); clock = DUE + 7 * DAY - 1; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(h.rows(), 1); assert.equal(JSON.parse(h.row().notice_to).length, 3); clock++; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(h.rows(), 0); await W.authRecoveryTick(h.env);
  // One refused before the first acceptance, and one after it: both dropped, in the same run.
  for (const good of everyone) {
    [h, b] = await prep(); answers(422, Object.fromEntries(everyone.filter(x => x !== good).map(x => [x, 422]))); expect(await complete(b), 200);
    assert.equal(singles().length, 3, good); assert.deepEqual([h.row().notice_to, h.row().notice_refused, h.row().notice_accepted], ['[]', 1, 1]); assert.notEqual(h.row().notice_sent_at, null);
    await assert.rejects(W.authRecoveryTick(h.env)); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0); assert.equal(singles().length, 3);
  }
  // Refused in one run, the first acceptance in a later one; the order of the list does not matter.
  [h, b] = await prep(); answers(422, {'ava@example.com': 422, 'ben@example.com': 500, 'cid@example.com': 422}); expect(await complete(b), 200); assert.equal(JSON.parse(h.row().notice_to).length, 3); assert.equal(h.row().notice_refused, 0);
  answers(422, {'ava@example.com': 422, 'cid@example.com': 422}); clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(h.row().notice_to, '[]'); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0);
  // Accepted in one run, the other refused for the first time in a later one.
  [h, b] = await prep(); answers(422, {'ben@example.com': 500, 'cid@example.com': 500}); expect(await complete(b), 200); assert.equal(h.row().notice_accepted, 1);
  answers(422, {'ben@example.com': 422, 'cid@example.com': 500}); clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(h.row().notice_to, '["cid@example.com"]'); onMail = null; clock += 15 * MIN; await W.authRecoveryTick(h.env); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0);
  // Another notice's acceptance does not count.
  [h, b] = await prep(); h.sql.exec("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at,completed_at,notice_accepted,notice_tried_at) SELECT 'o',id,'phone','x',1,'m','y',1,'z','completed',1," + DUE + ",1," + DUE + " FROM account_members WHERE name='ben'");
  answers(422, Object.fromEntries(everyone.map(x => [x, 422]))); expect(await complete(b), 200); assert.equal(h.n("SELECT count(*) n FROM account_recoveries WHERE id<>'o' AND notice_sent_at IS NULL AND json_array_length(notice_to)=3"), 1);
  // A single recipient.
  clock = T0; mail = []; onMail = null; h = makeHost(); h.sql.prepare("UPDATE account_members SET role='driver' WHERE id IN (?,?)").run(h.ids.ben, h.ids.cid); b = await opened(h); await ready(h, b); mail = []; answers(422, {'ava@example.com': 422}); expect(await complete(b), 200);
  assert.equal(h.row().notice_to, '["ava@example.com"]'); clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(h.row().notice_sent_at, null); onMail = null; clock += 15 * MIN; await W.authRecoveryTick(h.env); assert.equal(h.row().notice_to, '[]');
  // Everyone refused, more than one run can ask: each run goes on where the last one stopped.
  clock = T0; mail = []; h = makeHost(); for (let i = 0; i < 30; i++) h.person('x' + i, 'admin'); b = await opened(h); await ready(h, b); mail = []; onMail = async body => Array.isArray(body) || body.subject === 'An Admin contact was replaced' ? 422 : null; expect(await complete(b), 200); assert.equal(mail.length, 20);
  clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(mail.length, 40); assert.equal(new Set(singles().map(to)).size, 33); assert.equal(JSON.parse(h.row().notice_to).length, 33);
  // The Worker dies after a refusal and an acceptance: the refused one is already dropped and will be reported.
  [h, b] = await prep(); let seen = 0; onMail = async body => { if (Array.isArray(body)) return 422; seen++; if (seen === 1) return 422; if (seen === 3) await new Promise(() => {}); };
  await complete(b, '246802', {hold: true}); await until(() => seen >= 3, 'three mails'); assert.equal(JSON.parse(h.row().notice_to).length, 1); assert.deepEqual([h.row().notice_refused, h.row().notice_accepted], [1, 1]); onMail = null;
});
await t('a call starts only if its full timeout ends inside 30 seconds', async () => {
  for (const [took, calls] of [[17_999, 2], [18_000, 1]]) {
    clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; onMail = async body => { clock += took; return Array.isArray(body) ? 422 : null; }; expect(await complete(b), 200); assert.equal(mail.length, calls, took); onMail = null;
  }
});
await t('cleanup of sign-in data and contact replacements are separate jobs', async () => {
  const run = async h => { const r = await W.default.fetch(new Request(origin + '/api/v1/jobs/tick', {method: 'POST', headers: {Authorization: 'Bearer ' + h.env.FIELD_JOBS_TOKEN}}), h.env, {waitUntil() {}}); return (await r.json()).jobs; };
  const h = makeHost(), b = await opened(h); await ready(h, b); mailMode = '500'; expect(await complete(b), 200); clock += HOUR; let j = await run(h); assert.deepEqual(Object.keys(j).sort(), ['archive', 'messaging', 'recovery', 'reminders', 'signin']); assert.deepEqual([j.signin, j.recovery], ['ok', 'failed']);
  const n = notices().length; clock += HOUR; await W.authCleanup(h.env); assert.equal(notices().length, n, 'the sign-in job sends no notice'); mailMode = 'ok';
  h.before = {match: /DELETE FROM account_sessions/, run: () => { throw new Error('gone'); }}; j = await run(h); assert.deepEqual([j.signin, j.recovery], ['failed', 'ok']);
});
await t('only 400 and 422 split the notice; a start is never split', async () => {
  for (const status of [401, 403, 404, 408, 409, 413, 429, 499, 500]) {
    clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; answers(status); expect(await complete(b), 200); assert.equal(singles().length, 0, status); assert.equal(h.row().notice_sent_at, null); assert.equal(h.row().notice_single, 0);
  }
  clock = T0; mail = []; onMail = null; const h = makeHost(), b = await proof(await h.as('ava')), n = mail.length; answers(422); expect(await start(b), 503); assert.equal(mail.length, n + 1); onMail = null;
});
await t('a retry sends only to the addresses still open, with the same keys, and never as a batch again', async () => {
  for (const doubt of [500, 429, 401, 403, 404, 413, 408, 409]) {
    clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; answers(422, {'ben@example.com': doubt});
    expect(await complete(b), 200); const first = singles().find(m => to(m) === 'ben@example.com'); assert.equal(singles().length, 3, 'the others are still sent'); assert.equal(h.row().notice_sent_at, null, doubt); assert.equal(h.row().notice_to, '["ben@example.com"]');
    clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.deepEqual(singles().slice(3).map(to), ['ben@example.com']); assert.equal(notices().length, 1);
    onMail = null; clock += 15 * MIN; await W.authRecoveryTick(h.env); assert.equal(singles().length, 5); assert.equal(notices().length, 1); assert.equal(singles()[4].key, first.key); assert.deepEqual(singles()[4].body, first.body); await W.authRecoveryTick(h.env); assert.equal(h.rows(), 0);
  }
  // A network failure on one counts as doubtful too.
  clock = T0; mail = []; onMail = null; const h = makeHost(), b = await opened(h); await ready(h, b); mail = [];
  onMail = async body => { if (Array.isArray(body)) return 422; if (body.to[0] === 'ben@example.com') throw new Error('network'); }; expect(await complete(b), 200); assert.equal(h.row().notice_to, '["ben@example.com"]');
  // The Worker dies half way: what was done is kept.
  clock = T0; mail = []; onMail = null; const g = makeHost(), c = await opened(g); await ready(g, c); mail = []; let seen = 0;
  onMail = async body => { if (Array.isArray(body)) return 422; if (++seen === 2) await new Promise(() => {}); };
  await complete(c, '246802', {hold: true}); await until(() => seen >= 2, 'two mails');
  assert.equal(JSON.parse(g.row().notice_to).length, 2); onMail = null; mail = []; clock += 15 * MIN; await W.authRecoveryTick(g.env); assert.equal(singles().length, 2); assert.equal(notices().length, 0); assert.notEqual(g.row().notice_sent_at, null);
  // Given up after seven days with one still open.
  clock = T0; mail = []; const k = makeHost(), d = await opened(k); await ready(k, d); answers(422, {'ben@example.com': 500}); expect(await complete(d), 200); clock = DUE + 7 * DAY; await assert.rejects(W.authRecoveryTick(k.env)); assert.equal(k.rows(), 0); onMail = null;
});
await t('a run makes a bounded number of calls and starts none late; nobody is starved', async () => {
  clock = T0; mail = []; const h = makeHost(); for (let i = 0; i < 40; i++) h.person('x' + i, 'admin'); const b = await opened(h); await ready(h, b); mail = []; answers(422); expect(await complete(b), 200);
  assert.equal(mail.length, 20, 'the batch and 19 messages'); assert.equal(JSON.parse(h.row().notice_to).length, 43 - 19);
  clock += 15 * MIN; await assert.rejects(W.authRecoveryTick(h.env)); assert.equal(mail.length, 40); clock += 15 * MIN; await W.authRecoveryTick(h.env); assert.equal(new Set(singles().map(to)).size, 43); assert.equal(singles().length, 43);
  // Several requests share one run's calls; one that got none is not marked as tried.
  clock = T0; mail = []; onMail = null; const g = makeHost(); for (let i = 0; i < 3; i++) { const k = 'q' + i, id = g.person(k, 'admin', {email: k + '@example.com', phone: '6140000020' + i});
    g.sql.prepare("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at,opened_at,completed_at,notice_to) VALUES(?,?,'phone','x',1,'m','y',1,'z','completed',1,?,?,?)").run('q' + i, id, T0, T0, JSON.stringify(Array.from({length: 12}, (_, j) => 'r' + i + '-' + j + '@example.com'))); }
  answers(422); await assert.rejects(W.authRecoveryTick(g.env)); assert.equal(mail.length, 20); assert.deepEqual(g.sql.prepare('SELECT notice_tried_at IS NULL n FROM account_recoveries ORDER BY id').all().map(r => r.n), [0, 0, 1]);
  // Slow provider: no new call after 20 seconds; the ones that failed go to the back.
  clock = T0; mail = []; onMail = null; const k = makeHost(), c = await opened(k); await ready(k, c); mail = [];
  onMail = async body => { clock += 10_000; return Array.isArray(body) ? 422 : 500; }; expect(await complete(c), 200); assert.equal(mail.length, 2); const one = to(singles()[0]); assert.equal(JSON.parse(k.row().notice_to).at(-1), one);
  clock += 15 * MIN; mail = []; await assert.rejects(W.authRecoveryTick(k.env)); assert.equal(mail.length, 2); assert.ok(!singles().map(to).includes(one)); onMail = null;
});
await t('a sole Admin follows the same rules; only their own addresses are told', async () => {
  for (const lost of ['phone', 'email']) {
    clock = T0; mail = []; const h = makeHost(); h.sql.prepare("UPDATE account_members SET role='driver' WHERE id IN (?,?)").run(h.ids.ben, h.ids.cid);
    const b = await opened(h, lost); assert.deepEqual(recipients(notices()[0]), ['ava@example.com']);
    expect(await complete(b), 409, 'too_early');
    await ready(h, b, lost); expect(await complete(b), 200); assert.equal(h.contacts('ava')[lost], stored[lost]);
  }
});

// ===== boundaries =====
await t('exactly 24 hours completes, just under does not; the last millisecond completes, the next does not', async () => {
  for (const [at, ok] of [[DUE - 1, false], [DUE, true], [END, true], [END + 1, false]]) {
    clock = T0; const h = makeHost(), b = await opened(h);
    // Make everything else ready inside the window, then move only the request's age.
    const mid = DUE + DAY; await ready(h, b, 'phone', mid); ageRequest(h, mid - (at - T0));
    const r = await complete(b);
    if (ok) { expect(r, 200); assert.equal(h.contacts('ava').phone, stored.phone); }
    else { expect(r, 409, at < DUE ? 'too_early' : 'no_open_request'); assert.equal(h.contacts('ava').phone, '61400000001'); assert.equal(h.row().state, 'open'); }
    clock = T0; const g = makeHost(), c = await opened(g); clock = DUE + DAY; await proof(c); ageRequest(g, clock - (at - T0));
    expect(await c.call(R + '/new-code', {}), ok ? 202 : 409, ok ? undefined : at < DUE ? 'too_early' : 'no_open_request');
    assert.equal((await c.call(R)).json.recovery !== null, at <= END);
  }
});
await t('the age limits are in the write itself', async () => {
  for (const age of [DAY - 1, 8 * DAY + 1]) {
    clock = T0; const h = makeHost(), b = await opened(h); await ready(h, b, 'phone', DUE + HOUR);
    h.before = {match: /UPDATE account_recoveries SET state='completed'/, run: () => ageRequest(h, clock - age)};
    expect(await complete(b), 409); assert.equal(h.before, null); assert.equal(h.contacts('ava').phone, '61400000001');
  }
});

// ===== completion =====
// The automatic cancellation switched off, so a statement's own condition is what refuses.
function dropTriggers(h) { for (const r of h.sql.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'account_recoveries_%'").all()) h.sql.exec('DROP TRIGGER ' + r.name); }
await t('completion is guarded in its write: every condition changed between the read and the write refuses', async () => {
  const ava = "(SELECT id FROM account_members WHERE name='ava')";
  const changes = {
    role: "UPDATE account_members SET role='organiser' WHERE id=" + ava, status: "UPDATE account_members SET status='revoked',role=NULL WHERE id=" + ava,
    position: "UPDATE account_members SET position_id='driver' WHERE id=" + ava,
    lost: "UPDATE account_contacts SET value='61400000070' WHERE value='61400000001'", remaining: "UPDATE account_contacts SET value='m@example.com' WHERE value='ava@example.com'",
    'lost unverified': "UPDATE account_contacts SET verified_at=NULL WHERE value='61400000001'", 'remaining unverified': "UPDATE account_contacts SET verified_at=NULL WHERE value='ava@example.com'",
    'lost proved again': "UPDATE account_contacts SET verified_at=verified_at+1 WHERE value='61400000001'", 'remaining proved again': "UPDATE account_contacts SET verified_at=verified_at+1 WHERE value='ava@example.com'",
    cancelled: "UPDATE account_recoveries SET state='cancelled'", 'not told yet': "UPDATE account_recoveries SET state='pending'", gone: 'DELETE FROM account_recoveries',
    'new contact taken': "INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) SELECT id,'phone','61400000099',1,1 FROM account_members WHERE name='dan'",
    'code used': "UPDATE account_challenges SET used_at=1 WHERE purpose='recovery_new'", 'code verified': "UPDATE account_challenges SET verified_at=1 WHERE purpose='recovery_new'", 'code expired': 'UPDATE account_challenges SET expires_at=' + DUE, 'tries used': 'UPDATE account_challenges SET attempts=5',
    'other session': "UPDATE account_challenges SET session_id='x' WHERE purpose='recovery_new'", 'other member': "UPDATE account_challenges SET member_id=(SELECT id FROM account_members WHERE name='ben') WHERE purpose='recovery_new'",
    'other purpose': "UPDATE account_challenges SET purpose='contact' WHERE purpose='recovery_new'", 'other contact': "UPDATE account_challenges SET contact_mac='x' WHERE purpose='recovery_new'",
    'other code': "UPDATE account_challenges SET code_mac='x' WHERE purpose='recovery_new'", 'other browser': "UPDATE account_challenges SET browser_mac='x' WHERE purpose='recovery_new'",
    'signed out': 'DELETE FROM account_sessions', 'session ended': 'UPDATE account_sessions SET expires_at=' + DUE, 'session idle': 'UPDATE account_sessions SET last_used_at=' + (DUE - 30 * DAY), 'code age': 'UPDATE account_sessions SET recovery_at=' + (DUE - 15 * MIN),
    'code kind': "UPDATE account_sessions SET recovery_kind='phone'", 'no code': 'UPDATE account_sessions SET recovery_at=NULL', 'future code': 'UPDATE account_sessions SET recovery_at=' + (DUE + 1),
    'other request': "UPDATE account_recoveries SET new_value='61400000098'", 'lost mac': "UPDATE account_recoveries SET lost_mac='x'", 'other owner': "UPDATE account_recoveries SET member_id=(SELECT id FROM account_members WHERE name='ben')"
  };
  for (const [name, sql] of Object.entries(changes)) {
    clock = T0; const h = makeHost(), b = await opened(h), watcher = await h.as('ava', {checkedAt: T0}); await ready(h, b); dropTriggers(h);
    mail = []; h.before = {match: /UPDATE account_recoveries SET state='completed'/, run: () => h.sql.exec(sql)};
    const r = await complete(b); assert.ok(r.status >= 400 && r.status < 500, name + ' ' + r.status + ' ' + r.text);
    assert.equal(h.before, null, name + ': the race ran');
    assert.notEqual(h.contacts('ava').phone, stored.phone, name); assert.equal(h.n("SELECT count(*) n FROM account_recoveries WHERE state='completed'"), 0, name);
    if (!/account_sessions/.test(sql)) assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE id=?', watcher.sessionId), 1, name + ': no session ended');
    assert.equal(notices().length, 0, name);
  }
});
await t('concurrent completions: exactly one, one notice', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b); mail = []; h.yield = true;
  const out = await Promise.all([1, 2, 3, 4].map(() => complete(b.twin())));
  assert.equal(out.filter(r => r.status === 200).length, 1, out.map(r => r.text).join()); assert.equal(h.contacts('ava').phone, stored.phone); assert.equal(notices().length, 1);
  expect(await complete(b), 409, 'no_open_request');     // a reused code after completion does nothing
});
await t('a completion that lost the race touches nothing, even what changed after the winner', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b);
  h.before = {match: /UPDATE account_recoveries SET state='completed'/, run: async () => { expect(await complete(b.twin()), 200); h.sql.exec("UPDATE account_contacts SET value='61400000088' WHERE value='61400000099'"); }};
  expect(await complete(b), 409, 'no_open_request'); assert.equal(h.contacts('ava').phone, '61400000088');
});
await t('complete against cancel: whichever write is first wins, whole', async () => {
  for (const who of ['ava', 'ben']) {
    const cancel = (h, b) => who === 'ava' ? b.twin().call(R + '/cancel', {}) : h.as('ben', {checkedAt: clock}).then(x => adminCancel(x, h.ids.ava));
    clock = T0; let h = makeHost(), b = await opened(h); await ready(h, b);
    h.before = {match: /UPDATE account_recoveries SET state='completed'/, run: async () => expect(await cancel(h, b), 200)};
    expect(await complete(b), 409, 'no_open_request'); assert.equal(h.contacts('ava').phone, '61400000001'); assert.equal(h.row().state, 'cancelled');
    clock = T0; h = makeHost(); b = await opened(h); await ready(h, b); expect(await complete(b), 200);
    expect(await cancel(h, b), 409, 'no_open_request'); assert.equal(h.row().state, 'completed');
    clock = T0; h = makeHost(); b = await opened(h); await ready(h, b); const tab = b.twin(); h.yield = true;
    const [x, y] = await Promise.all([complete(b), cancel(h, tab)]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]); assert.equal(h.contacts('ava').phone === stored.phone, x.status === 200);
  }
});
await t('a wrong, foreign or missing new-contact code does not complete, and five tries end it', async () => {
  const h = makeHost(), b = await opened(h), code = await ready(h, b);
  const noCookie = b.twin(); noCookie.jar.delete('__Host-mt_challenge'); expect(await complete(noCookie, code), 401, 'wrong_or_expired_code');
  const x = await h.as('ava'); h.sql.prepare("UPDATE account_sessions SET recovery_at=?,recovery_kind='email' WHERE id=?").run(clock, x.sessionId);
  x.jar.set('__Host-mt_challenge', b.jar.get('__Host-mt_challenge')); expect(await complete(x, code), 401, 'wrong_or_expired_code');
  for (let i = 0; i < 5; i++) expect(await complete(b, wrong(code)), 401); expect(await complete(b, code), 401);
  assert.equal(h.contacts('ava').phone, '61400000001');
  // the code on the remaining contact cannot be given as the code on the new one
  clock = T0; const g = makeHost(), c = await opened(g); clock = DUE; await proof(c); clock += 2 * MIN;
  expect(await c.call(R + '/code', {kind: 'phone'}), 202); expect(await complete(c, await c.setCode()), 401);
  // and the code on the new one is not a sign-in, check or recovery code
  clock = T0; const k = makeHost(), d = await opened(k), fresh = await ready(k, d);
  expect(await d.call('/api/auth/verify', {code: fresh}), 401); expect(await d.call('/api/auth/check/verify', {code: fresh}), 401); expect(await d.call(R + '/check', {code: fresh}), 401);
});
await t('the new contact gets a code only for an open, mature request with a recent code', async () => {
  const h = makeHost(), b = await h.as('ava');
  expect(await b.call(R + '/new-code', {}), 409, 'no_open_request');
  await proof(b); expect(await start(b), 201); expect(await b.call(R + '/new-code', {}), 409, 'too_early');
  clock = DUE; expect(await b.call(R + '/new-code', {}), 403, 'recovery_code_required');
  await proof(b); const jobs = g => g.n('SELECT count(*) n FROM account_code_jobs');
  expect(await b.call(R + '/new-code', {}), 202); assert.equal(jobs(h), 1);
  for (const sql of ["UPDATE account_recoveries SET state='cancelled'", 'UPDATE account_recoveries SET opened_at=opened_at+1', "UPDATE account_members SET role='driver' WHERE name='ava'", 'UPDATE account_recoveries SET opened_at=' + (DUE - 8 * DAY - 1), "UPDATE account_recoveries SET new_value='61400000098'"]) {
    clock = T0; const g = makeHost(), c = await opened(g); clock = DUE; await proof(c); dropTriggers(g);
    g.before = {match: /INSERT INTO account_challenges/, run: () => g.sql.exec(sql)}; expect(await c.call(R + '/new-code', {}), 202); assert.equal(g.before, null); assert.equal(jobs(g), 0, sql);
  }
  for (const sql of ["UPDATE account_members SET role='driver' WHERE name='ava'", "UPDATE account_contacts SET verified_at=NULL WHERE value='61400000001'", "UPDATE account_contacts SET verified_at=NULL WHERE value='ava@example.com'"]) {
    clock = T0; const g = makeHost(), c = await g.as('ava'); g.before = {match: /INSERT INTO account_challenges/, run: () => g.sql.exec(sql)};
    expect(await c.call(R + '/code', {kind: 'email'}), 202); assert.equal(jobs(g), 0, sql);
  }
});
await t('the relay is given a recovery code only while its reason still stands', async () => {
  const take = h => W.authClaimCode(h.env, clock);
  const cases = [null, 'DELETE FROM account_sessions', "UPDATE account_members SET role='driver' WHERE name='ava'", "UPDATE account_members SET status='revoked',role=NULL WHERE name='ava'", "UPDATE account_recoveries SET state='cancelled'", 'UPDATE account_recoveries SET opened_at=opened_at+1', "UPDATE account_recoveries SET new_value='61400000098'",
    'UPDATE account_recoveries SET opened_at=' + (DUE - 8 * DAY - 1), "INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) SELECT id,'phone','61400000099',1,1 FROM account_members WHERE name='dan'"];
  for (const sql of cases) {
    clock = T0; const h = makeHost(), b = await opened(h); clock = DUE; await proof(b); dropTriggers(h);
    expect(await b.call(R + '/new-code', {}), 202); if (sql) h.sql.exec(sql);
    assert.equal((await take(h))?.phone, sql ? undefined : stored.phone, sql);
  }
  for (const sql of [null, 'DELETE FROM account_sessions', "UPDATE account_contacts SET value='61400000070' WHERE value='61400000001'", "UPDATE account_members SET status='revoked',role=NULL WHERE name='ava'"]) {
    clock = T0; const h = makeHost(), b = await h.as('ava'); expect(await b.call(R + '/code', {kind: 'email'}), 202); if (sql) h.sql.exec(sql);
    assert.equal((await take(h))?.phone, sql ? undefined : '61400000001', sql);
  }
});
await t('completion ends other sessions and outstanding codes; the one left has no strict check from before', async () => {
  const h = makeHost(), b = await opened(h), other = await h.as('ava', {checkedAt: T0}), ben = await h.as('ben'); await ready(h, b);
  h.sql.prepare('UPDATE account_sessions SET checked_at=? WHERE id=?').run(clock, b.sessionId);
  const s = new Browser(h); clock += 2 * MIN; expect(await s.call('/api/auth/start', {contact: 'ava@example.com'}), 202); const code = await s.setCode();
  expect(await complete(b), 200); expect(await other.call('/api/account/session'), 401); expect(await ben.call('/api/account/session'), 200);
  expect(await s.call('/api/auth/verify', {code}), 401);
  expect(await b.call('/api/invites', {email: 'n@example.com', role: 'driver'}), 403, 'check_required');
  assert.deepEqual({...h.sql.prepare('SELECT recovery_at,recovery_kind FROM account_sessions WHERE id=?').get(b.sessionId)}, {recovery_at: null, recovery_kind: null});
});

// ===== cancellation =====
await t('cancel: the member without any code, or another Admin with the strict check; nobody else', async () => {
  const h = makeHost(), b = await opened(h), ava = h.ids.ava;
  expect(await adminCancel(new Browser(h), ava), 401, 'unauthenticated');
  expect(await adminCancel(await h.as('dan', {checkedAt: T0}), ava), 403, 'forbidden');
  expect(await adminCancel(await h.as('ben'), ava), 403, 'check_required');
  expect(await adminCancel(await h.as('ben', {checkedAt: T0 - 15 * MIN}), ava), 403, 'check_required');
  expect(await adminCancel(await h.as('ava', {checkedAt: T0}), ava), 403, 'own_request');
  expect(await adminCancel(await h.as('ben', {checkedAt: T0}), randomUUID()), 404, 'not_found');
  expect(await adminCancel(await h.as('ben', {checkedAt: T0}), h.ids.dan), 409, 'no_open_request');
  expect(await (await h.as('ben', {checkedAt: T0})).call('/api/account/members/' + ava + '/recovery/cancel'), 405);
  expect(await (await h.as('cid')).call(R + '/cancel', {}), 409, 'no_open_request');     // own route touches only one's own
  assert.equal(h.row().state, 'open');
  assert.deepEqual(expect(await adminCancel(await h.as('ben', {checkedAt: T0}), ava), 200).json, {cancelled: true}); assert.equal(h.row().state, 'cancelled');
  clock = DUE; await proof(b); expect(await b.call(R + '/new-code', {}), 409, 'no_open_request'); expect(await complete(b), 409, 'no_open_request');
  clock = T0; const g = makeHost(); await opened(g); const other = await g.as('ava'); assert.deepEqual(expect(await other.call(R + '/cancel', {}), 200).json, {cancelled: true}); expect(await other.call(R + '/cancel', {}), 409, 'no_open_request');
  clock = T0; const k = makeHost(), c = await opened(k); clock = END + 1; expect(await c.call(R + '/cancel', {}), 409, 'no_open_request');     // expired: nothing to cancel
  for (const sql of ["UPDATE account_members SET role='driver' WHERE name='ben'", "UPDATE account_members SET status='revoked',role=NULL WHERE name='ben'", "UPDATE account_members SET position_id='driver' WHERE name='ben'", 'UPDATE account_sessions SET checked_at=NULL', 'DELETE FROM account_sessions']) {
    clock = T0; const m = makeHost(); await opened(m); const x = await m.as('ben', {checkedAt: T0});
    m.before = {match: /UPDATE account_recoveries SET state='cancelled'/, run: () => m.sql.exec(sql)}; const out = await adminCancel(x, m.ids.ava);
    assert.ok([401, 403].includes(out.status), sql + out.text); assert.equal(m.row().state, 'open', sql); assert.equal(m.before, null);
  }
});
await t('a code proved on the lost contact cancels: ordinary sign-in, strict check, recovery code, invite; other codes do not', async () => {
  for (const lost of ['phone', 'email']) {
    const gone = lost === 'phone' ? '+61400000001' : 'ava@example.com', kept = lost === 'phone' ? 'ava@example.com' : '+61400000001';
    clock = T0; let h = makeHost(); await opened(h, lost); clock += 2 * MIN; await signIn(h, kept); await signIn(h, 'dan@example.com'); assert.equal(h.row().state, 'open');
    const miss = new Browser(h); expect(await miss.call('/api/auth/start', {contact: gone}), 202); expect(await miss.call('/api/auth/verify', {code: wrong(await miss.setCode())}), 401); assert.equal(h.row().state, 'open', 'a wrong code does not');
    expect(await miss.call('/api/auth/verify', {code: '135790'}), 200); assert.equal(h.row().state, 'cancelled', lost + ' sign-in');
    clock = T0; h = makeHost(); await opened(h, lost); clock += 2 * MIN; const c = await h.as('ava', {signedInKind: lost === 'phone' ? 'email' : 'phone'});
    expect(await c.call('/api/auth/check/start', {}), 202); expect(await c.call('/api/auth/check/verify', {code: await c.setCode()}), 200); assert.equal(h.row().state, 'cancelled', lost + ' check');
    clock = T0; h = makeHost(); await opened(h, lost); clock += 2 * MIN; await proof(await h.as('ava'), lost === 'phone' ? 'email' : 'phone'); assert.equal(h.row().state, 'cancelled', lost + ' recovery code');
  }
  clock = T0; const h = makeHost(); await opened(h); h.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,browser_mac,code_mac,created_at,expires_at,invite_id) SELECT 'i','invite','phone',lost_mac,'b','c',1,2,'x' FROM account_recoveries").run();
  h.sql.exec("UPDATE account_challenges SET attempts=1 WHERE id='i'"); assert.equal(h.row().state, 'open'); h.sql.exec("UPDATE account_challenges SET verified_at=1 WHERE id='i'"); assert.equal(h.row().state, 'cancelled');
});
await t('a finished request is never turned into a cancelled one', async () => {
  const h = makeHost(), b = await opened(h); await ready(h, b); mailMode = '500'; expect(await complete(b), 200);
  h.person('eve', 'driver', {phone: '61400000001'}); await signIn(h, '+61400000001'); h.sql.prepare("UPDATE account_contacts SET value='z@example.com' WHERE kind='email' AND member_id=?").run(h.ids.ava); h.sql.prepare("UPDATE account_members SET role='driver' WHERE id=?").run(h.ids.ava);
  assert.equal(h.row().state, 'completed');
});
await t('a change of either contact, the status or the role cancels, whichever route or hand makes it', async () => {
  const ben = h => h.as('ben', {checkedAt: clock}), id = h => h.ids.ava;
  const changes = {
    'Admin replaces the lost contact': async h => expect(await (await ben(h)).call('/api/account/members/' + id(h) + '/contact', {kind: 'phone', value: '+61400000061'}), 201),
    'Admin replaces the remaining contact': async h => expect(await (await ben(h)).call('/api/account/members/' + id(h) + '/contact', {kind: 'email', value: 'q@example.com'}), 201),
    'member replaces own contact': async h => { const b = await h.as('ava', {checkedAt: clock}); expect(await b.call('/api/account/contacts', {kind: 'email', value: 'q@example.com'}), 202); expect(await b.call('/api/account/contacts/verify', {kind: 'email', value: 'q@example.com', code: await b.setCode()}), 200); },
    demoted: async h => expect(await (await ben(h)).call('/api/account/members', {id: id(h), version: 1, status: 'active', role: 'organiser'}), 200),
    revoked: async h => expect(await (await ben(h)).call('/api/account/members', {id: id(h), version: 1, status: 'revoked'}), 200),
    'contact removed by hand': h => h.sql.prepare("DELETE FROM account_contacts WHERE kind='phone' AND member_id=?").run(id(h)),
    'contact unverified by hand': h => h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE kind='email' AND member_id=?").run(id(h)),
    'contact moved by hand': h => h.sql.prepare("UPDATE account_contacts SET member_id=? WHERE kind='phone' AND member_id=?").run(h.ids.dan, id(h)),
    'role by hand, position kept': h => h.sql.prepare("UPDATE account_members SET role='driver' WHERE id=?").run(id(h)),
    'position by hand': h => h.sql.prepare("UPDATE account_members SET position_id='driver' WHERE id=?").run(id(h))
  };
  for (const [name, change] of Object.entries(changes)) { clock = T0; const h = makeHost(); if (/kept/.test(name)) h.sql.exec("UPDATE account_members SET position_id='admin' WHERE name='ava'"); await opened(h); clock += 2 * MIN; await change(h); assert.equal(h.row().state, 'cancelled', name); }
  // restoring does not revive it
  clock = T0; const h = makeHost(), b = await opened(h); h.sql.prepare("UPDATE account_members SET role='driver' WHERE id=?").run(h.ids.ava); h.sql.prepare("UPDATE account_members SET role='admin' WHERE id=?").run(h.ids.ava);
  clock = DUE; await proof(b); expect(await b.call(R + '/new-code', {}), 409, 'no_open_request');
  // another member's change, and a save that changes nothing, leave it open
  clock = T0; const g = makeHost(); await opened(g); const x = await g.as('ben', {checkedAt: T0});
  expect(await x.call('/api/account/members', {id: g.ids.dan, version: 1, status: 'revoked'}), 200); expect(await x.call('/api/account/members/' + g.ids.cid + '/contact', {kind: 'phone', value: '+61400000066'}), 201);
  g.sql.prepare("UPDATE account_members SET version=version+1,profile_name='New',role='admin',status='active' WHERE id=?").run(g.ids.ava); g.sql.prepare('UPDATE account_contacts SET value=value,verified_at=verified_at WHERE member_id=?').run(g.ids.ava);
  assert.equal(g.row().state, 'open');
});

// ===== who can see it =====
await t('only the member and other Admins see the open request, and Admins see no contact value', async () => {
  const h = makeHost(), b = await opened(h), times = {startedAt: new Date(T0).toISOString(), readyAt: new Date(DUE).toISOString(), expiresAt: new Date(END).toISOString()};
  assert.deepEqual((await b.call('/api/account/session')).json.recovery, {kind: 'phone', value: stored.phone, ...times});
  assert.equal((await (await h.as('ben')).call('/api/account/session')).json.recovery, undefined); assert.deepEqual((await (await h.as('ben')).call(R)).json, {recovery: null});
  assert.equal((await (await h.as('dan')).call('/api/account/session')).json.recovery, undefined); expect(await (await h.as('dan')).call('/api/account/members'), 403);
  const list = expect(await (await h.as('ben')).call('/api/account/members'), 200); assert.doesNotMatch(list.text, /61400000099|61400000001/);
  assert.deepEqual(list.json.members.filter(m => m.recovery).map(m => [m.id, m.recovery]), [[h.ids.ava, {kind: 'phone', ...times}]]);
  clock = END; assert.equal((await (await h.as('ben')).call('/api/account/members')).json.members.filter(m => m.recovery).length, 1);
  clock = END + 1; assert.equal((await (await h.as('ben')).call('/api/account/members')).json.members.filter(m => m.recovery).length, 0); assert.deepEqual((await (await h.as('ava')).call(R)).json, {recovery: null});
});
await t('a new contact someone else holds gets the same replies and no code; nothing tells who holds it', async () => {
  const shape = async taken => {
    clock = T0; mail = []; const h = makeHost(); if (taken) h.person('eve', 'driver', {phone: stored.phone});
    const b = await proof(await h.as('ava')), out = [await start(b)]; clock = DUE; await proof(b); out.push(await b.call(R + '/new-code', {}));
    const jobs = h.n('SELECT count(*) n FROM account_code_jobs'); out.push(await complete(b, '000001'));
    return {jobs, seen: out.map(r => [r.status, r.text, r.cookies.map(c => c.replace(/=[^;]*/, ''))]), b, h};
  };
  const free = await shape(false), taken = await shape(true);
  assert.deepEqual(taken.seen, free.seen); assert.deepEqual([free.jobs, taken.jobs], [1, 0]);
  expect(await complete(taken.b, await taken.b.setCode()), 401, 'wrong_or_expired_code'); assert.equal(taken.h.contacts('ava').phone, '61400000001');
  // A revoked member's stored email counts as held, as elsewhere.
  clock = T0; mail = []; const h = makeHost(); h.person('rex', 'driver', {}, 'revoked'); h.sql.prepare('UPDATE account_members SET email=? WHERE id=?').run('Fresh@example.com', h.ids.rex);
  const b = await opened(h, 'email'); clock = DUE; await proof(b, 'email'); expect(await b.call(R + '/new-code', {}), 202); assert.equal(mailed('fresh@example.com'), undefined);
  // Taken after its code went out: the caller has proved the contact, so is told.
  clock = T0; const g = makeHost(), c = await opened(g); await ready(g, c); g.person('eve', 'driver', {phone: stored.phone}); expect(await complete(c), 409, 'contact_unavailable'); assert.equal(g.row().state, 'open');
});

// ===== limits =====
await t('both code sends use the existing limits: 60 seconds, five an hour, three live, the site cap', async () => {
  const h = makeHost(), b = await h.as('ava'), n = () => h.n("SELECT count(*) n FROM account_challenges WHERE purpose='recovery'");
  expect(await b.call(R + '/code', {kind: 'phone'}), 202); assert.equal(expect(await b.call(R + '/code', {kind: 'phone'}), 429, 'too_many_requests').json.retryAt, new Date(T0 + MIN).toISOString()); assert.equal(n(), 1, '60 s');
  const s = new Browser(h); expect(await s.call('/api/auth/start', {contact: 'ava@example.com'}), 202); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 1, 'shared with sign-in');
  for (let i = 0; i < 4; i++) { clock += 61_000; await b.call(R + '/code', {kind: 'phone'}); } assert.equal(n(), 3, 'three live'); assert.equal(expect(await b.call(R + '/code', {kind: 'phone'}), 429).json.retryAt, new Date(T0 + 10 * MIN).toISOString(), 'when the first lapses');
  h.sql.exec('UPDATE account_challenges SET used_at=1'); for (let i = 0; i < 6; i++) { clock += 61_000; await b.call(R + '/code', {kind: 'phone'}); h.sql.exec('UPDATE account_challenges SET used_at=1'); } assert.equal(n(), 5, 'five an hour'); assert.equal(expect(await b.call(R + '/code', {kind: 'phone'}), 429).json.retryAt, new Date(T0 + HOUR).toISOString());
  clock = T0; const g = makeHost(), c = await opened(g); clock = DUE; await proof(c);
  const m = () => g.n("SELECT count(*) n FROM account_challenges WHERE purpose='recovery_new'"); expect(await c.call(R + '/new-code', {}), 202); assert.equal(expect(await c.call(R + '/new-code', {}), 429, 'too_many_requests').json.retryAt, new Date(DUE + MIN).toISOString()); assert.equal(m(), 1);
  for (let i = 0; i < 8; i++) { clock += 211_000; await c.call(R + '/new-code', {}); // 3.5 minutes apart: a member's own requests count for the whole ten minutes, used or not
    g.sql.exec("UPDATE account_challenges SET used_at=1 WHERE purpose='recovery_new'"); } assert.equal(m(), 5, 'five an hour on the new contact');
  clock = T0; mail = []; const k = makeHost(), d = await k.as('ava'); k.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES('site:all','hour',?,60,1,?)").run(Math.floor(T0 / HOUR) * HOUR, END);
  expect(await d.call(R + '/code', {kind: 'phone'}), 202); assert.equal(mail.length, 0, 'site cap: nothing sent, nothing told');
  // The new contact held by someone else by now, or its holder asking for codes: the same answers as a free one.
  const seen = []; for (const held of [false, true]) { clock = T0; const x = makeHost(), y = await opened(x); clock = DUE; await proof(y); if (held) { x.person('late', 'driver', {phone: stored.phone}); await new Browser(x).call('/api/auth/start', {contact: NEW.phone}); }
    const r = await y.call(R + '/new-code', {}); seen.push(r.status + r.text); }
  assert.deepEqual(seen, Array(2).fill('202' + JSON.stringify({sent: true}))); clock = T0;
  delete k.env.FIELD_EMAIL_API_KEY; expect(await d.call(R + '/code', {kind: 'phone'}), 503, 'email_unavailable');
  k.sql.exec('UPDATE field_wa_heartbeat SET codes=0'); expect(await d.call(R + '/code', {kind: 'email'}), 503, 'whatsapp_unavailable');
});

// ===== cleanup and schema =====
await t('cleanup removes cancelled, expired, abandoned and told records only', async () => {
  const h = makeHost(), put = (id, who, state, more = {}) => {
    const r = {created_at: T0, opened_at: null, completed_at: null, notice_sent_at: null, ...more};
    h.sql.prepare("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at,opened_at,completed_at,notice_sent_at,notice_tried_at) VALUES(?,?,'phone','a',1,'m','b',1,'c',?,?,?,?,?,?)").run(id, h.ids[who], state, r.created_at, r.opened_at, r.completed_at, r.notice_sent_at, T0);
  };
  put('can', 'ava', 'cancelled'); put('exp', 'ava', 'open', {opened_at: T0 - 8 * DAY - 1}); put('end', 'ben', 'open', {opened_at: T0 - 8 * DAY}); put('pold', 'cid', 'pending', {created_at: T0 - 5 * MIN}); put('pnew', 'dan', 'pending', {created_at: T0 - 5 * MIN + 1});
  put('told', 'ava', 'completed', {completed_at: T0, notice_sent_at: T0}); put('due', 'ava', 'completed', {completed_at: T0 - 7 * DAY + 1}); put('over', 'ava', 'completed', {completed_at: T0 - 7 * DAY});
  await assert.rejects(W.authRecoveryTick(h.env), 'one was given up unsent'); assert.deepEqual(h.sql.prepare('SELECT id FROM account_recoveries ORDER BY id').all().map(r => r.id), ['due', 'end', 'pnew']);
  const res = await W.default.fetch(new Request(origin + '/api/v1/jobs/tick', {method: 'POST', headers: {Authorization: 'Bearer ' + h.env.FIELD_JOBS_TOKEN}}), h.env, {waitUntil() {}}); assert.equal((await res.json()).jobs.recovery, 'ok');
});
await t('the table itself refuses a second open row and a bad state; no column stores a code', async () => {
  const h = makeHost(); await opened(h); const copy = st => h.sql.exec("INSERT INTO account_recoveries(id,member_id,kind,lost_value,lost_verified_at,lost_mac,remaining_value,remaining_verified_at,new_value,state,created_at) SELECT '" + randomUUID() + "',member_id,kind,lost_value,1,lost_mac,remaining_value,1,new_value,'" + st + "',1 FROM account_recoveries LIMIT 1");
  assert.throws(() => copy('pending')); assert.throws(() => copy('odd')); copy('cancelled');
  assert.throws(() => h.sql.exec("UPDATE account_recoveries SET state='pending'"));
  assert.doesNotMatch(Object.keys(h.row()).join(), /code/);
});
console.log('Passed', passed, 'contact recovery groups.');
