// Identity switch: the built Worker identifies people by their session cookie only.
// No oai-authenticated-* header, alone or with anything else, can stand in for a session.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {seedMember, seedContact, sessionCookie, sessionCookieName} from '../session-fixture.mjs';

const root = process.env.MT_APP_ROOT || process.cwd();
const {default: worker} = await import(pathToFileURL(resolve(root, 'dist/server/index.js')));
const read = f => readFile(resolve(root, f), 'utf8');
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
for (const {tag} of JSON.parse(await read('drizzle/meta/_journal.json')).entries) sqlite.exec(await read('drizzle/' + tag + '.sql'));
function stmt(sql, values = []) {
  const exec = () => {
    const before = sqlite.prepare('SELECT total_changes() AS n').get().n;
    const results = sqlite.prepare(sql).all(...values);
    return {results, meta: {changes: sqlite.prepare('SELECT total_changes() AS n').get().n - before}};
  };
  return {bind: (...v) => stmt(sql, v), first: async () => sqlite.prepare(sql).get(...values) || null, all: async () => exec(), run: async () => exec(), exec};
}
const DB = {prepare: stmt, async batch(xs) {
  sqlite.exec('BEGIN');
  try { const r = xs.map(s => s.exec()); sqlite.exec('COMMIT'); return r; } catch (err) { sqlite.exec('ROLLBACK'); throw err; }
}};
const objects = new Map();
const BUCKET = {
  async put(k, v, options = {}) {
    if (options.onlyIf?.etagDoesNotMatch === '*' && objects.has(k)) return null;
    const value = Buffer.from(v);
    const obj = {size: value.length, etag: createHash('sha256').update(value).digest('hex'), customMetadata: options.customMetadata,
      body: value, arrayBuffer: async () => new Uint8Array(value).buffer, json: async () => JSON.parse(value.toString())};
    objects.set(k, obj); return obj;
  },
  async get(k) { return objects.get(k) || null; }, async head(k) { return objects.get(k) || null; }, async delete(k) { objects.delete(k); }
};

// People. Ids differ from subjects so that a header carrying either one proves nothing.
const people = {
  admin: {id: 'm-admin', subject: 'sub-admin', role: 'admin', email: 'admin@example.invalid'},
  driver: {id: 'm-driver', subject: 'sub-driver', role: 'driver', email: 'driver@example.invalid'},
  finance: {id: 'm-finance', subject: 'sub-finance', role: 'admin', email: 'finance@example.invalid'},
  gone: {id: 'm-gone', subject: 'sub-gone', role: 'driver', status: 'revoked', email: 'gone@example.invalid'},
};
for (const p of Object.values(people)) seedMember(sqlite, {...p, name: p.id});
seedContact(sqlite, people.admin.id, 'email', 'admin@example.invalid');
const env = {DB, BUCKET, FIELD_AUTH_SECRET: 'identity-switch-test-' + 'k'.repeat(30),
  REIMBURSEMENT_MEMBERS: JSON.stringify({[people.driver.id]: {personId: 'p-driver'}, [people.finance.id]: {personId: 'p-finance', finance: true}})};
const host = 'https://test.invalid';
const cookies = {};
for (const [k, p] of Object.entries(people)) cookies[k] = await sessionCookie(sqlite, p.id);

// Every oai-authenticated-* header the platform could send, including the name and its encoding.
const forging = who => ({
  'oai-authenticated-user-id': who.subject,
  'oai-authenticated-user-email': who.email,
  'oai-authenticated-user-full-name': 'M%C3%A9ndel',
  'oai-authenticated-user-full-name-encoding': 'percent-encoded-utf-8',
});
const forgeries = (who) => {
  const all = forging(who), list = Object.entries(all).map(([k, v]) => [k, {[k]: v}]);
  return [...list, ['all four', all],
    ['all four, subject = member id', {...all, 'oai-authenticated-user-id': who.id}]];
};
const strangers = ['sub-admin', 'm-admin', 'sub-finance', 'm-finance'];
const garbage = [sessionCookieName + '=not-a-session', sessionCookieName + '=' + 'A'.repeat(43), sessionCookieName + '=', 'other=' + 'A'.repeat(43)];
const call = (path, headers = {}, method = 'GET', body) => worker.fetch(new Request(host + path, {method, headers: {origin: host,
  ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)}), env);

