// Invites, contacts and the extra check, through the built Worker (run `npm run build` first).
import {readFileSync as read, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {seedMember, seedContact, sessionCookie} from '../session-fixture.mjs';

const W = await import('../../dist/server/index.js');
const migrations = readdirSync('drizzle').filter(x => x.endsWith('.sql')).sort();
const MIN = 60_000, DAY = 864e5, T0 = Date.now(), origin = 'https://mitzvah.test';
let clock = T0;
Date.now = () => clock;
const sent = [];
globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', {status: 200}); };
const mailed = to => { const m = sent.findLast(x => x.to[0] === to); return m && /(?<!\d)(\d{6})(?!\d)/.exec(m.text)[1]; };
const wrong = c => String((Number(c) + 1) % 1e6).padStart(6, '0');
const sha = text => createHash('sha256').update(text).digest('hex');

function makeHost(extra = {}) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const f of migrations) sql.exec(read('drizzle/' + f, 'utf8'));
  const h = {sql, yield: false, n: (q, ...a) => sql.prepare(q).get(...a)?.n};
  const tick = () => h.yield ? new Promise(r => setImmediate(r)) : undefined;
  const stmt = (q, v = []) => {
    const run = () => ({results: sql.prepare(q).all(...v), success: true, meta: {}});
    return {bind: (...a) => stmt(q, a), execute: run, all: async () => { await tick(); return run(); }, run: async () => { await tick(); return run(); },
      first: async () => { await tick(); return sql.prepare(q).get(...v) ?? null; }};
  };
  h.DB = {prepare: q => stmt(q), async batch(items) {
    await tick(); if (h.beforeBatch) { const f = h.beforeBatch; h.beforeBatch = null; f(); }
    sql.exec('BEGIN');
    try { const r = items.map(i => i.execute()); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; }
  }};
  h.env = {DB: h.DB, FIELD_AUTH_SECRET: 'test-secret-'.padEnd(44, 's'), FIELD_EMAIL_API_KEY: 'fake-'.padEnd(20, 'k'), FIELD_EMAIL_FROM: 'x <x@example.invalid>',
    FIELD_AUTH_ENABLE_WHATSAPP: 'true', FIELD_AUTH_RELAY_TOKEN: 'relay-'.padEnd(44, 'q'), ...extra};
  // Phone entry needs WhatsApp on: the switch, the code token and a fresh paired heartbeat that reports codes.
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
    const cookie = await sessionCookie(sql, h.ids[key], {createdAt: clock, checkedAt: clock, ...opts});
    b.jar.set('__Host-mt_session', cookie.split('=')[1]);
    return b;
  };
  h.person('admin', 'admin', {email: 'admin@example.com', phone: '61400000001'});
  h.person('dana');
  return h;
}
class Browser {
  constructor(h) { this.h = h; this.jar = new Map(); }
  async call(path, body, method = body === undefined ? 'GET' : 'POST', headers = {}) {
    const pending = [], cookie = [...this.jar].map(([k, v]) => k + '=' + v).join('; ');
    const res = await W.default.fetch(new Request(origin + path, {method, headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {Cookie: cookie} : {}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body)}), this.h.env, {waitUntil: p => pending.push(p)});
    const text = await res.text();
    const cookies = res.headers.getSetCookie();
    for (const c of cookies) { const pair = c.split('; ')[0], i = pair.indexOf('='); if (c.includes('Max-Age=0')) this.jar.delete(pair.slice(0, i)); else this.jar.set(pair.slice(0, i), pair.slice(i + 1)); }
    await Promise.all(pending);
    let json = null; try { json = JSON.parse(text); } catch {}
    return {status: res.status, json, text, cookies, error: json?.error};
  }
  get challenge() { return this.jar.get('__Host-mt_challenge')?.split('.')[0]; }
  // Phone codes are not delivered in this suite: give the stored challenge a known code instead.
  async setCode(code = '135790') { this.h.sql.prepare('UPDATE account_challenges SET code_mac=? WHERE id=?').run(await W.authMac(this.h.env, 'code', this.challenge + ':' + code), this.challenge); return code; }
}
const expect = (r, status, error) => { assert.equal(r.status, status, r.text); if (error) assert.equal(r.error, error, r.text); return r; };
let passed = 0;
async function t(name, fn) { clock = T0; sent.length = 0; try { await fn(); passed++; } catch (e) { e.message = '[' + name + '] ' + e.message; if (process.env.ALL) { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; } else throw e; } }

