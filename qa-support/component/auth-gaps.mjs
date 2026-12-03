// Gap tests for sign-in, through the built Worker (run `npm run build` first). Deterministic: one clock, one request at a time.
//  1. forged oai-authenticated-* headers cannot write: reimbursement PUT, members PATCH/POST, roster POST
//  2. last_used_at refresh in authSession, and its interplay with session cleanup
//  3. email-side cleanup cases that earlier probes left alive (job expiry edge, orphan jobs, verified challenges, untouched tables)
import {readFileSync as read, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID, createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {seedMember, seedContact, sessionCookie, sessionCookieName, memberCookie, replaceSessionCookie} from '../session-fixture.mjs';

const W = await import('../../dist/server/index.js');
const migrations = readdirSync('drizzle').filter(x => x.endsWith('.sql')).sort();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.now(), origin = 'https://mitzvah.test';
let clock = T0;
Date.now = () => clock;
globalThis.fetch = async () => new Response('{}', {status: 200});

function makeHost({foreignKeys = true} = {}) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=' + (foreignKeys ? 'ON' : 'OFF'));
  for (const f of migrations) sql.exec(read('drizzle/' + f, 'utf8'));
  const objects = new Map();
  const h = {sql, objects, log: [], n: (q, ...a) => sql.prepare(q).get(...a)?.n};
  const stmt = (q, v = []) => {
    const run = () => (h.log.push(q), {results: sql.prepare(q).all(...v), success: true, meta: {}});
    return {bind: (...a) => stmt(q, a), execute: run, all: async () => run(), run: async () => run(), first: async () => (h.log.push(q), sql.prepare(q).get(...v) ?? null)};
  };
  h.DB = {prepare: q => stmt(q), async batch(items) {
    sql.exec('BEGIN');
    try { const r = items.map(i => i.execute()); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; }
  }};
  h.BUCKET = {
    async put(k, v, o = {}) {
      if (o.onlyIf?.etagDoesNotMatch === '*' && objects.has(k)) return null;
      const value = Buffer.from(v), obj = {etag: createHash('sha256').update(value).digest('hex'), json: async () => JSON.parse(value.toString()), raw: value.toString()};
      objects.set(k, obj); return obj;
    },
    async get(k) { return objects.get(k) || null; }, async head(k) { return objects.get(k) || null; }, async delete(k) { objects.delete(k); }
  };
  h.ids = {};
  h.person = (key, role = 'driver', status = 'active') => {
    const id = h.ids[key] = randomUUID();
    seedMember(sql, {id, subject: 'sub-' + key, name: key, email: key + '@example.invalid', role, status});
    seedContact(sql, id, 'email', key + '@example.invalid', T0 - DAY);
    return id;
  };
  h.person('admin', 'admin'); h.person('driver'); h.person('other');
  h.env = {DB: h.DB, BUCKET: h.BUCKET, FIELD_AUTH_SECRET: 'gaps-test-secret-'.padEnd(44, 'g'),
    REIMBURSEMENT_MEMBERS: JSON.stringify({[h.ids.driver]: {personId: 'p-driver'}, [h.ids.other]: {personId: 'p-other'}})};
  // A session for `key`; cookie is the request header value, id the stored row.
  h.session = async (key, opts = {}) => {
    const cookie = await sessionCookie(sql, h.ids[key], {createdAt: clock, checkedAt: clock, ...opts});
    return {cookie, id: sql.prepare('SELECT id FROM account_sessions WHERE member_id=? ORDER BY rowid DESC LIMIT 1').get(h.ids[key]).id};
  };
  h.row = id => ({...sql.prepare('SELECT created_at,last_used_at,expires_at FROM account_sessions WHERE id=?').get(id)});
  // Every row of every table and every stored object: a refused write leaves this identical.
  h.world = () => {
    const tables = sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
    return JSON.stringify({rows: tables.map(n => [n, sql.prepare('SELECT * FROM "' + n + '"').all()]), objects: [...objects].map(([k, v]) => [k, v.etag]).sort()});
  };
  return h;
}
const call = (h, path, {method = 'GET', body, headers = {}, cookie} = {}) => W.default.fetch(new Request(origin + path, {method,
  headers: {origin, ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {cookie} : {}), ...headers},
  body: body === undefined ? undefined : JSON.stringify(body)}), h.env, {waitUntil() {}});