// One receipt owned by somebody else, linked to person p-finance, which only a finance mapping may read.
const receiptId = crypto.randomUUID();
sqlite.prepare('INSERT INTO demo_workspace(id,version,payload) VALUES(1,1,?)').run(JSON.stringify({people: [{id: 'p-finance'}], shifts: [], tanks: [],
  expenses: [{id: 'claim-1', who: 'p-finance', receipt: {photos: [{id: receiptId}]}}]}));
await BUCKET.put('expense-receipt/claim-1/' + receiptId, Buffer.from([0xff, 0xd8, 0xff]), {customMetadata: {owner: 'sub-someone-else', linkedPerson: 'p-finance'}});

// route, who may use it with a session (admin-only routes need an admin), and what a good session gets.
const routes = [
  ['session', '/api/account/session', 'driver', r => r.status === 200],
  ['roster', '/api/field/roster', 'driver', r => r.status === 200],
  ['members', '/api/account/members', 'admin', r => r.status === 200],
  ['positions', '/api/account/positions', 'admin', r => r.status === 200],
  ['invites', '/api/invites', 'admin', r => r.status === 200],
  ['receipt', '/api/expense-receipt?claim=claim-1&id=' + receiptId, 'finance', r => r.status === 200],
  ['reimbursement', '/api/reimbursement-profile?person=p-driver', 'driver', r => r.status === 200],
  ['media profile', '/api/field/media/profile', 'driver', r => r.status === 200],
];
let checks = 0, failures = 0;
// Every group runs, so one failure does not hide the others.
const t = async (name, fn) => {
  try { await fn(); checks++; console.log('ok   ' + name); }
  catch (error) { failures++; console.log('FAIL ' + name + ' :: ' + String(error.message).split(String.fromCharCode(10))[0]); }
};

await t('a valid session succeeds on every route', async () => {
  for (const [name, path, who, good] of routes) {
    const r = await call(path, {cookie: cookies[who]});
    assert.ok(good(r), name + ' ' + r.status);
  }
  const me = await (await call('/api/account/session', {cookie: cookies.driver})).json();
  assert.equal(me.account.id, people.driver.id);
  assert.equal(me.account.subject, people.driver.subject, 'the stored subject, so receipt ownership does not change');
  assert.equal(me.account.status, 'active');
});

await t('with no session, each oai-authenticated-* header alone or together gives 401 on every route', async () => {
  for (const [name, path] of routes) {
    assert.equal((await call(path)).status, 401, name + ' without any header');
    for (const who of Object.values(people)) for (const [label, headers] of forgeries(who)) {
      const r = await call(path, headers);
      assert.equal(r.status, 401, name + ' with ' + label + ' of ' + who.id + ' got ' + r.status);
    }
  }
});

await t('forged headers plus an invalid cookie still give 401', async () => {
  for (const [name, path] of routes) for (const cookie of garbage) for (const who of [people.admin, people.finance]) for (const [label, headers] of forgeries(who)) {
    assert.equal((await call(path, {...headers, cookie})).status, 401, name + ' ' + cookie.slice(0, 24) + ' ' + label);
  }
});

await t('forged headers plus an expired session (absolute or idle) give 401', async () => {
  const now = Date.now(), day = 86400000;
  const absolute = await sessionCookie(sqlite, people.admin.id, {createdAt: now - 91 * day, lastUsedAt: now - day, expiresAt: now - day});
  const idle = await sessionCookie(sqlite, people.admin.id, {createdAt: now - 60 * day, lastUsedAt: now - 31 * day, expiresAt: now + 30 * day});
  for (const [name, path] of routes) for (const cookie of [absolute, idle]) for (const [label, headers] of forgeries(people.finance)) {
    assert.equal((await call(path, {...headers, cookie})).status, 401, name + ' ' + label);
  }
  // control: the same member with a fresh session is let in
  assert.equal((await call('/api/account/members', {cookie: cookies.admin})).status, 200);
});

