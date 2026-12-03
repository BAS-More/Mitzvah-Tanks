// Invites, contacts and the extra check, through the built Worker (run `npm run build` first).
import {openChallenge} from '../challenge-cookie.mjs';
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
  const h = {sql, log: [], yield: false, n: (q, ...a) => sql.prepare(q).get(...a)?.n};
  const tick = () => h.yield ? new Promise(r => setImmediate(r)) : undefined;
  const stmt = (q, v = []) => {
    const run = () => (h.log.push(q), {results: sql.prepare(q).all(...v), success: true, meta: {}});
    return {bind: (...a) => stmt(q, a), execute: run, all: async () => { await tick(); return run(); }, run: async () => { await tick(); return run(); },
      first: async () => { await tick(); h.log.push(q); return sql.prepare(q).get(...v) ?? null; }};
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
  get challenge() { return openChallenge(this.jar.get('__Host-mt_challenge'), this.h.env.FIELD_AUTH_SECRET).split('.')[0] || undefined; }
  // For a code nobody reads here (a queued phone code, or one never sent): give the stored challenge a known code instead.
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
// The proof is recorded only while the invitation is still open, so a recipient who types a delivered code after the invitation
// ended is refused there, not sent on to a redemption that cannot succeed. The reply is the one any wrong code gets.
await t('an invite code entered after the invitation ended is refused, with nothing recorded; a race with the end is refused too', async () => {
  const proof = h => JSON.stringify(h.sql.prepare('SELECT used_at,verified_at,attempts FROM account_challenges').all());
  const begin = async () => {
    clock = T0; const h = makeHost(), a = await invite(h, {email: 'n@example.com'}), b = new Browser(h);
    expect(await b.call('/api/auth/start', {contact: 'n@example.com', inviteToken: a.token}), 202);
    return {h, a, b, code: mailed('n@example.com')};
  };
  const set = (h, id, sql, ...v) => h.sql.prepare('UPDATE crew_invites SET ' + sql + ' WHERE id=?').run(...v, id);
  // expires between the code being sent and being entered, inside the code's own ten minutes
  let {h, a, b, code} = await begin();
  set(h, a.invite.id, 'expires_at=?', new Date(T0 + 2 * MIN).toISOString()); clock = T0 + 3 * MIN;
  expect(await b.call('/api/auth/verify', {code}), 401, 'wrong_or_expired_code');
  assert.equal(h.sql.prepare('SELECT verified_at FROM account_challenges').get().verified_at, null, 'no proof recorded');
  expect(await redeem(b, a.token), 401, 'unauthenticated');
  // control: the same timing, the invitation still open
  ({h, a, b, code} = await begin()); set(h, a.invite.id, 'expires_at=?', new Date(T0 + 4 * MIN).toISOString()); clock = T0 + 3 * MIN;
  assert.deepEqual(expect(await b.call('/api/auth/verify', {code}), 200).json, {verified: true});
  // revoked or marked expired before it is entered
  for (const status of ['revoked', 'expired']) {
    ({h, a, b, code} = await begin()); set(h, a.invite.id, 'status=?', status);
    expect(await b.call('/api/auth/verify', {code}), 401, 'wrong_or_expired_code'); assert.equal(h.sql.prepare('SELECT verified_at FROM account_challenges').get().verified_at, null, status);
  }
  // ends after the read and before the write
  for (const [name, change] of [['expires', (h, a) => set(h, a.invite.id, 'expires_at=?', '2000-01-01T00:00:00.000Z')], ['revoked', (h, a) => set(h, a.invite.id, "status='revoked'")]]) {
    ({h, a, b, code} = await begin()); h.yield = true; h.beforeBatch = () => change(h, a);
    const before = proof(h); expect(await b.call('/api/auth/verify', {code}), 401, 'wrong_or_expired_code');
    assert.equal(h.sql.prepare('SELECT verified_at FROM account_challenges').get().verified_at, null, name);
    assert.equal(JSON.parse(proof(h))[0].attempts, JSON.parse(before)[0].attempts + 1, name + ': counted as a wrong code, like any other');
  }
  // the refusal is the same for an invite that never existed (nothing about the invitation shows)
  const ghost = new Browser(makeHost()); expect(await ghost.call('/api/auth/start', {contact: 'ghost@example.com', inviteToken: 'G'.repeat(43)}), 202);
  const shape = r => JSON.stringify([r.status, r.json, r.cookies.length]);
  ({h, a, b, code} = await begin()); set(h, a.invite.id, 'status=?', 'revoked');
  assert.equal(shape(await b.call('/api/auth/verify', {code})), shape(await ghost.call('/api/auth/verify', {code: '000000'})));
});
// The redeem write refuses an invitation that ended after the request began; the diagnosis that follows must read the clock again.
await t('redeem: an invitation that ends after the request began is answered invite_expired, not invalid_position', async () => {
  clock = T0; const h = makeHost(), a = await invite(h, {email: 'n@example.com'}), b = await proved(h, a.token, 'n@example.com');
  h.sql.prepare('UPDATE crew_invites SET expires_at=?').run(new Date(T0 + 2 * MIN).toISOString()); clock = T0 + MIN;
  // the clock passes the end of the invitation after the first checks, before the write samples the time
  const prepare = h.DB.prepare; let moved = false;
  h.DB.prepare = q => { const s = prepare(q); if (!moved && q.includes('FROM account_members') && q.includes('LIMIT 1')) { moved = true; s.bind = (...v) => { const x = prepare(q).bind(...v), run = x.first; x.first = async () => { const r = await run(); clock = T0 + 3 * MIN; return r; }; return x; }; } return s; };
  expect(await redeem(b, a.token), 410, 'invite_expired');
  assert.ok(moved); assert.equal(h.n("SELECT count(*) n FROM account_members WHERE email='n@example.com'"), 0);
  // an unexpired invitation whose position went away keeps the position error
  clock = T0; const g = makeHost(), c = await invite(g, {email: 'n@example.com'}), d = await proved(g, c.token, 'n@example.com');
  g.sql.exec('PRAGMA foreign_keys=OFF'); g.sql.prepare("UPDATE account_positions SET base_role='driver' WHERE id='driver'").run(); g.sql.prepare("UPDATE crew_invites SET position_id='gone'").run();
  expect(await redeem(d, c.token), 409, 'invalid_position');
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
  h.sql.prepare('UPDATE account_sessions SET checked_at=? WHERE member_id=?').run(clock, h.ids.dana); // a new check, now that there are two contacts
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
await t('own contact: adding a second contact ends the checks made under the one-contact rule, on every session', async () => {
  const h = makeHost(), b = await h.as('dana'); await h.as('dana');
  expect(await b.call('/api/account/contacts', {kind: 'phone', value: '0412 345 678'}), 202);
  assert.deepEqual(expect(await b.call('/api/account/contacts/verify', {kind: 'phone', value: '0412345678', code: await b.setCode()}), 200).json, {verified: true, signedOut: false});
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 2);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=? AND checked_at IS NOT NULL', h.ids.dana), 0);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=? AND checked_at IS NOT NULL', h.ids.admin), 0);
  expect(await b.call('/api/account/contacts', {kind: 'email', value: 'dana2@example.com'}), 403, 'check_required');
});
await t('redeem: a failed account read after the claim still delivers the session', async () => {
  const h = makeHost(), a = await invite(h, {email: 'n@example.com'}), b = await proved(h, a.token, 'n@example.com');
  const batch = h.DB.batch, prepare = h.DB.prepare; let broken = false;
  h.DB.batch = async items => { const r = await batch(items); broken = true; return r; };
  h.DB.prepare = q => { if (broken) throw new Error('read failed'); return prepare(q); };
  const r = await redeem(b, a.token);
  h.DB.batch = batch; h.DB.prepare = prepare;
  assert.equal(h.n("SELECT count(*) n FROM account_members WHERE email='n@example.com'"), 1);
  expect(r, 200); assert.equal(r.json.account, null);
  assert.ok(b.jar.get('__Host-mt_session')); expect(await b.call('/api/account/session'), 200);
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
await t('contact link: redeeming it as the second contact ends the checks of the other sessions', async () => {
  const h = makeHost(); const {token} = expect(await replace(h, '0412345678', 'phone'), 201).json, other = await h.as('dana');
  const b = await linkBrowser(h, token, '0412345678');
  expect(await b.call('/api/auth/contact-link/redeem', {token, code: await b.setCode()}), 200);
  expect(await other.call('/api/account/contacts', {kind: 'email', value: 'dana2@example.com'}), 403, 'check_required');
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=? AND checked_at IS NOT NULL', h.ids.dana), 0);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', h.ids.dana), 2);
});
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
// ---- one send path: phone delivery through claim-code, caps and counters ----
const relayClaim = async h => {
  const res = await W.default.fetch(new Request(origin + '/api/linked-device/relay', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + h.env.FIELD_AUTH_RELAY_TOKEN}, body: '{"action":"claim-code"}'}), h.env, {waitUntil() {}});
  assert.equal(res.status, 200); return (await res.json()).job;
};
// Each flow: {kind, value, start(headers) -> reply, finish(code) -> reply, b}. `second` is another Admin, for replacing an Admin's contact.
const sends = {
  check: async (h, kind) => {
    const b = await h.as('admin', {checkedAt: null, signedInKind: kind === 'phone' ? 'email' : 'phone'});
    return {b, kind, member: h.ids.admin, value: kind === 'phone' ? '61400000001' : 'admin@example.com', start: x => b.call('/api/auth/check/start', {}, 'POST', x), finish: code => b.call('/api/auth/check/verify', {code})};
  },
  contact: async (h, kind) => {
    const b = await h.as('dana'), value = kind === 'phone' ? '61412345678' : 'dana2@example.com', body = {kind, value: kind === 'phone' ? '+' + value : value};
    return {b, kind, member: h.ids.dana, value, start: x => b.call('/api/account/contacts', body, 'POST', x), finish: code => b.call('/api/account/contacts/verify', {...body, code})};
  },
  link: async (h, kind) => {
    const value = kind === 'phone' ? '61412345678' : 'dana2@example.com', {token} = expect(await replace(h, kind === 'phone' ? '+' + value : value, kind), 201).json, b = new Browser(h);
    return {b, kind, member: h.ids.dana, value, token, start: x => b.call('/api/auth/contact-link/start', {token, contact: kind === 'phone' ? '+' + value : value}, 'POST', x), finish: code => b.call('/api/auth/contact-link/redeem', {token, code})};
  }
};
const jobRows = h => h.sql.prepare('SELECT * FROM account_code_jobs').all();
await t('a phone check, own-contact and link code is queued, delivered once through claim-code, and works', async () => {
  for (const [name, make] of Object.entries(sends)) {
    sent.length = 0; const h = makeHost(), f = await make(h, 'phone');
    expect(await f.start(), 202); assert.equal(jobRows(h).length, 1, name); assert.equal(jobRows(h)[0].status, 'queued');
    const job = await relayClaim(h); assert.deepEqual(Object.keys(job).sort(), ['code', 'id', 'phone'], name); assert.equal(job.phone, f.value, name);
    assert.equal(await relayClaim(h), null, name); assert.equal(jobRows(h)[0].sealed_code, null); assert.equal(jobRows(h)[0].sealed_phone, null);
    expect(await f.finish(job.code), 200); assert.equal(sent.length, 0, name);
  }
});
await t('a queued phone code is refused, and erased, after sign-out, replacement, revocation and expiry', async () => {
  const sql = (q, ...a) => h => h.sql.prepare(q).run(...a);
  const patch = async (h, id, body) => expect(await (await h.as('second')).call('/api/account/members/' + id, {version: h.sql.prepare('SELECT version v FROM account_members WHERE id=?').get(id).v, ...body}, 'PATCH'), 200);
  const changeBy = (h, kind, value, key) => h.as('second').then(x => x.call('/api/account/members/' + h.ids[key] + '/contact', {kind, value})).then(r => expect(r, 201));
  const session = {
    'sign-out': async (h, f) => { expect(await f.b.call('/api/auth/sign-out', {}), 200); },
    'sign-out everywhere': async (h, f, key) => { expect(await (await h.as(key)).call('/api/auth/sign-out-everywhere', {}), 200); },
    'session past its end': h => sql('UPDATE account_sessions SET expires_at=?', clock)(h),
    'session idle': h => sql('UPDATE account_sessions SET last_used_at=?', clock - 30 * DAY)(h),
    'session of another member': h => sql('UPDATE account_sessions SET member_id=?', h.ids.second)(h)
  };
  const all = {
    'challenge expired': () => { clock += 10 * MIN; },
    'revoked by an Admin': (h, f) => patch(h, f.member, {status: 'revoked'}),
    'revoked under the claim': (h, f) => sql("UPDATE account_members SET status='revoked',role=NULL WHERE id=?", f.member)(h),
    'used': h => sql('UPDATE account_challenges SET used_at=1')(h), 'exhausted': h => sql('UPDATE account_challenges SET attempts=5')(h)
  };
  const cases = {
    check: {...session, ...all, 'phone replaced by an Admin': h => changeBy(h, 'phone', '0499000000', 'admin'), 'email replaced by an Admin': h => changeBy(h, 'email', 'moved@example.com', 'admin'),
      'phone changed': h => sql("UPDATE account_contacts SET value='61499000000' WHERE value='61400000001'")(h), 'phone unverified': h => sql("UPDATE account_contacts SET verified_at=NULL WHERE value='61400000001'")(h),
      're-verified': h => sql("UPDATE account_contacts SET verified_at=? WHERE value='61400000001'", clock + 1)(h), 'phone removed': h => sql("DELETE FROM account_contacts WHERE value='61400000001'")(h)},
    contact: {...session, ...all, 'contact replaced by an Admin': h => changeBy(h, 'email', 'moved@example.com', 'dana'), 'taken by another member': h => { h.person('late', 'driver', {phone: '61412345678'}); }},
    link: {...all, 'replaced again': h => changeBy(h, 'phone', '0499000000', 'dana'), 'replaced again, same phone': async h => { clock += 1; await changeBy(h, 'phone', '0412345678', 'dana'); },
      'link cleared': h => sql('UPDATE account_contacts SET link_hash=NULL,link_expires_at=NULL')(h), 'link expired': h => sql('UPDATE account_contacts SET link_expires_at=? WHERE link_hash IS NOT NULL', clock)(h),
      'already verified': h => sql("UPDATE account_contacts SET verified_at=? WHERE value='61412345678'", clock)(h), 'phone changed': h => sql("UPDATE account_contacts SET value='61499000000' WHERE value='61412345678'")(h),
      'same phone, newer row': h => sql("UPDATE account_contacts SET created_at=? WHERE value='61412345678'", clock + 1)(h),
      'phone of another member': h => sql("UPDATE account_contacts SET member_id=? WHERE value='61412345678'", h.person('late', 'driver', {}))(h)}
  };
  for (const [name, set] of Object.entries(cases)) for (const [what, change] of Object.entries(set)) {
    clock = T0; const h = makeHost(); h.person('second', 'admin', {email: 'second@example.com', phone: '61400000002'});
    const f = await sends[name](h, 'phone'); expect(await f.start(), 202); assert.equal(jobRows(h).length, 1);
    await change(h, f, name === 'check' ? 'admin' : 'dana');
    assert.equal(await relayClaim(h), null, name + ': ' + what);
    const row = jobRows(h)[0]; assert.deepEqual([row.status, row.sealed_phone, row.sealed_code], ['expired', null, null], name + ': ' + what);
  }
  // an unlisted combination is never delivered: a sign-in challenge without a member, a contact challenge without one
  for (const set of ["purpose='signin',member_id=NULL", "purpose='contact',member_id=NULL", 'member_id=NULL']) {
    clock = T0; const h = makeHost(), f = await sends.check(h, 'phone'); await f.start(); h.sql.prepare('UPDATE account_challenges SET ' + set).run(); assert.equal(await relayClaim(h), null, set);
  }
});
await t('check, own-contact and link sends move every counter and stop at every cap; the link keeps the same reply, a signed-in send answers 429 only for its own limits', async () => {
  const ip = {'cf-connecting-ip': '203.0.113.9'}, HOUR = 36e5;
  // A fixed start, 12:30 UTC: the requests (a few minutes apart) and the counts they fill stay in one hour and one day, whenever the suite runs.
  const MID = Math.floor(T0 / DAY) * DAY + 12.5 * HOUR;
  for (const [name, make] of Object.entries(sends)) for (const kind of ['email', 'phone']) {
    const label = name + ' ' + kind;
    const fresh = async () => { clock = MID; sent.length = 0; const h = makeHost(), f = await make(h, kind);
      f.scope = 'contact:' + await W.authMac(h.env, 'contact', kind + ':' + f.value); f.addr = 'addr:' + await W.authMac(h.env, 'address', '4:203.0.113.9');
      f.counts = () => Object.fromEntries(h.sql.prepare('SELECT scope,window,count FROM account_send_counts').all().map(r => [(r.scope === f.scope ? 'contact' : r.scope === f.addr ? 'addr' : r.scope.startsWith('member:') ? 'member' : r.scope) + ' ' + r.window, r.count]));
      f.fill = (scope, window, n) => { const w = window === 'hour' ? HOUR : DAY, bucket = Math.floor(clock / w) * w; h.sql.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,?,?,?,?,?)').run(scope, window, bucket, n, clock, bucket + 2 * w); };
      f.out = () => kind === 'email' ? sent.length : jobRows(h).length; f.h = h; return f; };
    // Signed in (check, own contact): refused with the time. The link is anonymous: the same reply as ever.
    const capped = (r, at) => { if (name === 'link') { expect(r, 202); assert.equal(r.text, ok.text, label); return; } expect(r, 429, 'too_many_requests'); assert.deepEqual(r.json, {error: 'too_many_requests', retryAt: new Date(at).toISOString()}, label); assert.equal(r.cookies.length, 0, label); };
    const end = window => { const w = window === 'hour' ? HOUR : DAY; return Math.floor(clock / w) * w + w; };
    let f = await fresh(); const ok = expect(await f.start(ip), 202); assert.equal(f.out(), 1, label);
    const want = {'contact hour': 1, 'contact day': 1, 'addr hour': 1, 'site:all hour': 1, 'site:all day': 1, ...(kind === 'email' ? {'site:email day': 1} : {}), ...(name === 'contact' ? {'member minute': 1, 'member hour': 1, 'member day': 1} : {})};
    assert.deepEqual(f.counts(), want, label);
    const first = f.b.challenge; capped(await f.start(ip), MID + 60_000); assert.equal(f.out(), 1, label + ' 60 s'); assert.deepEqual(f.counts(), want, label + ' 60 s'); assert.equal(f.b.challenge, first, 'the live challenge is kept');
    clock += 60_000; expect(await f.start(ip), 202); clock += 60_000; expect(await f.start(ip), 202); assert.equal(f.out(), 3, label);
    clock += 60_000; capped(await f.start(ip), MID + 10 * MIN); assert.equal(f.out(), 3, label + ' three live'); assert.equal(f.counts()['contact day'], 3, label);
    // per-contact and address caps: no challenge, no counter, no code
    for (const [which, window, cap] of [['scope', 'hour', 5], ['scope', 'day', 10], ['addr', 'hour', 30]]) for (const [n, through] of [[cap - 1, 1], [cap, 0]]) {
      f = await fresh(); f.fill(f[which], window, n); const before = f.counts(), r = await f.start(ip);
      // A new contact's own counts may be another person's doing: only this member's own codes can be told (tested below).
      if (!through && which === 'scope' && name !== 'contact') capped(r, end(window)); else { expect(r, 202); assert.equal(r.text, ok.text, label); assert.equal(r.cookies.length, ok.cookies.length); }
      assert.equal(f.out(), through, label + ' ' + which + ' ' + window + ' ' + n); if (through && name === 'contact') assert.deepEqual(Object.keys(f.counts()).filter(k => k.startsWith('member ')).sort(), ['member day', 'member hour', 'member minute'], label + ' ' + which + ': the request that fills a limit is recorded as the member own'); assert.equal(f.h.n('SELECT count(*) n FROM account_challenges'), through); if (!through) {
        // The shared counters do not move. A signed-in own-contact request is still recorded as the member's own (their answers depend on their own requests alone).
        const shared = c => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('member ')));
        assert.deepEqual(shared(f.counts()), shared(before), label); assert.equal(Object.keys(f.counts()).some(k => k.startsWith('member ')), name === 'contact', label + ': a send the address limit stopped counts as the member own, so the limit never shows');
      }
    }
    // site caps: the challenge and its per-contact counters exist, but nothing is delivered or counted site-wide
    for (const [scope, window, cap] of [['site:all', 'hour', 60], ['site:all', 'day', 300], ...(kind === 'email' ? [['site:email', 'day', 90]] : [])]) for (const [n, through] of [[cap - 1, 1], [cap, 0]]) {
      f = await fresh(); f.fill(scope, window, n); const r = expect(await f.start(ip), 202); assert.equal(r.text, ok.text, label); assert.equal(r.cookies.length, ok.cookies.length, label); // a full site is never told
      assert.equal(f.out(), through, label + ' ' + scope + ' ' + window + ' ' + n); assert.equal(f.counts()[scope + ' ' + window], cap - 1 + (n === cap ? 1 : through)); assert.equal(f.counts()['contact hour'], 1, label);
      assert.equal(Object.keys(f.counts()).filter(k => k.startsWith('site')).length, through ? (kind === 'email' ? 3 : 2) : 1, label);
    }
  }
});
await t('a refused own-contact send says the same for a value someone else holds as for a free one, whatever its holder does', async () => {
  // A fixed start, 12:30 UTC, so the minutes these scripts run for never cross an hour or a day bucket (rollover has its own test).
  const HOUR = 36e5, MID = Math.floor(T0 / DAY) * DAY + 12.5 * HOUR, fill = (h, scope, window, n) => { const w = window === 'hour' ? HOUR : DAY, bucket = Math.floor(clock / w) * w; h.sql.prepare('INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET count=excluded.count').run(scope, window, bucket, n, clock, bucket + 2 * w); };
  const run = async (value, script) => {
    clock = MID; sent.length = 0; const h = makeHost(), b = await h.as('dana'); h.person('holder', 'driver', {email: 'held@example.com'}); const out = [];
    const ask = async (wait = 0) => { clock += wait; h.sql.exec('UPDATE account_sessions SET checked_at=' + clock); const r = await b.call('/api/account/contacts', {kind: 'email', value}); out.push([r.status, r.text, r.cookies.length]); };
    await script({h, ask, value}); return JSON.stringify(out);
  };
  const same = async (label, script, statuses) => { const held = await run('held@example.com', script), free = await run('free@example.com', script); assert.equal(held, free, label); assert.deepEqual(JSON.parse(held).map(x => x[0]), statuses, label + held); };
  await same('60 s', async ({ask}) => { await ask(); await ask(); await ask(30_000); await ask(30_000); }, [202, 429, 429, 202]);
  await same('three live', async ({ask}) => { for (let i = 0; i < 5; i++) await ask(i && 61_000); }, [202, 202, 202, 429, 429]);
  await same('five an hour', async ({h, ask}) => { for (let i = 0; i < 6; i++) { await ask(i && 210_000); // 3.5 minutes apart: never three inside one code lifetime
     h.sql.exec('UPDATE account_challenges SET used_at=1'); } }, [202, 202, 202, 202, 202, 429]);
  for (const [scope, window, n] of [['site:all', 'hour', 60], ['site:all', 'day', 300], ['site:email', 'day', 90]]) await same(scope + window, async ({h, ask}) => { fill(h, scope, window, n); await ask(); await ask(61_000); }, [202, 202]);
  // The holder signs in with it: a free value, which nobody can sign in with, has no such history. The answers must still agree.
  const active = async ({h, value, ask}) => { if (value === 'held@example.com') await new Browser(h).call('/api/auth/start', {contact: value}); await ask(); };
  await same('the holder just asked for a code', active, [202]);
  const busy = async ({h, value, ask}) => { if (value === 'held@example.com') fill(h, 'contact:' + await W.authMac(h.env, 'contact', 'email:' + value), 'day', 10); await ask(); };
  await same('the holder used the day up', busy, [202]);
  const full = async ({h, value, ask}) => { if (value === 'held@example.com') await new Browser(h).call('/api/auth/start', {contact: value}); fill(h, 'site:all', 'day', 300); await ask(); };
  await same('the holder is active and the site is full', full, [202]);
});
// A full bucket belongs to its own day: the next day's bucket is empty, so the same send is accepted.
await t('a full daily site bucket gives way to the next day: nothing sent in the bucket it filled, sent in the new one', async () => {
  const MID = Math.floor(T0 / DAY) * DAY + 12.5 * 36e5; clock = MID; sent.length = 0;
  const h = makeHost(), b = await h.as('dana'), ask = () => { h.sql.exec('UPDATE account_sessions SET checked_at=' + clock); return b.call('/api/account/contacts', {kind: 'email', value: 'free@example.com'}); };
  const bucket = Math.floor(clock / DAY) * DAY; h.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES('site:email','day',?,90,?,?)").run(bucket, clock, bucket + 2 * DAY);
  expect(await ask(), 202); assert.equal(sent.length, 0);
  clock = bucket + DAY + MIN; expect(await ask(), 202); assert.equal(sent.length, 1, 'the new day sends');
});
// The member's own count must outlive the challenge rows: housekeeping deletes a challenge ten minutes after it expired, but the
// hour and the day it was counted in go on. Only this member's own requests are counted, so it is kept per member and contact.
await t('a signed-in member who spaced own-contact requests past the code lifetime is still refused, with the time, at the hour and day caps', async () => {
  const HOUR = 36e5;
  for (const [window, size, cap, spacing] of [['hour', HOUR, 5, 11 * MIN], ['day', DAY, 10, 16 * MIN]]) {
    for (const holder of [false, true]) {
      const start = Math.floor(T0 / size) * size + MIN; clock = start; sent.length = 0;
      const h = makeHost(), b = await h.as('dana'); if (holder) h.person('holder', 'driver', {email: 'free@example.com'});
      const ask = () => { h.sql.exec('UPDATE account_sessions SET checked_at=' + clock); return b.call('/api/account/contacts', {kind: 'email', value: 'free@example.com'}); }; // the extra check stays fresh
      for (let i = 0; i < cap; i++) { if (i) clock += spacing; expect(await ask(), 202); }
      clock += spacing; await W.authCleanup(h.env); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 0, 'every challenge was cleaned up');
      const r = expect(await ask(), 429, 'too_many_requests'); assert.deepEqual(r.json, {error: 'too_many_requests', retryAt: new Date(start - MIN + size).toISOString()}, window + (holder ? ' held' : ' free'));
      assert.equal(sent.length, holder ? 0 : cap, 'nothing more was sent (a held value is never mailed)'); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 0);
    }
  }
  // another member's requests for the same value never count against this one
  clock = Math.floor(T0 / HOUR) * HOUR + MIN; sent.length = 0; const h = makeHost(), b = await h.as('dana'), other = await h.as('admin');
  for (let i = 0; i < 5; i++) { clock += 11 * MIN; if (clock >= Math.floor(T0 / HOUR) * HOUR + HOUR) break; h.sql.exec('UPDATE account_sessions SET checked_at=' + clock); expect(await other.call('/api/account/contacts', {kind: 'email', value: 'free@example.com'}), 202); }
  await W.authCleanup(h.env); h.sql.exec('UPDATE account_sessions SET checked_at=' + clock); expect(await b.call('/api/account/contacts', {kind: 'email', value: 'free@example.com'}), 202);
});
// What a signed-in member is told about their own contact request depends only on their own earlier requests for it: not on whether
// someone holds the value, nor on anyone else having asked (anonymously, as the holder, or as a stranger), nor on housekeeping.
await t('own-contact answers (status, body, retry time) are the same whoever else asked for the value, at 2, 6 and 12 asks', async () => {
  const HOUR = 36e5, MID = Math.floor(T0 / DAY) * DAY + 12.5 * HOUR;
  const run = async (n, spacing, value, others, start = MID) => {
    clock = start; sent.length = 0; const h = makeHost(), b = await h.as('dana'); h.person('holder', 'driver', {email: 'held@example.com'}); const out = [];
    for (let i = 0; i < n; i++) {
      if (i) clock += spacing;
      if (others) await new Browser(h).call('/api/auth/start', {contact: value}); // the holder, or a stranger, asks just before
      await W.authCleanup(h.env); h.sql.exec('UPDATE account_sessions SET checked_at=' + clock);
      const r = await b.call('/api/account/contacts', {kind: 'email', value}); out.push([r.status, r.text, r.cookies.map(c => c.replace(/=[^;]*/, '=*'))]); // status, body (with the retry time) and the shape of Set-Cookie
    }
    return out;
  };
  for (const [n, spacing, start] of [[2, 1000, MID], [6, 10.5 * MIN, MID - 30 * MIN + MIN], [12, 16 * MIN, MID]]) { // six asks start at the top of an hour, so they share its bucket
    const base = await run(n, spacing, 'free@example.com', false, start);
    assert.ok(base.some(x => x[0] === 429) && base[0][0] === 202, n + ' asks: the baseline is accepted, then refused: ' + JSON.stringify(base.map(x => x[0])));
    if (n === 2) assert.deepEqual(base.map(x => x[0]), [202, 429], 'the 60 s rule');
    for (const [label, value, others] of [['held', 'held@example.com', false], ['holder asked just before', 'held@example.com', true], ['stranger asked just before', 'free@example.com', true]])
      assert.deepEqual(await run(n, spacing, value, others, start), base, n + ' asks, ' + label);
  }
  // simultaneous asks by one member: one is accepted, the rest are told the time, and one request is recorded
  for (const value of ['free@example.com', 'held@example.com']) {
    clock = MID; sent.length = 0; const h = makeHost(), b = await h.as('dana'); h.person('holder', 'driver', {email: 'held@example.com'}); h.yield = true;
    const rs = await Promise.all([0, 1, 2, 3].map(() => b.call('/api/account/contacts', {kind: 'email', value})));
    assert.deepEqual(rs.map(r => r.status).sort(), [202, 429, 429, 429], value + ' ' + rs.map(r => r.text).join(' '));
    assert.equal(h.n("SELECT sum(count) n FROM account_send_counts WHERE scope LIKE 'member:%' AND window='minute'"), 1, 'one attempt recorded');
  }
});
await t('anonymous starts keep one identical reply at every cap', async () => {
  const h = makeHost(), texts = [];
  for (const contact of ['dana@example.com', 'nobody@example.com']) for (let i = 0; i < 3; i++) { const r = await new Browser(h).call('/api/auth/start', {contact}); texts.push(r.status + r.text + r.cookies.length); }
  assert.deepEqual([...new Set(texts)], ['202{"sent":true}1']);
});
await t('a phone-only invite: refused while WhatsApp is off or badly set up, warned about while the relay is out of touch', async () => {
  for (const [label, off] of [['off', h => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = undefined; }], ['not exactly true', h => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = 'TRUE'; }], ['no token', h => { delete h.env.FIELD_AUTH_RELAY_TOKEN; }], ['short token', h => { h.env.FIELD_AUTH_RELAY_TOKEN = 'short'; }], ['shared token', h => { h.env.FIELD_JOBS_TOKEN = h.env.FIELD_AUTH_RELAY_TOKEN; }]]) {
    const h = makeHost(), admin = await h.as('admin'); off(h);
    const r = expect(await admin.call('/api/invites', {role: 'driver', phone: '0412345678'}), 503, 'whatsapp_unavailable'); assert.deepEqual(Object.keys(r.json), ['error'], label);
    assert.equal(h.n('SELECT count(*) n FROM crew_invites'), 0, label);
    for (const body of [{email: 'a@example.com'}, {email: 'b@example.com', phone: '0412345678'}]) assert.equal('warning' in expect(await admin.call('/api/invites', {role: 'driver', ...body}), 201).json, false, label);
  }
  for (const [label, sql] of [['stale', 'UPDATE field_wa_heartbeat SET seen_at=1'], ['unpaired', "UPDATE field_wa_heartbeat SET state='unpaired'"], ['no codes', 'UPDATE field_wa_heartbeat SET codes=0'], ['never seen', 'DELETE FROM field_wa_heartbeat']]) {
    const h = makeHost(), admin = await h.as('admin'); h.sql.exec(sql);
    const r = expect(await admin.call('/api/invites', {role: 'driver', phone: '0412345678'}), 201); assert.equal(r.json.warning, 'whatsapp_unreachable', label); assert.match(r.json.token, /^.{43}$/);
    for (const body of [{email: 'a@example.com'}, {email: 'b@example.com', phone: '0412345679'}]) assert.equal('warning' in expect(await admin.call('/api/invites', {role: 'driver', ...body}), 201).json, false, label);
  }
  const h = makeHost(); assert.equal('warning' in await invite(h, {phone: '0412345678'}), false);
});
await t('a channel that is off refuses check, own-contact and link sends before any write, and tells nothing more', async () => {
  const state = h => JSON.stringify(['account_challenges', 'account_send_counts', 'account_code_jobs', 'account_contacts'].map(x => h.sql.prepare('SELECT * FROM ' + x).all()));
  for (const [kind, off, error] of [['phone', h => h.sql.prepare('UPDATE field_wa_heartbeat SET seen_at=?').run(Math.floor(clock / 1000) - 60), 'whatsapp_unavailable'], ['phone', h => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = undefined; }, 'whatsapp_unavailable'], ['email', h => { h.env.FIELD_EMAIL_API_KEY = undefined; }, 'email_unavailable']])
    for (const [name, make] of Object.entries(sends)) {
      sent.length = 0; const h = makeHost(), f = await make(h, kind); off(h); if (name === 'check' && h.env.FIELD_AUTH_ENABLE_WHATSAPP !== 'true') continue; const before = state(h);
      const r = expect(await f.start(), 503, error); assert.deepEqual(Object.keys(r.json), ['error']); assert.equal(r.cookies.length, 0); assert.equal(state(h), before, name); assert.equal(sent.length, 0);
      const others = name === 'link' ? [['/api/auth/contact-link/start', {token: 'A'.repeat(43), contact: kind === 'phone' ? '0499 111 222' : 'nobody@example.com'}], ['/api/auth/contact-link/start', {token: f.token, contact: kind === 'phone' ? '0400 000 001' : 'admin@example.com'}]]
        : name === 'contact' ? [['/api/account/contacts', {kind, value: kind === 'phone' ? '0400 000 001' : 'admin@example.com'}]] : [];
      for (const [p, body] of others) { const x = await f.b.call(p, body); assert.deepEqual([x.status, x.text, x.cookies.length], [503, r.text, 0], name); }
    }
  // the extra check does not fall back to the contact signed in with for a gap shorter than ten minutes
  sent.length = 0; const h = makeHost(), f = await sends.check(h, 'phone'); h.sql.prepare('UPDATE field_wa_heartbeat SET seen_at=?').run(Math.floor(clock / 1000) - 599); expect(await f.start(), 503, 'whatsapp_unavailable'); assert.equal(sent.length, 0); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 0);
});
// ---- WhatsApp out: the check goes to the member's own verified email, and an email-only Admin is let in ----
const beat = (h, age, set = '') => h.sql.prepare("UPDATE field_wa_heartbeat SET seen_at=?,good_at=?" + set).run(Math.floor(clock / 1000) - age, Math.floor(clock / 1000) - age);
const bad = (h, age, state = 'paired', codes = 0) => h.sql.prepare('UPDATE field_wa_heartbeat SET state=?,codes=?,seen_at=?,good_at=?').run(state, codes, Math.floor(clock / 1000), Math.floor(clock / 1000) - age);
const outages = {'flag off': h => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = undefined; }, 'flag not exactly true': h => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = 'TRUE'; }, 'short relay token': h => { h.env.FIELD_AUTH_RELAY_TOKEN = 'x'; },
  'shared relay token': h => { h.env.FIELD_JOBS_TOKEN = h.env.FIELD_AUTH_RELAY_TOKEN; }, 'no row': h => h.sql.exec('DELETE FROM field_wa_heartbeat'), 'silent 10:00': h => beat(h, 600),
  'codes false, last good 10:00 ago': h => bad(h, 600), 'unpaired, last good 10:00 ago': h => bad(h, 600, 'unpaired', 1), 'never good': h => h.sql.prepare('UPDATE field_wa_heartbeat SET codes=0,good_at=NULL').run()};