const session = (h, cookie) => W.authSession(new Request(origin + '/x', {headers: {cookie}}), h.env);

let passed = 0;
async function t(name, fn) { clock = T0; try { await fn(); passed++; } catch (e) { e.message = '[' + name + '] ' + e.message; if (process.env.ALL) { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; } else throw e; } }

// ===== 1. forged identity headers cannot write =====
// Every header the old platform sent, alone and together, naming each kind of member.
const forgeries = h => {
  const out = [];
  for (const key of ['admin', 'driver', 'other']) {
    const all = {'oai-authenticated-user-id': 'sub-' + key, 'oai-authenticated-user-email': key + '@example.invalid', 'oai-authenticated-user-full-name': 'M%C3%A9ndel', 'oai-authenticated-user-full-name-encoding': 'percent-encoded-utf-8'};
    out.push([key + ' all four', all], [key + ' subject = member id', {...all, 'oai-authenticated-user-id': h.ids[key]}]);
    for (const [k, v] of Object.entries(all)) out.push([key + ' ' + k, {[k]: v}]);
  }
  return out;
};
const garbage = [sessionCookieName + '=not-a-session', sessionCookieName + '=' + 'A'.repeat(43), sessionCookieName + '=', 'other=' + 'A'.repeat(43)];
const pendingId = randomUUID();
let liveHost = null; const ver = id => liveHost.n('SELECT version n FROM account_members WHERE id=?', id);
// Each write is one that WOULD change the database or storage if the caller were who the headers claim.
const writes = h => [
  {name: 'reimbursement PUT (own profile)', path: '/api/reimbursement-profile?person=p-driver', method: 'PUT', as: 'driver', body: {method: 'cash', instructions: 'Pay cash', expectedRef: ''}, ok: 200, lower: 'other'},
  {name: 'members PATCH', path: '/api/account/members', method: 'PATCH', as: 'admin', body: () => ({id: pendingId, version: ver(pendingId), status: 'active', role: 'driver'}), ok: 200, lower: 'driver'},
  {name: 'members PATCH by id', path: '/api/account/members/' + pendingId, method: 'PATCH', as: 'admin', body: () => ({version: ver(pendingId), status: 'revoked'}), ok: 200, lower: 'driver'},
  {name: 'members POST', path: '/api/account/members', method: 'POST', as: 'admin', body: () => ({id: h.ids.other, version: ver(h.ids.other), status: 'revoked'}), ok: 200, lower: 'driver'},
  {name: 'roster POST', path: '/api/field/roster', method: 'POST', as: 'admin', body: () => ({action: 'createTank', requestId: randomUUID(), name: 'Forged Tank', seats: 4, capacity: 8}), ok: 201, lower: 'driver'}
];
const bodyOf = w => typeof w.body === 'function' ? w.body() : w.body;
const freshWorld = () => { const h = liveHost = makeHost(); seedMember(h.sql, {id: pendingId, subject: 'sub-pending', name: 'pending', email: 'pending@example.invalid', status: 'pending'}); return h; };