await t("another member's headers beside a valid session never change who the caller is", async () => {
  for (const stranger of [people.admin, people.finance]) for (const [label, headers] of forgeries(stranger)) {
    const me = await (await call('/api/account/session', {...headers, cookie: cookies.driver})).json();
    assert.equal(me.account.id, people.driver.id, label);
    assert.equal(me.account.role, 'driver', label);
    for (const path of ['/api/account/members', '/api/account/positions', '/api/invites', '/api/expense-receipt?claim=claim-1&id=' + receiptId]) {
      assert.equal((await call(path, {...headers, cookie: cookies.driver})).status, 403, path + ' ' + label);
    }
  }
  // an admin without a finance mapping cannot borrow the finance person's mapping or subject
  for (const [label, headers] of forgeries(people.finance)) {
    assert.equal((await call('/api/expense-receipt?claim=claim-1&id=' + receiptId, {...headers, cookie: cookies.admin})).status, 404, label);
  }
  // a driver cannot borrow the finance person's reimbursement mapping
  for (const [label, headers] of forgeries(people.finance)) {
    const r = await call('/api/reimbursement-profile?person=p-finance', {...headers, cookie: cookies.driver});
    assert.deepEqual(await r.json(), {mode: 'practice', profile: null}, label);
  }
});

await t('the finance mapping is keyed by the session member id, and an admin without a mapping is refused', async () => {
  assert.equal((await call('/api/expense-receipt?claim=claim-1&id=' + receiptId, {cookie: cookies.finance})).status, 200);
  assert.equal((await call('/api/expense-receipt?claim=claim-1&id=' + receiptId, {cookie: cookies.admin})).status, 404);
  const own = await (await call('/api/reimbursement-profile?person=p-driver', {cookie: cookies.driver})).json();
  assert.equal(own.mode, 'linked');
  const media = await (await call('/api/field/media/profile', {cookie: cookies.driver})).json();
  assert.equal(media.mode, 'linked');
  const unlinked = await (await call('/api/reimbursement-profile?person=p-driver', {cookie: cookies.admin})).json();
  assert.equal(unlinked.mode, 'practice');
});

await t('a revoked member is refused at once, with the same cookie', async () => {
  const fresh = await sessionCookie(sqlite, people.gone.id);
  assert.equal((await call('/api/account/session', {cookie: fresh})).status, 401, 'revoked members cannot hold a live session');
  sqlite.prepare("UPDATE account_members SET status='active',role='driver' WHERE id=?").run(people.gone.id);
  assert.equal((await call('/api/account/session', {cookie: fresh})).status, 200);
  sqlite.prepare("UPDATE account_members SET status='revoked',role=NULL,position_id=NULL WHERE id=?").run(people.gone.id);
  for (const [name, path] of routes) assert.equal((await call(path, {cookie: fresh})).status, 401, name);
});

await t('the removed request route and the page routes ignore headers', async () => {
  assert.equal((await call('/api/account/request', {cookie: cookies.driver}, 'POST', {})).status, 404);
  for (const [label, headers] of forgeries(people.admin)) {
    const r = await call('/', headers);
    assert.equal(r.status, 200, 'sign-in page, not a redirect: ' + label);
    const p = await call('/practice', headers);
    assert.equal(p.status, 303, 'practice page needs an Admin session: ' + label);
  }
  assert.equal((await call('/', {cookie: cookies.admin})).status, 303);
});

await t('a person without a session gets 401 from invite preview and redeem', async () => {
  for (const path of ['/api/invites/preview', '/api/invites/redeem']) {
    for (const [label, headers] of forgeries(people.admin)) {
      assert.equal((await call(path, headers, 'POST', {token: 'A'.repeat(43), name: 'X'})).status, 401, path + ' ' + label);
    }
  }
});

if (failures) { console.log(failures + ' identity-switch group(s) failed, ' + checks + ' passed.'); process.exit(1); }
console.log('Passed ' + checks + ' identity-switch groups.');