const short = {'silent 9:59': h => beat(h, 599), 'silent 62 s': h => beat(h, 62), 'codes false, last good 9:59 ago': h => bad(h, 599), 'unpaired, last good 9:59 ago': h => bad(h, 599, 'unpaired', 1)};
await t('the extra check falls back to the own verified email only while WhatsApp is out', async () => {
  for (const [label, off] of Object.entries(outages)) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); off(h);
    assert.deepEqual(expect(await b.call('/api/auth/check/start', {}), 202).json, {sent: true, kind: 'email', fallback: 'whatsapp_unavailable'}, label);
    assert.deepEqual(sent.map(x => x.to), [['admin@example.com']], label);
    expect(await b.call('/api/auth/check/verify', {code: mailed('admin@example.com')}), 200);
    expect(await b.call('/api/account/positions', {name: 'One', baseRole: 'driver'}), 201);
  }
  for (const [label, off] of Object.entries(short)) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); off(h);
    expect(await b.call('/api/auth/check/start', {}), 503, 'whatsapp_unavailable'); assert.equal(sent.length, 0, label); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 0, label);
  }
});
await t('a failed read of the check-in is not an outage: no email check, and the gate stays shut', async () => {
  const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); sent.length = 0;
  h.sql.exec('ALTER TABLE field_wa_heartbeat RENAME TO gone');
  expect(await b.call('/api/auth/check/start', {}), 503); assert.equal(sent.length, 0);
  h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE member_id=? AND kind='phone'").run(h.ids.admin);
  expect(await b.call('/api/account/members'), 403, 'contacts_required');
});
await t('an outage email code is refused once WhatsApp is back, also between the read and the claim; a finished check keeps its 15 minutes', async () => {
  for (const [label, off] of Object.entries(outages)) for (const late of [false, true]) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); const row = {...h.sql.prepare('SELECT * FROM field_wa_heartbeat').get()}; off(h);
    expect(await b.call('/api/auth/check/start', {}), 202); const code = mailed('admin@example.com');
    // Settings are fixed for one request, so only the check-in can come back between the read and the claim.
    const back = () => { h.env.FIELD_AUTH_ENABLE_WHATSAPP = 'true'; h.env.FIELD_AUTH_RELAY_TOKEN = 'relay-'.padEnd(44, 'q'); delete h.env.FIELD_JOBS_TOKEN;
      h.sql.exec('DELETE FROM field_wa_heartbeat'); h.sql.prepare("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes,good_at) VALUES(1,'paired','GOWS',?,1,?)").run(Math.floor(clock / 1000), Math.floor(clock / 1000)); };
    if (late && /flag|token/.test(label)) continue;
    if (late) h.beforeBatch = back; else back();
    expect(await b.call('/api/auth/check/verify', {code}), 401, 'wrong_or_expired_code'); assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE checked_at IS NOT NULL'), 0, label); assert.ok(row);
  }
  const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); sent.length = 0; outages['no row'](h);
  await b.call('/api/auth/check/start', {}); expect(await b.call('/api/auth/check/verify', {code: mailed('admin@example.com')}), 200);
  h.sql.prepare("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes,good_at) VALUES(1,'paired','GOWS',99999999999,1,99999999999)").run();
  clock += 15 * MIN - 1; expect(await b.call('/api/account/positions', {name: 'One', baseRole: 'driver'}), 201); clock += 1; expect(await b.call('/api/account/positions', {name: 'Two', baseRole: 'driver'}), 403, 'check_required');
});
await t('a member signed in by phone is unaffected by an outage; a phone code already sent still counts', async () => {
  for (const off of Object.values(outages)) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'phone'}); off(h);
    assert.deepEqual(expect(await b.call('/api/auth/check/start', {}), 202).json, {sent: true, kind: 'email'}); expect(await b.call('/api/auth/check/verify', {code: mailed('admin@example.com')}), 200);
    // email down as well as the phone: the reverse is unchanged
    const g = makeHost(), c = await g.as('admin', {checkedAt: null, signedInKind: 'phone'}); off(g); delete g.env.FIELD_EMAIL_API_KEY; expect(await c.call('/api/auth/check/start', {}), 503, 'email_unavailable');
    const u = await h.as('admin', {checkedAt: null}); expect(await u.call('/api/auth/check/start', {}), 409, 'check_unavailable');
    const p = makeHost(), d = await p.as('admin', {checkedAt: null, signedInKind: 'email'}); assert.equal(expect(await d.call('/api/auth/check/start', {}), 202).json.kind, 'phone'); const code = await d.setCode(); off(p); expect(await d.call('/api/auth/check/verify', {code}), 200);
  }
});
await t('an outage never uses an unverified or another person\'s email', async () => {
  for (const off of Object.values(outages)) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); off(h);
    h.sql.prepare("UPDATE account_contacts SET verified_at=NULL WHERE member_id=? AND kind='email'").run(h.ids.admin);
    expect(await b.call('/api/auth/check/start', {}), 503, 'whatsapp_unavailable'); assert.equal(sent.length, 0);
    // unverified, or replaced, between the send and the claim
    for (const change of ["verified_at=NULL", "value='moved@example.com'", 'verified_at=' + (clock + 1)]) {
      sent.length = 0; const g = makeHost(), c = await g.as('admin', {checkedAt: null, signedInKind: 'email'}); off(g);
      await c.call('/api/auth/check/start', {}); g.beforeBatch = () => g.sql.prepare("UPDATE account_contacts SET " + change + " WHERE member_id=? AND kind='email'").run(g.ids.admin);
      expect(await c.call('/api/auth/check/verify', {code: mailed('admin@example.com')}), 401);
    }
  }
});
const up = h => { h.sql.exec('DELETE FROM field_wa_heartbeat'); h.sql.prepare("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes,good_at) VALUES(1,'paired','GOWS',99999999999,1,99999999999)").run(); };
const fellBack = async (h, b, at = 'admin@example.com') => { assert.equal(expect(await b.call('/api/auth/check/start', {}), 202).json.fallback, 'whatsapp_unavailable'); expect(await b.call('/api/auth/check/verify', {code: mailed(at)}), 200); };
const ownState = h => JSON.stringify(['account_challenges', 'account_send_counts', 'account_contacts'].map(x => h.sql.prepare('SELECT * FROM ' + x).all()));
await t('a check passed by the outage fallback cannot change own contacts; other Admin actions work, a normal check clears it', async () => {
  for (const off of Object.values(outages)) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); off(h); await fellBack(h, b);
    const before = ownState(h); sent.length = 0;
    for (const body of [{kind: 'email', value: 'mine@example.com'}, {kind: 'phone', value: '0499111222'}]) {
      assert.deepEqual(expect(await b.call('/api/account/contacts', body), 403, 'normal_check_required').json, {error: 'normal_check_required'});
      expect(await b.call('/api/account/contacts/verify', {...body, code: '135790'}), 403, 'normal_check_required');
    }
    assert.equal(ownState(h), before); assert.equal(sent.length, 0);
    expect(await b.call('/api/account/positions', {name: 'One', baseRole: 'driver'}), 201); expect(await b.call('/api/account/members/' + h.ids.dana + '/contact', {kind: 'email', value: 'z@example.com'}), 201);
  }
  // the mark outlives the outage, and lasts until a normal check
  sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); outages['no row'](h); await fellBack(h, b); up(h);
  expect(await b.call('/api/account/contacts', {kind: 'email', value: 'mine@example.com'}), 403, 'normal_check_required');
  clock += 2 * MIN; assert.equal(expect(await b.call('/api/auth/check/start', {}), 202).json.kind, 'phone'); expect(await b.call('/api/auth/check/verify', {code: await b.setCode()}), 200);
  assert.equal(expect(await b.call('/api/account/contacts', {kind: 'email', value: 'mine@example.com'}), 202).json.sent, true);
  assert.equal(expect(await b.call('/api/account/contacts/verify', {kind: 'email', value: 'mine@example.com', code: mailed('mine@example.com')}), 200).json.verified, true);
});
await t('a contact change started under a normal check cannot be finished under a fallback one, also in the claim itself', async () => {
  for (const late of [false, true]) {
    sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: clock, signedInKind: 'email'}), value = 'mine@example.com';
    expect(await b.call('/api/account/contacts', {kind: 'email', value}), 202); const code = mailed(value), kept = b.jar.get('__Host-mt_challenge');
    const own = () => JSON.stringify(h.sql.prepare('SELECT * FROM account_contacts ORDER BY member_id,kind').all()), before = own();
    if (late) h.beforeBatch = () => h.sql.prepare('UPDATE account_sessions SET checked_fallback=1').run();
    else { outages['no row'](h); clock += 2 * MIN; await fellBack(h, b); b.jar.set('__Host-mt_challenge', kept); }
    expect(await b.call('/api/account/contacts/verify', {kind: 'email', value, code}), 403, 'normal_check_required'); assert.equal(own(), before);
    assert.equal(h.sql.prepare('SELECT used_at u FROM account_challenges WHERE id=?').get(openChallenge(kept, h.env.FIELD_AUTH_SECRET).split('.')[0]).u, null);
  }
});
await t('an email-only Admin still adds a first phone, in and out of an outage; that session is never marked', async () => {
  for (const off of [() => {}, outages['silent 10:00'], outages['no row']]) {
    sent.length = 0; const h = makeHost(); h.sql.prepare("DELETE FROM account_contacts WHERE member_id=? AND kind='phone'").run(h.ids.admin);
    const b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); off(h);
    assert.deepEqual(expect(await b.call('/api/auth/check/start', {}), 202).json, {sent: true, kind: 'email'}); expect(await b.call('/api/auth/check/verify', {code: mailed('admin@example.com')}), 200);
    assert.equal(h.n('SELECT count(*) n FROM account_sessions WHERE checked_fallback=1'), 0);
    up(h); clock += MIN; expect(await b.call('/api/account/contacts', {kind: 'phone', value: '0499111222'}), 202);
    assert.deepEqual(expect(await b.call('/api/account/contacts/verify', {kind: 'phone', value: '0499111222', code: await b.setCode()}), 200).json, {verified: true, signedOut: false});
  }
  // two contacts, marked, then down to one: the mark stays
  sent.length = 0; const h = makeHost(), b = await h.as('admin', {checkedAt: null, signedInKind: 'email'}); outages['no row'](h); await fellBack(h, b); up(h);
  h.sql.prepare("DELETE FROM account_contacts WHERE member_id=? AND kind='phone'").run(h.ids.admin); expect(await b.call('/api/account/contacts', {kind: 'phone', value: '0499111222'}), 403, 'normal_check_required');
});
await t('the outage email check is for active Admins only, and an Admin demoted before or during the claim is refused', async () => {
  // The server's own Admin definition: a role of admin with another position is not an Admin.
  const demote = {'role and position': "role='driver',position_id='driver'", 'position only': "position_id='driver'", 'role only, no position': "role='driver',position_id=NULL", revoked: "status='revoked',role=NULL,position_id=NULL"};
  for (const [label, off] of Object.entries(outages)) {
    sent.length = 0; const h = makeHost(); h.person('two', 'driver', {email: 'two@example.com', phone: '61455555555'}); const b = await h.as('two', {checkedAt: null, signedInKind: 'email'}); off(h);
    expect(await b.call('/api/auth/check/start', {}), 503, 'whatsapp_unavailable'); assert.equal(sent.length, 0, label); assert.equal(h.n('SELECT count(*) n FROM account_challenges'), 0, label);
    const p = await h.as('two', {checkedAt: null, signedInKind: 'phone'}); assert.deepEqual(expect(await p.call('/api/auth/check/start', {}), 202).json, {sent: true, kind: 'email'});
    for (const [how, set] of Object.entries(demote)) for (const late of [false, true]) {
      sent.length = 0; const g = makeHost(), c = await g.as('admin', {checkedAt: null, signedInKind: 'email'}); off(g);
      expect(await c.call('/api/auth/check/start', {}), 202); const code = mailed('admin@example.com'), change = () => { g.sql.exec("INSERT OR IGNORE INTO account_positions(id,name,name_key,base_role,builtin) VALUES('driver','Driver','driver','driver',1)"); g.sql.prepare('UPDATE account_members SET ' + set + ' WHERE id=?').run(g.ids.admin); };
      if (late) g.beforeBatch = change; else change();
      expect(await c.call('/api/auth/check/verify', {code}), 401); assert.equal(g.n('SELECT count(*) n FROM account_sessions WHERE checked_at IS NOT NULL'), 0, label + how);
    }
  }
});
await t('an email-only Admin is let in while WhatsApp is out, and shut out again when it is back', async () => {
  const only = (h, kind) => h.sql.prepare('DELETE FROM account_contacts WHERE member_id=? AND kind<>?').run(h.ids.admin, kind);
  for (const [label, off] of Object.entries(outages)) {
    const h = makeHost(), b = await h.as('admin'); only(h, 'email'); expect(await b.call('/api/account/members'), 403, 'contacts_required');
    off(h); expect(await b.call('/api/account/members'), 200);
    h.env.FIELD_AUTH_ENABLE_WHATSAPP = 'true'; h.env.FIELD_AUTH_RELAY_TOKEN = 'relay-'.padEnd(44, 'q'); delete h.env.FIELD_JOBS_TOKEN;
    h.sql.exec('DELETE FROM field_wa_heartbeat'); h.sql.prepare("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes,good_at) VALUES(1,'paired','GOWS',?,1,?)").run(Math.floor(clock / 1000), Math.floor(clock / 1000));
    expect(await b.call('/api/account/members'), 403, 'contacts_required');
    if (/flag/.test(label)) continue; // with the switch off the gate has never applied
    for (const change of ["kind='phone',value='61400000001'", 'verified_at=NULL']) { const g = makeHost(), c = await g.as('admin'); only(g, 'email'); g.sql.prepare('UPDATE account_contacts SET ' + change + ' WHERE member_id=?').run(g.ids.admin); off(g); expect(await c.call('/api/account/members'), 403, 'contacts_required'); }
  }
  for (const off of Object.values(short)) { const h = makeHost(), b = await h.as('admin'); only(h, 'email'); off(h); expect(await b.call('/api/account/members'), 403, 'contacts_required'); }
});
await t('known and unknown links and contacts do the same database work and get the same reply', async () => {
  // Database statements AND AES-GCM seals (the stored code job is sealed): a refused start that skipped the seal would show in the timing.
  let seals = 0, sealed = 0; const realEncrypt = crypto.subtle.encrypt; crypto.subtle.encrypt = function (...a) { seals++; return realEncrypt.apply(this, a); };
  const shape = (h, r, mark) => { sealed = Math.max(sealed, seals); return JSON.stringify([r.status, r.text, r.cookies.map(c => c.replace(/=[^;]+/, '=*')), h.log.slice(mark), seals]); };
  try {
  for (const kind of ['phone', 'email']) {
    const value = kind === 'phone' ? '+61412345678' : 'dana2@example.com', held = kind === 'phone' ? '+61400000001' : 'admin@example.com', seen = [];
    for (const [good, contact] of [[true, value], [false, value], [true, held]]) { const h = makeHost(), {token} = expect(await replace(h, value, kind), 201).json, b = new Browser(h), mark = h.log.length; seals = 0; seen.push(shape(h, await b.call('/api/auth/contact-link/start', {token: good ? token : 'A'.repeat(43), contact}), mark)); }
    assert.equal(new Set(seen).size, 1, kind); seen.length = 0;
    for (const v of [value, held]) { const h = makeHost(), b = await h.as('dana'), mark = h.log.length; seals = 0; seen.push(shape(h, await b.call('/api/account/contacts', {kind, value: v}), mark)); }
    assert.equal(new Set(seen).size, 1, kind);
  }
  } finally { crypto.subtle.encrypt = realEncrypt; }
  assert.ok(sealed >= 2, 'the spy saw the phone code job sealed (phone and code), so the count is not vacuous');
  assert.equal(read('worker/auth.mjs', 'utf8').match(/authRandomCode\(\)/g).length, 2, 'one definition, one use: the single send path');
});
await t('the first Admin session records that it signed in by email', async () => {
  const h = makeHost({FIELD_INITIAL_ADMIN_EMAIL: 'owner@example.com'}); h.sql.exec('DELETE FROM account_contacts;DELETE FROM account_members');
  const b = new Browser(h); await b.call('/api/auth/start', {contact: 'owner@example.com'}); expect(await b.call('/api/auth/verify', {code: mailed('owner@example.com')}), 200);
  assert.deepEqual({...h.sql.prepare('SELECT signed_in_kind k,checked_at c FROM account_sessions').get()}, {k: 'email', c: T0});
});
console.log('Passed', passed, 'invite, contact and extra-check groups.');