await t('forged oai-authenticated-* headers never authorise a write on the reimbursement, members or roster routes', async () => {
  const h = freshWorld(), before = h.world();
  for (const w of writes(h)) {
    // no session at all: every forged header alone or together, naming the Admin, the driver and another member
    for (const [label, headers] of forgeries(h)) {
      const r = await call(h, w.path, {method: w.method, body: bodyOf(w), headers});
      assert.equal(r.status, 401, w.name + ' with ' + label + ' got ' + r.status);
    }
    // with a session cookie that is not a session
    for (const cookie of garbage) for (const [label, headers] of forgeries(h).slice(0, 3)) {
      const r = await call(h, w.path, {method: w.method, body: bodyOf(w), headers, cookie});
      assert.equal(r.status, 401, w.name + ' garbage cookie ' + cookie.slice(0, 20) + ' ' + label + ' got ' + r.status);
    }
  }
  assert.equal(h.world(), before, 'nothing changed in any table or stored object');
  // the same requests are real writes: with a genuine session each one succeeds, so a refusal above was the missing session
  const sessions = {admin: (await h.session('admin')).cookie, driver: (await h.session('driver')).cookie};
  for (const w of writes(h)) {
    const mark = h.world(), r = await call(h, w.path, {method: w.method, body: bodyOf(w), cookie: sessions[w.as]});
    assert.equal(r.status, w.ok, w.name + ' control ' + await r.text());
    assert.notEqual(h.world(), mark, w.name + ' control changed something');
  }
});
await t('a valid session of a lower member is not raised by forged headers naming the Admin or another member', async () => {
  const h = freshWorld(), driver = (await h.session('driver')).cookie;
  assert.equal((await call(h, '/api/account/members', {cookie: driver})).status, 403); // first request seeds the built-in positions; the comparison starts after it
  const before = h.world();
  for (const w of writes(h).filter(w => w.as === 'admin')) {
    for (const [label, headers] of forgeries(h)) {
      const r = await call(h, w.path, {method: w.method, body: bodyOf(w), headers, cookie: driver});
      assert.equal(r.status, 403, w.name + ' ' + label + ' got ' + r.status);
    }
  }
  assert.equal(h.world(), before, 'the driver changed nothing as Admin');
  // reimbursement: the mapping is the session member's. Headers naming the other member do not let the driver write p-other's profile.
  for (const [label, headers] of forgeries(h)) {
    const r = await call(h, '/api/reimbursement-profile?person=p-other', {method: 'PUT', body: {method: 'cash', instructions: 'Steal', expectedRef: ''}, headers, cookie: driver});
    assert.equal(r.status, 404, label + ' ' + r.status); // denied like a missing profile: another person's namespace is not revealed
  }
  assert.equal(h.world(), before, 'p-other has no profile');
  // and a write the driver may make lands under the driver's own person, whatever the headers claim
  const own = await call(h, '/api/reimbursement-profile?person=p-driver', {method: 'PUT', body: {method: 'cash', instructions: 'Pay me', expectedRef: ''}, headers: forgeries(h)[0][1], cookie: driver});
  assert.equal(own.status, 200);
  assert.deepEqual([...h.objects.keys()].filter(k => k.startsWith('private-repayments/')).map(k => k.split('/')[1]), ['p-driver', 'p-driver']);
});