const invite = async (h, body) => expect(await (await h.as('admin')).call('/api/invites', {role: 'driver', ...body}), 201).json;
// A browser that has proved `contact` against the invite link.
async function proved(h, token, contact) {
  const b = new Browser(h);
  expect(await b.call('/api/auth/start', {contact, inviteToken: token}), 202);
  const code = contact.includes('@') ? mailed(contact) : await b.setCode();
  const v = expect(await b.call('/api/auth/verify', {code}), 200);
  assert.deepEqual(v.json, {verified: true});
  return b;
}
const redeem = (b, token, name = 'Recipient') => b.call('/api/invites/redeem', {token, name});

await t('a link without a code, and a code without a link, are both refused', async () => {
  const h = makeHost(), a = await invite(h, {email: 'new@example.com'}), other = await invite(h, {email: 'other@example.com'});
  expect(await redeem(new Browser(h), a.token), 401, 'unauthenticated');
  expect(await redeem(await h.as('dana'), a.token), 401, 'unauthenticated');
  const unproved = new Browser(h); await unproved.call('/api/auth/start', {contact: 'new@example.com', inviteToken: a.token});
  expect(await redeem(unproved, a.token), 401, 'unauthenticated'); clock += 2 * MIN;
  const b = await proved(h, a.token, 'new@example.com');
  expect(await redeem(b, 'A'.repeat(43)), 404, 'invalid_invite');
  expect(await redeem(b, other.token), 403, 'wrong_account');
  const stolen = new Browser(h); stolen.jar.set('__Host-mt_challenge', b.challenge + '.' + 'A'.repeat(43));
  expect(await redeem(stolen, a.token), 401, 'unauthenticated');
  expect(await new Browser(h).call('/api/auth/verify', {code: mailed('new@example.com')}), 401);
  assert.equal(h.n('SELECT count(*) n FROM account_members'), 2);
  expect(await redeem(b, a.token), 200);
});
await t('either invited contact accepts; the other stays unverified and cannot sign in', async () => {
  for (const use of ['email', 'phone']) {
    const h = makeHost(), a = await invite(h, {email: 'both@example.com', phone: '0412 345 678', name: 'Suggested'});
    assert.equal(a.invite.phone, '61412345678');
    const b = await proved(h, a.token, use === 'email' ? 'both@example.com' : '+61 412 345 678');
    const r = expect(await redeem(b, a.token), 200);
    assert.equal(r.json.account.name, 'Recipient'); assert.equal(r.json.account.role, 'driver'); assert.equal(r.json.account.status, 'active');
    assert.equal(r.json.account.subject, 'member:' + r.json.account.id);
    assert.ok(r.cookies.some(c => /^__Host-mt_session=[\w-]{43}; Max-Age=7776000; Path=\/; Secure; HttpOnly; SameSite=Lax$/.test(c)));
    const mine = expect(await b.call('/api/account/contacts'), 200).json;
    assert.deepEqual(mine, {contacts: [{kind: 'email', value: 'both@example.com', verified: use === 'email'}, {kind: 'phone', value: '61412345678', verified: use === 'phone'}], checkedAt: clock, checkRecent: true});
    clock += 2 * MIN; sent.length = 0;
    const s = new Browser(h); await s.call('/api/auth/start', {contact: use === 'email' ? '0412345678' : 'both@example.com'});
    assert.equal(sent.length, 0); await s.setCode();
    expect(await s.call('/api/auth/verify', {code: '135790'}), 401);
  }
});
await t('redeem: one use, concurrent, 10 minutes, revoked, expired, contact taken meanwhile', async () => {
  let h = makeHost(); h.yield = true;
  let a = await invite(h, {email: 'new@example.com'}), b = await proved(h, a.token, 'new@example.com');
  const jar = new Map(b.jar), tabs = [0, 1, 2].map(() => { const x = new Browser(h); x.jar = new Map(jar); return x; });
  const rs = await Promise.all(tabs.map(x => redeem(x, a.token)));
  assert.equal(rs.filter(r => r.status === 200).length, 1); for (const r of rs) if (r.status !== 200) assert.ok([401, 409].includes(r.status), r.text);
  assert.equal(h.n("SELECT count(*) n FROM account_members WHERE email='new@example.com'"), 1); assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='new@example.com'"), 1);
  const won = tabs[rs.findIndex(r => r.status === 200)];
  const again = expect(await redeem(won, a.token, 'Altered'), 200); assert.equal(again.json.account.name, 'Recipient'); assert.equal(again.cookies.length, 0);
  const replay = new Browser(h); replay.jar = new Map(jar); expect(await redeem(replay, a.token), 401, 'unauthenticated');
  for (const [dt, want] of [[10 * MIN - 1, 200], [10 * MIN, 401]]) { clock = T0; h = makeHost(); a = await invite(h, {email: 'n@example.com'}); b = await proved(h, a.token, 'n@example.com'); clock = T0 + dt; expect(await redeem(b, a.token), want); }
  clock = T0; h = makeHost(); a = await invite(h, {email: 'n@example.com'}); b = await proved(h, a.token, 'n@example.com');
  expect(await (await h.as('admin')).call('/api/invites/' + a.invite.id + '/revoke', {}), 200); expect(await redeem(b, a.token), 410, 'invite_revoked');
  h = makeHost(); a = await invite(h, {email: 'n@example.com'}); b = await proved(h, a.token, 'n@example.com');
  h.sql.prepare("UPDATE crew_invites SET expires_at='2000-01-01T00:00:00.000Z'").run(); expect(await redeem(b, a.token), 410, 'invite_expired');
  // changed between the read and the write: the write itself refuses
  for (const [change, status, error] of [
    [x => x.sql.prepare("UPDATE crew_invites SET status='revoked'").run(), 410, 'invite_revoked'],
    [x => x.sql.prepare("UPDATE crew_invites SET expires_at='2000-01-01T00:00:00.000Z'").run(), 410, 'invite_expired'],
    [x => x.person('late', 'driver', {phone: '61412345678'}), 409, 'already_active'],
    [x => x.person('late', 'driver', {phone: '61412345678'}, 'revoked'), 409, 'access_revoked'],
    [x => x.sql.prepare('UPDATE account_challenges SET used_at=1').run(), 401, 'unauthenticated']
  ]) {
    h = makeHost(); sent.length = 0; a = await invite(h, {email: 'n@example.com', phone: '61412345678'}); b = await proved(h, a.token, 'n@example.com');
    h.beforeBatch = () => change(h); expect(await redeem(b, a.token), status, error); assert.equal(h.n("SELECT count(*) n FROM account_members WHERE email='n@example.com'"), 0);
  }
});
await t('an Admin invite needs both contacts; contact rules on create', async () => {
  const h = makeHost(), admin = await h.as('admin'), make = body => admin.call('/api/invites', body);
  expect(await make({role: 'admin', email: 'a@example.com'}), 400, 'both_contacts_required');
  expect(await make({role: 'admin', phone: '0412345678'}), 400, 'both_contacts_required');
  expect(await make({role: 'admin', email: 'a@example.com', phone: '0412345678'}), 201);
  expect(await make({role: 'driver'}), 400, 'contact_required'); expect(await make({role: 'driver', email: '0412345679'}), 400, 'invalid_email');
  expect(await make({role: 'driver', phone: 'b@example.com'}), 400, 'invalid_phone'); expect(await make({role: 'driver', phone: '4155550132'}), 400, 'invalid_phone');
  expect(await make({role: 'driver', phone: '+61412345678'}), 409, 'pending_invite_exists'); expect(await make({role: 'driver', email: 'A@EXAMPLE.com', phone: '0412000000'}), 409, 'pending_invite_exists');
});
await t('a contact held by another active or revoked member is refused for an invite', async () => {
  const h = makeHost(); h.person('held', 'driver', {phone: '61411111111'}); h.person('gone', 'driver', {phone: '61422222222'}, 'revoked');
  const admin = await h.as('admin');
  expect(await admin.call('/api/invites', {role: 'driver', phone: '0411 111 111'}), 409, 'already_active');
  expect(await admin.call('/api/invites', {role: 'driver', phone: '0422 222 222', email: 'fresh@example.com'}), 409, 'access_revoked');
});
await t('two phone-only invites both activate, with an empty email', async () => {
  const h = makeHost();
  for (const phone of ['0411000001', '0411000002']) { const a = await invite(h, {phone}); assert.equal(a.invite.email, null); const b = await proved(h, a.token, phone); assert.equal(expect(await redeem(b, a.token), 200).json.account.email, ''); }
  assert.equal(h.n("SELECT count(*) n FROM account_members WHERE email='' AND status='active'"), 2);
});
await t('preview needs the verified challenge, shows only the proved contact and creates nothing', async () => {
  const h = makeHost(), a = await invite(h, {email: 'p@example.com', phone: '0411000003', name: 'Eli'});
  expect(await new Browser(h).call('/api/invites/preview', {token: a.token}), 401, 'unauthenticated');
  const r = expect(await (await proved(h, a.token, 'p@example.com')).call('/api/invites/preview', {token: a.token}), 200);
  assert.deepEqual(r.json.invite, {name: 'Eli', email: 'p@example.com', phone: null, role: 'driver', positionId: 'driver', positionName: 'Driver'});
  assert.equal(h.n('SELECT count(*) n FROM account_members'), 2); assert.equal(h.sql.prepare('SELECT status FROM crew_invites').get().status, 'pending');
});
await t('the check gates member, position, invite and contact writes; reads and own records stay open', async () => {
  const h = makeHost(), dana = h.ids.dana;
  const stale = await h.as('admin', {checkedAt: null});
  const a = await invite(h, {email: 'n@example.com'});
  const writes = [['/api/account/members', {id: dana, version: 1, role: 'driver', status: 'active'}, 'PATCH'], ['/api/account/members/' + dana, {version: 1, status: 'revoked'}, 'PATCH'],
    ['/api/account/positions', {name: 'New', baseRole: 'driver'}, 'POST'], ['/api/account/positions/driver', {version: 1, name: 'Driver'}, 'PATCH'], ['/api/invites', {role: 'driver', email: 'z@example.com'}, 'POST'],
    ['/api/invites/' + a.invite.id + '/revoke', {}, 'POST'], ['/api/account/contacts', {kind: 'email', value: 'z@example.com'}, 'POST'], ['/api/account/contacts/verify', {kind: 'email', value: 'z@example.com', code: '123456'}, 'POST'],
    ['/api/account/members/' + dana + '/contact', {kind: 'email', value: 'z@example.com'}, 'POST']];
  for (const [p, body, m] of writes) expect(await stale.call(p, body, m), 403, 'check_required');
  // a driver is refused as before, not asked for a check
  const driver = await h.as('dana', {checkedAt: null});
  for (const [p, body, m] of writes.filter(w => !w[0].startsWith('/api/account/contacts'))) expect(await driver.call(p, body, m), 403, 'forbidden');
  for (const p of ['/api/account/members', '/api/account/positions', '/api/invites', '/api/account/session', '/api/account/contacts', '/api/field/media']) expect(await stale.call(p), 200);
  assert.equal(h.sql.prepare('SELECT status FROM account_members WHERE id=?').get(dana).status, 'active');
  // 15 minutes exactly
  const b = await h.as('admin'); clock += 15 * MIN - 1; expect(await b.call('/api/account/positions', {name: 'One', baseRole: 'driver'}), 201); clock += 1; expect(await b.call('/api/account/positions', {name: 'Two', baseRole: 'driver'}), 403, 'check_required');
  expect(await (await h.as('admin', {checkedAt: clock + MIN})).call('/api/account/positions', {name: 'Three', baseRole: 'driver'}), 403, 'check_required');
  for (const [p, body, m] of writes.filter(w => /contact/.test(w[0]))) expect(await (await h.as('admin')).call(p, body, m, {Origin: 'https://evil.test'}), 403, 'origin_mismatch');
});
await t('the check goes to the other contact and only its code, in the same session, sets checkedAt', async () => {
  const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'phone'});
  assert.deepEqual(expect(await b.call('/api/auth/check/start', {}), 202).json, {sent: true, kind: 'email'}); assert.deepEqual(sent.map(x => x.to[0]), ['admin@example.com']);
  const code = mailed('admin@example.com');
  expect(await b.call('/api/auth/check/verify', {code: wrong(code)}), 401);
  expect(await b.call('/api/auth/verify', {code}), 401); // a check code never signs in
  const other = await h.as('admin', {checkedAt: null, signedInKind: 'phone'}); other.jar.set('__Host-mt_challenge', b.jar.get('__Host-mt_challenge'));
  expect(await other.call('/api/auth/check/verify', {code}), 401); assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE checked_at IS NOT NULL'), 0);
  const out = new Browser(h); out.jar.set('__Host-mt_challenge', b.jar.get('__Host-mt_challenge')); expect(await out.call('/api/auth/check/verify', {code}), 401, 'sign_in_required');
  assert.deepEqual(expect(await b.call('/api/auth/check/verify', {code}), 200).json, {checked: true, checkedAt: T0});
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE checked_at IS NOT NULL'), 1);
  expect(await b.call('/api/account/positions', {name: 'One', baseRole: 'driver'}), 201);
  clock += 2 * MIN; const e = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); sent.length = 0;
  assert.equal(expect(await e.call('/api/auth/check/start', {}), 202).json.kind, 'phone'); assert.equal(sent.length, 0);
  expect(await (await h.as('admin', {checkedAt: null})).call('/api/auth/check/start', {}), 409, 'check_unavailable');
  expect(await new Browser(h).call('/api/auth/check/start', {}), 401);
  const one = await h.as('dana', {checkedAt: null, signedInKind: 'email'}); assert.equal(expect(await one.call('/api/auth/check/start', {}), 202).json.kind, 'email');
  expect(await one.call('/api/auth/check/verify', {code: mailed('dana@example.com')}), 200);
  // five wrong codes end it; a sign-in code is not a check code
  clock += 2 * MIN; const f = await h.as('dana', {checkedAt: null, signedInKind: 'email'}); await f.call('/api/auth/check/start', {}); const c = mailed('dana@example.com');
  for (let i = 0; i < 5; i++) expect(await f.call('/api/auth/check/verify', {code: wrong(c)}), 401); expect(await f.call('/api/auth/check/verify', {code: c}), 401);
  clock += 2 * MIN; await f.call('/api/auth/start', {contact: 'dana@example.com'}); expect(await f.call('/api/auth/check/verify', {code: mailed('dana@example.com')}), 401);
  // a second contact verified after the start: the same-contact code no longer counts
  clock += 20 * MIN; const g = await h.as('dana', {checkedAt: null, signedInKind: 'email'}); await g.call('/api/auth/check/start', {}); seedContact(h.sql, h.ids.dana, 'phone', '61433333333', clock);
  expect(await g.call('/api/auth/check/verify', {code: mailed('dana@example.com')}), 401);
});
await t('sign-in records which contact was used', async () => {
  const h = makeHost(), b = new Browser(h); await b.call('/api/auth/start', {contact: 'admin@example.com'}); expect(await b.call('/api/auth/verify', {code: mailed('admin@example.com')}), 200);
  assert.deepEqual({...h.sql.prepare('SELECT signed_in_kind k,checked_at c FROM account_sessions').get()}, {k: 'email', c: null});
  assert.equal(expect(await b.call('/api/auth/check/start', {}), 202).json.kind, 'phone');
});
await t('a contact replaced between the read and the claim gives no session', async () => {
  const h = makeHost(), b = new Browser(h); await b.call('/api/auth/start', {contact: 'dana@example.com'});
  h.beforeBatch = () => h.sql.prepare("UPDATE account_contacts SET value='moved@example.com' WHERE member_id=?").run(h.ids.dana);
  expect(await b.call('/api/auth/verify', {code: mailed('dana@example.com')}), 401); assert.equal(h.n('SELECT count(*) n FROM account_sessions'), 0);
});
await t('own contact: nothing is written until the code arrives; adding keeps sessions, replacing ends them', async () => {
  const h = makeHost(), b = await h.as('dana'), elsewhere = await h.as('dana');
  expect(await b.call('/api/account/contacts', {kind: 'phone', value: '0412 345 678'}), 202);
  assert.equal(h.n('SELECT count(*) n FROM account_contacts WHERE member_id=?', h.ids.dana), 1);
  const code = await b.setCode();
  expect(await b.call('/api/auth/check/verify', {code}), 401); expect(await b.call('/api/auth/verify', {code}), 401);
  expect(await b.call('/api/account/contacts/verify', {kind: 'phone', value: '0412 000 000', code}), 401);
  elsewhere.jar.set('__Host-mt_challenge', b.jar.get('__Host-mt_challenge')); expect(await elsewhere.call('/api/account/contacts/verify', {kind: 'phone', value: '0412345678', code}), 401);
  assert.deepEqual(expect(await b.call('/api/account/contacts/verify', {kind: 'phone', value: '0412345678', code}), 200).json, {verified: true, signedOut: false});
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 2);
  assert.deepEqual((await b.call('/api/account/contacts')).json.contacts, [{kind: 'email', value: 'dana@example.com', verified: true}, {kind: 'phone', value: '61412345678', verified: true}]);
  expect(await b.call('/api/account/contacts', {kind: 'email', value: 'dana@example.com'}), 409, 'already_verified');
  for (const bad of [{kind: 'email', value: '0412345678'}, {kind: 'fax', value: '1'}, {}]) expect(await b.call('/api/account/contacts', bad), 400, 'invalid_contact');
  const old = new Browser(h); clock += MIN; await old.call('/api/auth/start', {contact: 'dana@example.com'}); const oldCode = mailed('dana@example.com');
  expect(await b.call('/api/account/contacts', {kind: 'email', value: 'dana2@example.com'}), 202);
  const r = expect(await b.call('/api/account/contacts/verify', {kind: 'email', value: 'dana2@example.com', code: mailed('dana2@example.com')}), 200);
  assert.deepEqual(r.json, {verified: true, signedOut: true}); assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 0);
  expect(await old.call('/api/auth/verify', {code: oldCode}), 401); expect(await b.call('/api/account/contacts'), 401);
  assert.equal(h.sql.prepare('SELECT email FROM account_members WHERE id=?').get(h.ids.dana).email, 'dana2@example.com');
  const s = new Browser(h); clock += MIN; await s.call('/api/auth/start', {contact: 'dana2@example.com'}); expect(await s.call('/api/auth/verify', {code: mailed('dana2@example.com')}), 200);
});
await t('own contact: one held by someone else gets the same reply and no code, also when taken meanwhile', async () => {
  const h = makeHost(); h.person('gone', 'driver', {email: 'gone@example.com'}, 'revoked'); const b = await h.as('dana'), replies = [];
  for (const value of ['admin@example.com', 'gone@example.com', 'free@example.com']) { const r = await b.call('/api/account/contacts', {kind: 'email', value}); replies.push(r.status + r.text + r.cookies.length); }
  assert.equal(new Set(replies).size, 1, replies.join()); assert.deepEqual(sent.map(x => x.to[0]), ['free@example.com']);
  h.beforeBatch = () => h.person('late', 'driver', {email: 'free@example.com'});
  expect(await b.call('/api/account/contacts/verify', {kind: 'email', value: 'free@example.com', code: mailed('free@example.com')}), 409, 'contact_unavailable');
  assert.equal(h.n('SELECT count(*) n FROM account_contacts WHERE member_id=? AND value=?', h.ids.dana, 'free@example.com'), 0);
  // even a right code for a held contact changes nothing
  const x = await h.as('dana'); clock += MIN; await x.call('/api/account/contacts', {kind: 'email', value: 'admin@example.com'}); const code = await x.setCode();
  assert.notEqual((await x.call('/api/account/contacts/verify', {kind: 'email', value: 'admin@example.com', code})).status, 200);
});
const replace = async (h, value = 'dana2@example.com', kind = 'email', key = 'dana') => (await h.as('admin')).call('/api/account/members/' + h.ids[key] + '/contact', {kind, value});
async function linkBrowser(h, token, contact) { const b = new Browser(h); expect(await b.call('/api/auth/contact-link/start', {token, contact}), 202); return b; }
await t('Admin replacement: ends sessions and codes; link and code together verify and sign in', async () => {
  const h = makeHost(), session = await h.as('dana'), old = new Browser(h); await old.call('/api/auth/start', {contact: 'dana@example.com'}); const oldCode = mailed('dana@example.com');
  const r = expect(await replace(h), 201);
  assert.deepEqual(Object.keys(r.json).sort(), ['contact', 'expiresAt', 'token']); assert.deepEqual(r.json.contact, {kind: 'email', value: 'dana2@example.com', verified: false});
  assert.match(r.json.token, /^[\w-]{43}$/); assert.equal(r.json.expiresAt, new Date(T0 + 7 * DAY).toISOString());
  const row = h.sql.prepare("SELECT * FROM account_contacts WHERE member_id=?").get(h.ids.dana); assert.equal(row.link_hash, sha(r.json.token)); assert.ok(!JSON.stringify(row).includes(r.json.token)); assert.equal(row.verified_at, null);
  expect(await session.call('/api/account/session'), 401); expect(await old.call('/api/auth/verify', {code: oldCode}), 401);
  // code alone
  sent.length = 0; const plain = new Browser(h); await plain.call('/api/auth/start', {contact: 'dana2@example.com'}); assert.equal(sent.length, 0); await plain.setCode(); expect(await plain.call('/api/auth/verify', {code: '135790'}), 401);
  clock += MIN; const token = r.json.token;
  // link alone, or with another contact
  expect(await new Browser(h).call('/api/auth/contact-link/redeem', {token, code: '123456'}), 401);
  await linkBrowser(h, token, 'dana@example.com'); await linkBrowser(h, 'A'.repeat(43), 'stranger@example.com'); assert.equal(sent.length, 0);
  const b = await linkBrowser(h, token, 'dana2@example.com'), code = mailed('dana2@example.com');
  expect(await b.call('/api/auth/contact-link/redeem', {token: 'A'.repeat(43), code}), 401); expect(await b.call('/api/auth/verify', {code}), 401); expect(await b.call('/api/auth/check/verify', {code}), 401);
  expect(await new Browser(h).call('/api/auth/contact-link/redeem', {token, code}), 401); expect(await b.call('/api/auth/contact-link/redeem', {token, code: wrong(code)}), 401);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 0);
  h.yield = true; const jar = new Map(b.jar), tabs = [0, 1, 2].map(() => { const x = new Browser(h); x.jar = new Map(jar); return x; });
  const rs = await Promise.all(tabs.map(x => x.call('/api/auth/contact-link/redeem', {token, code}))); assert.deepEqual(rs.map(x => x.status).sort(), [200, 401, 401]);
  assert.deepEqual(rs.find(x => x.status === 200).json, {signedIn: true}); assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 1);
  assert.deepEqual({...h.sql.prepare('SELECT signed_in_kind k,checked_at c FROM account_sessions WHERE member_id=?').get(h.ids.dana)}, {k: 'email', c: clock});
  assert.equal(h.n('SELECT count(*) n FROM account_contacts WHERE link_hash IS NOT NULL'), 0);
  clock += MIN; sent.length = 0; await linkBrowser(h, token, 'dana2@example.com'); assert.equal(sent.length, 0, 'the link is single use');
  expect(await replace(h), 409, 'already_verified');
});
await t('Admin replacement: a new one, a revocation, expiry or a changed contact kills the old link', async () => {
  for (const [name, change] of Object.entries({
    again: async h => { expect(await replace(h), 201); }, other: async h => { expect(await replace(h, 'dana3@example.com'), 201); },
    revoked: async h => { const v = h.sql.prepare('SELECT version FROM account_members WHERE id=?').get(h.ids.dana).version; expect(await (await h.as('admin')).call('/api/account/members/' + h.ids.dana, {version: v, status: 'revoked'}, 'PATCH'), 200);
      expect(await (await h.as('admin')).call('/api/account/members/' + h.ids.dana, {version: v + 1, status: 'active', role: 'driver'}, 'PATCH'), 200); },
    expired: async () => { clock = T0 + 7 * DAY; }
  })) {
    clock = T0; sent.length = 0; const h = makeHost(), first = expect(await replace(h), 201).json, b = await linkBrowser(h, first.token, 'dana2@example.com'), code = mailed('dana2@example.com');
    await change(h); expect(await b.call('/api/auth/contact-link/redeem', {token: first.token, code}), 401);
    clock += 2 * MIN; sent.length = 0; await linkBrowser(h, first.token, 'dana2@example.com'); assert.equal(sent.length, 0, name);
  }
  for (const change of [h => h.sql.prepare("UPDATE account_contacts SET value='x@example.com' WHERE member_id=?").run(h.ids.dana), h => h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL WHERE id=?").run(h.ids.dana)]) {
    clock = T0; sent.length = 0; const h = makeHost(), {token} = expect(await replace(h), 201).json, b = await linkBrowser(h, token, 'dana2@example.com');
    h.beforeBatch = () => change(h); expect(await b.call('/api/auth/contact-link/redeem', {token, code: mailed('dana2@example.com')}), 401); assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 0);
  }
});
await t('Admin replacement: not for oneself, not by others, not onto a held contact; another Admin is allowed', async () => {
  const h = makeHost(); h.person('admin2', 'admin', {email: 'admin2@example.com'}); h.person('gone', 'driver', {email: 'gone@example.com'}, 'revoked');
  expect(await replace(h, 'me@example.com', 'email', 'admin'), 403, 'own_contact'); assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE value='admin@example.com' AND verified_at IS NOT NULL"), 1);
  expect(await replace(h, 'admin@example.com'), 409, 'contact_unavailable'); expect(await replace(h, 'gone@example.com'), 409, 'contact_unavailable'); expect(await replace(h, 'x@example.com', 'email', 'gone'), 409, 'member_not_active');
  expect(await (await h.as('dana')).call('/api/account/members/' + h.ids.admin + '/contact', {kind: 'email', value: 'x@example.com'}), 403, 'forbidden');
  expect(await new Browser(h).call('/api/account/members/' + h.ids.dana + '/contact', {kind: 'email', value: 'x@example.com'}), 401);
  expect(await replace(h, 'new@example.com', 'email', 'admin2'), 201); expect(await replace(h, '0412345678', 'phone'), 201);
  assert.equal(h.n("SELECT count(*) n FROM account_contacts WHERE member_id=? AND verified_at IS NOT NULL", h.ids.dana), 1);
});
await t('every second step needs an unexpired challenge, in the write itself (cleanup deletes it at its expiry)', async () => {
  const flows = {
    invite: async h => { const a = await invite(h, {email: 'n@example.com'}), b = await proved(h, a.token, 'n@example.com'); return () => redeem(b, a.token); },
    link: async h => { const {token} = expect(await replace(h), 201).json, b = await linkBrowser(h, token, 'dana2@example.com'); return () => b.call('/api/auth/contact-link/redeem', {token, code: mailed('dana2@example.com')}); },
    contact: async h => { const b = await h.as('dana'); await b.call('/api/account/contacts', {kind: 'email', value: 'dana2@example.com'}); return () => b.call('/api/account/contacts/verify', {kind: 'email', value: 'dana2@example.com', code: mailed('dana2@example.com')}); },
    check: async h => { const b = await h.as('dana', {checkedAt: null, signedInKind: 'email'}); await b.call('/api/auth/check/start', {}); return () => b.call('/api/auth/check/verify', {code: mailed('dana@example.com')}); }
  };
  const state = h => JSON.stringify(['account_members', 'account_contacts', 'account_sessions', 'crew_invites'].map(x => h.sql.prepare('SELECT * FROM ' + x).all()));
  for (const [name, flow] of Object.entries(flows)) for (const [what, change, want] of [
    ['just inside', () => { clock = T0 + 10 * MIN - 1; }, 200], ['at expiry', () => { clock = T0 + 10 * MIN; }, 401],
    ['expired under the read', h => { h.beforeBatch = () => h.sql.prepare('UPDATE account_challenges SET expires_at=?').run(clock); }, 401],
    ['cleaned up under the read', h => { h.beforeBatch = () => h.sql.prepare('DELETE FROM account_challenges').run(); }, 401]
  ]) {
    clock = T0; sent.length = 0; const h = makeHost(), go = await flow(h); change(h); const before = state(h), r = await go();
    assert.equal(r.status, want, name + ' ' + what + ' ' + r.text); if (want === 401) assert.equal(state(h), before, name + ' ' + what);
  }
  // a link that expires while its code is still live
  clock = T0; const h = makeHost(), {token} = expect(await replace(h), 201).json; clock = T0 + 7 * DAY - MIN; sent.length = 0;
  const b = await linkBrowser(h, token, 'dana2@example.com'), code = mailed('dana2@example.com'); clock = T0 + 7 * DAY;
  expect(await b.call('/api/auth/contact-link/redeem', {token, code}), 401);
});
await t('revoking deletes the member\'s sessions, so restoring access does not revive an old cookie', async () => {
  const h = makeHost(), d = await h.as('dana'), admin = await h.as('admin'), p = '/api/account/members/' + h.ids.dana;
  expect(await admin.call(p, {version: 9, status: 'revoked'}, 'PATCH'), 409, 'stale_version'); expect(await d.call('/api/account/session'), 200);
  expect(await admin.call(p, {version: 1, status: 'revoked'}, 'PATCH'), 200); expect(await admin.call(p, {version: 2, status: 'active', role: 'driver'}, 'PATCH'), 200);
  expect(await d.call('/api/account/session'), 401); expect(await admin.call('/api/account/session'), 200);
  expect(await admin.call('/api/account/members/' + h.ids.admin, {version: 1, status: 'active', role: 'driver'}, 'PATCH'), 409, 'last_admin');
});
await t('with WhatsApp on, an Admin lacking a verified contact reaches only My account', async () => {
  for (const missing of ['email', 'phone']) {
    const h = makeHost({FIELD_AUTH_ENABLE_WHATSAPP: 'true'}); h.sql.prepare('UPDATE account_contacts SET verified_at=NULL WHERE member_id=? AND kind=?').run(h.ids.admin, missing);
    const b = await h.as('admin');
    for (const p of ['/api/account/members', '/api/account/positions', '/api/invites', '/api/field/media', '/api/field/roster', '/api/reimbursement-profile?person=x', '/api/account/members/', '/api/state']) expect(await b.call(p), 403, 'contacts_required');
    expect(await b.call('/api/account/members/' + h.ids.dana + '/contact', {kind: 'email', value: 'z@example.com'}), 403, 'contacts_required');
    expect(await b.call('/practice'), 303);
    expect(await b.call('/api/account/session'), 200); expect(await b.call('/api/account/contacts'), 200); expect(await b.call('/home/admin'), 200);
    expect(await (await h.as('dana')).call('/api/field/media'), 200);
    h.sql.prepare('UPDATE account_contacts SET verified_at=1 WHERE member_id=?').run(h.ids.admin); expect(await b.call('/api/account/members'), 200);
    h.env.FIELD_AUTH_ENABLE_WHATSAPP = undefined; h.sql.prepare('UPDATE account_contacts SET verified_at=NULL WHERE member_id=?').run(h.ids.admin); expect(await b.call('/api/account/members'), 200);
    h.env.FIELD_AUTH_ENABLE_WHATSAPP = 'true'; expect(await b.call('/api/auth/sign-out', {}), 200);
  }
});
console.log('Passed', passed, 'invite, contact and extra-check groups.');