// ===== 2. last_used_at refresh =====
await t('last_used_at moves at most hourly, only for the session used, and never changes how long the session lasts in total', async () => {
  const h = makeHost(), a = await h.session('driver'), twin = await h.session('driver'), other = await h.session('other'), adminS = await h.session('admin');
  const before = {twin: h.row(twin.id), other: h.row(other.id), admin: h.row(adminS.id)};
  const updates = () => h.log.filter(q => /^UPDATE account_sessions/.test(q)).length;
  clock = T0 + HOUR - 1; h.log.length = 0;
  assert.equal((await session(h, a.cookie)).memberId, h.ids.driver);
  assert.equal(updates(), 0, 'under an hour: no UPDATE statement is even sent');
  assert.equal(h.row(a.id).last_used_at, T0, 'under an hour: not written');
  clock = T0 + HOUR; h.log.length = 0;
  assert.equal((await session(h, a.cookie)).memberId, h.ids.driver);
  assert.equal(updates(), 1, 'at an hour: exactly one UPDATE');
  assert.equal(h.row(a.id).last_used_at, T0 + HOUR, 'at an hour: refreshed to now');
  assert.equal(h.row(a.id).expires_at, T0 + 90 * DAY, 'refresh never extends the 90-day end');
  clock = T0 + 2 * HOUR - 1; h.log.length = 0; await session(h, a.cookie); assert.equal(updates(), 0);
  assert.equal(h.row(a.id).last_used_at, T0 + HOUR, 'the hour counts from the last refresh, not from creation');
  clock = T0 + 2 * HOUR; await session(h, a.cookie);
  assert.equal(h.row(a.id).last_used_at, T0 + 2 * HOUR);
  assert.deepEqual({twin: h.row(twin.id), other: h.row(other.id), admin: h.row(adminS.id)}, before, "another session of the same member, and other members' sessions, are untouched");
});
await t('a session in regular use outlives 30 idle days, but not its 90 days', async () => {
  const h = makeHost(), a = await h.session('driver'), lazy = await h.session('driver');
  for (const day of [29, 58, 87]) { clock = T0 + day * DAY; assert.equal((await session(h, a.cookie)).memberId, h.ids.driver, 'day ' + day); }
  assert.equal(h.row(a.id).last_used_at, T0 + 87 * DAY);
  assert.equal(await session(h, lazy.cookie), null, 'the unused twin died at 30 idle days');
  clock = T0 + 90 * DAY - 1; assert.equal((await session(h, a.cookie)).memberId, h.ids.driver, 'last millisecond of the 90 days');
  clock = T0 + 90 * DAY; assert.equal(await session(h, a.cookie), null, 'dead at 90 days however recently used');
});
await t('idle boundary: 30 days exactly is dead and is not revived or rewritten; one millisecond less is alive', async () => {
  const h = makeHost(), a = await h.session('driver'), b = await h.session('other');
  clock = T0 + 30 * DAY - 1; assert.equal((await session(h, b.cookie)).memberId, h.ids.other);
  clock = T0 + 30 * DAY; assert.equal(await session(h, a.cookie), null);
  assert.equal(h.row(a.id).last_used_at, T0, 'a dead session is not refreshed');
  clock = T0 + 30 * DAY + HOUR; assert.equal(await session(h, a.cookie), null, 'still dead later');
});
await t('a session of a revoked member is refused and is not refreshed', async () => {
  const h = makeHost(), a = await h.session('driver');
  h.sql.prepare("UPDATE account_members SET status='revoked',role=NULL,position_id=NULL WHERE id=?").run(h.ids.driver);
  clock = T0 + 2 * HOUR; assert.equal(await session(h, a.cookie), null); assert.equal(h.row(a.id).last_used_at, T0);
});

// ===== 2b. session cleanup follows last_used_at =====
await t('cleanup keeps a session that is used and removes the same session unused, at the idle and total limits', async () => {
  const h = makeHost(), used = await h.session('driver'), unused = await h.session('driver'), others = await h.session('admin');
  for (const day of [20, 40, 60, 80]) { clock = T0 + day * DAY; await session(h, used.cookie); await session(h, others.cookie); }
  clock = T0 + 85 * DAY; await W.authCleanup(h.env);
  assert.deepEqual(h.sql.prepare('SELECT id FROM account_sessions ORDER BY id').all().map(r => r.id).sort(), [used.id, others.id].sort(), 'only the idle unused session is removed');
  clock = T0 + 90 * DAY - 1; await W.authCleanup(h.env);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'), 2, 'one millisecond before the 90 days: still live (last used day 80)');
  clock = T0 + 90 * DAY; await W.authCleanup(h.env);
  assert.equal(h.n('SELECT count(*) n FROM account_sessions'), 0, 'at 90 days both are gone however recently used');
  assert.equal(h.n('SELECT count(*) n FROM account_members'), 3, 'members stay');
});
await t('cleanup removes an idle session even when its total time remains, and a long-lived one only when idle too', async () => {
  const h = makeHost(), idle = await h.session('driver', {lastUsedAt: T0 - 30 * DAY}), edge = await h.session('driver', {lastUsedAt: T0 - 30 * DAY + 1}), fresh = await h.session('driver');
  await W.authCleanup(h.env);
  assert.deepEqual(h.sql.prepare('SELECT id FROM account_sessions').all().map(r => r.id).sort(), [edge.id, fresh.id].sort());
});

// ===== 3. email cleanup =====
// A sign-in challenge of the driver, or with `invite` an invite challenge (no member) for that invitation id.
const ch = (h, id, expires, extra = {}) => h.sql.prepare('INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,invite_id,browser_mac,code_mac,created_at,expires_at,used_at,verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  .run(id, extra.invite ? 'invite' : 'signin', 'email', 'x', extra.invite ? null : h.ids.driver, extra.invite ?? null, 'b', 'c', expires - 600000, expires, extra.used ?? null, extra.verified ?? null);
const job = (h, id, cid, expires, status = 'queued') => h.sql.prepare('INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
  .run(id, cid, status === 'queued' ? 'p' : null, status === 'queued' ? 'k' : null, status, T0 - 1000, expires);
const ids = (h, table) => h.sql.prepare('SELECT id FROM ' + table + ' ORDER BY id').all().map(r => r.id);

await t("a code job's own expiry is exact: removed at its expiry millisecond even while its challenge is live, kept one millisecond before", async () => {
  const h = makeHost(); ch(h, 'live1', T0 + HOUR); ch(h, 'live2', T0 + HOUR); ch(h, 'live3', T0 + HOUR);
  job(h, 'j-at', 'live1', T0); job(h, 'j-before', 'live2', T0 - 1); job(h, 'j-after', 'live3', T0 + 1);
  await W.authCleanup(h.env);
  assert.deepEqual(ids(h, 'account_code_jobs'), ['j-after'], 'at and before the expiry removed, one ms after kept');
  assert.deepEqual(ids(h, 'account_challenges'), ['live1', 'live2', 'live3'], 'their live challenges stay');
});
await t('job cleanup depends on expiry only, whatever the status: live claimed and expired jobs stay, dead ones of every status go', async () => {
  const h = makeHost(); let n = 0;
  for (const status of ['queued', 'claimed', 'expired']) for (const [tag, expires] of [['live', T0 + HOUR], ['dead', T0 - 1]]) {
    const c = 'c' + (++n); ch(h, c, T0 + DAY); job(h, 'j-' + status + '-' + tag, c, expires, status);
  }
  await W.authCleanup(h.env);
  assert.deepEqual(ids(h, 'account_code_jobs'), ['j-claimed-live', 'j-expired-live', 'j-queued-live']);
});
await t('cleanup issues its deletes in the documented order and caps each pass: own-expiry jobs, then jobs of the expired challenges, then those challenges, one set', async () => {
  const h = makeHost({foreignKeys: false}), n = 1500;   // keys off, so the schema cascade cannot stand in for the statements
  h.sql.exec('BEGIN');
  const insC = h.sql.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,member_id,browser_mac,code_mac,created_at,expires_at) VALUES(?,'signin','email','x',?,'b','c',1,?)");
  const insJ = h.sql.prepare("INSERT INTO account_code_jobs(id,challenge_id,sealed_phone,sealed_code,status,created_at,expires_at) VALUES(?,?,'p','k','queued',1,?)");
  for (let i = 0; i < n; i++) { insC.run('dead' + i, h.ids.driver, T0 - 1 - i); insJ.run('jd' + i, 'dead' + i, T0 + HOUR); }                // expired challenge, live job
  for (let i = 0; i < n; i++) { insC.run('live' + i, h.ids.driver, T0 + HOUR); insJ.run('jl' + i, 'live' + i, T0 - 1); }                        // live challenge, expired job
  h.sql.exec('COMMIT');
  const jobs = () => h.n('SELECT count(*) n FROM account_code_jobs'), chs = () => h.n('SELECT count(*) n FROM account_challenges');
  const orphans = () => h.n('SELECT count(*) n FROM account_code_jobs j WHERE NOT EXISTS (SELECT 1 FROM account_challenges c WHERE c.id=j.challenge_id)');
  const withoutJob = () => h.n("SELECT count(*) n FROM account_challenges c WHERE c.id LIKE 'dead%' AND NOT EXISTS (SELECT 1 FROM account_code_jobs j WHERE j.challenge_id=c.id)");
  h.log.length = 0; await W.authCleanup(h.env);
  const order = h.log.map(q => /^DELETE FROM (account_code_jobs|account_challenges)/.exec(q)?.[0] + (/challenge_id IN/.test(q) ? ':by-challenge' : '')).filter(x => !x.startsWith('undefined'));
  assert.deepEqual(order, ['DELETE FROM account_code_jobs', 'DELETE FROM account_code_jobs:by-challenge', 'DELETE FROM account_challenges'], 'jobs of the expired challenges go before those challenges');
  assert.equal(jobs(), 2 * n - 1000 - 1000, 'pass 1 removes at most 1000 own-expiry jobs and the jobs of at most 1000 expired challenges');
  assert.equal(chs(), 2 * n - 1000, 'pass 1 removes at most 1000 challenges');
  assert.equal(orphans(), 0, 'no job left without its challenge');
  assert.equal(withoutJob(), 0, 'every challenge left has its job: the job set and the challenge set were the same 1000');
  await W.authCleanup(h.env);
  assert.equal(orphans(), 0); assert.equal(withoutJob(), 0);
  assert.equal(chs(), n, 'only the live challenges remain'); assert.equal(h.n("SELECT count(*) n FROM account_challenges WHERE id LIKE 'dead%'"), 0);
  assert.equal(jobs(), 0, 'and no job of either kind');
});
await t('send counters: a closed window goes, an open one stays (and keeps limiting), at the exact millisecond', async () => {
  const h = makeHost(), cnt = (scope, expires) => h.sql.prepare("INSERT INTO account_send_counts(scope,window,bucket,count,updated_at,expires_at) VALUES(?,'hour',1,3,1,?)").run(scope, expires);
  cnt('dead', T0 - 1); cnt('edge', T0); cnt('live', T0 + 1); cnt('later', T0 + DAY);
  await W.authCleanup(h.env);
  assert.deepEqual(h.sql.prepare('SELECT scope FROM account_send_counts ORDER BY scope').all().map(r => r.scope), ['later', 'live']);
});
await t('a job that outlives its expired challenge goes with it, even with foreign keys off', async () => {
  const h = makeHost({foreignKeys: false}); ch(h, 'dead', T0 - 1); ch(h, 'dead-edge', T0); ch(h, 'live', T0 + 1);
  job(h, 'j-dead', 'dead', T0 + HOUR); job(h, 'j-dead-edge', 'dead-edge', T0 + HOUR); job(h, 'j-live', 'live', T0 + HOUR);
  await W.authCleanup(h.env);
  assert.deepEqual(ids(h, 'account_challenges'), ['live']);
  assert.deepEqual(ids(h, 'account_code_jobs'), ['j-live'], 'no job is left without its challenge');
  assert.equal(h.n('SELECT count(*) n FROM account_code_jobs j WHERE NOT EXISTS (SELECT 1 FROM account_challenges c WHERE c.id=j.challenge_id)'), 0);
});
await t('a challenge that can still be redeemed is never removed: verified but not used (an invite waiting for its name), used but not expired, or expiring in a millisecond', async () => {
  const h = makeHost();
  // The one that matters most is an invite proof waiting for its redemption: verified, unused, with an invitation and no member.
  h.sql.prepare("INSERT INTO crew_invites(id,token_hash,email,name,role,position_id,status,created_by,created_at,expires_at) VALUES('i-wait',?,'wait@example.invalid','Wait','driver','driver','pending',?,?,?)")
    .run('w'.repeat(64), h.ids.admin, new Date(T0).toISOString(), new Date(T0 + DAY).toISOString());
  ch(h, 'verified-live', T0 + 5 * MIN, {verified: T0 - MIN, invite: 'i-wait'}); ch(h, 'used-live', T0 + 5 * MIN, {used: T0 - MIN}); ch(h, 'both-live', T0 + 5 * MIN, {used: T0 - MIN, verified: T0 - MIN});
  ch(h, 'edge-live', T0 + 1); ch(h, 'verified-dead', T0, {verified: T0 - MIN});
  job(h, 'j-verified', 'verified-live', T0 + 5 * MIN, 'queued');
  await W.authCleanup(h.env);
  assert.deepEqual(ids(h, 'account_challenges'), ['both-live', 'edge-live', 'used-live', 'verified-live']);
  assert.deepEqual(ids(h, 'account_code_jobs'), ['j-verified']);
  const kept = h.sql.prepare("SELECT purpose,invite_id,member_id,used_at FROM account_challenges WHERE id='verified-live'").get();
  assert.deepEqual({...kept}, {purpose: 'invite', invite_id: 'i-wait', member_id: null, used_at: null}, 'the survivor is the invite proof');
});
await t('cleanup touches no member, contact, invite or position, even expired or never-verified ones', async () => {
  const h = makeHost(); h.person('gone', 'driver', 'revoked'); h.person('waiting', 'driver', 'pending');
  h.sql.prepare("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at,link_hash,link_expires_at) VALUES(?,'phone','61400000099',NULL,?,?,?)").run(h.ids.driver, T0 - 30 * DAY, 'h'.repeat(64), T0 - 20 * DAY);
  h.sql.prepare("INSERT INTO crew_invites(id,token_hash,email,name,role,position_id,status,created_by,created_at,expires_at) VALUES('i-old',?,?,?,?,?,'pending',?,?,?)")
    .run('t'.repeat(64), 'old@example.invalid', 'Old', 'driver', 'driver', h.ids.admin, '2020-01-01T00:00:00.000Z', '2020-01-08T00:00:00.000Z');
  ch(h, 'dead', T0 - 40 * DAY); h.sql.prepare("INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at) VALUES('s-dead','x',?,1,1,2)").run(h.ids.driver);
  const keep = ['account_members', 'account_contacts', 'crew_invites', 'account_positions'], snap = () => JSON.stringify(keep.map(n => h.sql.prepare('SELECT * FROM ' + n + ' ORDER BY rowid').all()));
  const before = snap();
  await W.authCleanup(h.env);
  assert.equal(snap(), before);
  assert.deepEqual([h.n('SELECT count(*) n FROM account_challenges'), h.n('SELECT count(*) n FROM account_sessions')], [0, 0], 'while the dead rows did go');
});
// ===== 4. the shared fixture =====
await t('memberCookie gives overlapping callers one session, and a failed creation can be retried', async () => {
  const h = makeHost(), count = id => h.n('SELECT count(*) n FROM account_sessions WHERE member_id=?', id);
  const cookies = await Promise.all([memberCookie(h.sql, h.ids.driver), memberCookie(h.sql, h.ids.driver), memberCookie(h.sql, h.ids.driver)]);
  assert.equal(new Set(cookies).size, 1, 'one cookie'); assert.equal(count(h.ids.driver), 1, 'one stored session');
  assert.equal(await memberCookie(h.sql, h.ids.driver), cookies[0], 'later calls reuse it');
  const late = randomUUID(); await assert.rejects(memberCookie(h.sql, late), 'no such member: creation fails');
  seedMember(h.sql, {id: late, subject: 'sub-late', name: 'late', email: 'late@example.invalid'});
  assert.match(await memberCookie(h.sql, late), /^__Host-mt_session=/, 'the failure was not cached'); assert.equal(count(late), 1);
});
await t('the preview fixture swaps only the session cookie: the sign-in challenge and any other cookie are kept', async () => {
  const mine = sessionCookieName + '=MINE', theirs = sessionCookieName + '=THEIRS', challenge = '__Host-mt_challenge=id.secret';
  assert.equal(replaceSessionCookie(challenge + '; ' + theirs + '; other=1', mine), challenge + '; other=1; ' + mine, 'a fixture member replaces the session and keeps the rest');
  assert.equal(replaceSessionCookie(theirs, mine), mine);
  assert.equal(replaceSessionCookie(challenge + '; ' + theirs, null), challenge, 'an empty member removes the session and keeps the challenge');
  assert.equal(replaceSessionCookie(theirs, null), '', 'nothing left: no header');
  assert.equal(replaceSessionCookie(null, mine), mine); assert.equal(replaceSessionCookie(challenge, mine), challenge + '; ' + mine);
  assert.equal(replaceSessionCookie('x' + sessionCookieName + '=1; ' + challenge, null), 'x' + sessionCookieName + '=1; ' + challenge, 'a cookie that only ends in the name is not the session');
});
console.log('Passed', passed, 'sign-in gap groups.');
