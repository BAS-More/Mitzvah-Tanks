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
const {default: worker, authMac} = await import(pathToFileURL(resolve(root, 'dist/server/index.js')));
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
      uploaded: new Date(), body: value, arrayBuffer: async () => new Uint8Array(value).buffer, json: async () => JSON.parse(value.toString())};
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
const pendingId = '00000000-0000-4000-8000-000000000001';
seedMember(sqlite, {id: pendingId, subject: 'sub-pending', name: 'm-pending', status: 'pending', email: 'pending@example.invalid'});
seedMember(sqlite, {id: 'm-signer', subject: 'sub-signer', name: 'm-signer', role: 'driver', email: 'signer@example.invalid'});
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
sqlite.prepare('INSERT INTO demo_workspace(id,version,payload) VALUES(1,1,?)').run(JSON.stringify({people: [{id: 'p-finance'}, {id: 'p-driver', name: 'Driver', role: 'driver'}], shifts: [], tanks: [],
  handovers: [{id: 'h-1', phase: 'released', to: 'p-driver', tank: 't1'}],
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

// Cross-origin writes. A valid session is not enough: a page on another site can make a browser send the
// cookie, so every cookie-authenticated write must also refuse a foreign Origin or Sec-Fetch-Site: cross-site.
// Each row: three cross-origin attempts must give 403 and change nothing (database rows and stored objects),
// then the same request from the same origin must be accepted, so the origin is what was refused.
// Every session column but last_used_at: reading a session may refresh that one (at most hourly), but a refused write must leave
// the extra check (checked_at, checked_fallback) and the way the session signed in (signed_in_kind) exactly as they were.
const world = () => {
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
  const rows = Object.fromEntries(tables.map(n => [n, sqlite.prepare(n === 'account_sessions'
    ? 'SELECT id,token_hash,member_id,created_at,expires_at,checked_at,checked_fallback,signed_in_kind FROM account_sessions ORDER BY id' : 'SELECT * FROM "' + n + '"').all()]));
  return JSON.stringify({rows, objects: [...objects].map(([k, v]) => [k, v.etag]).sort()});
};
const asJson = o => ({headers: {'content-type': 'application/json'}, body: JSON.stringify(o)});
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]);
const mp4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]);
const sha = b => createHash('sha256').update(b).digest('hex');
const workspace = async () => (await (await call('/api/demo', {cookie: cookies.admin})).json());
const fromCall = (path, who, method, body) => call(path, {cookie: cookies[who]}, method, body);
const mediaId = crypto.randomUUID(), mediaBytes = Buffer.concat([jpeg, Buffer.alloc(26)]);
let serial = 0;
const refused = r => r.status === 403 || r.status === 401;
const reached = async (r, why) => { const j = await r.json(); assert.notEqual(j.error, 'origin_mismatch', why); assert.ok(!refused(r) || j.error === 'forbidden', why + ' ' + r.status + ' ' + JSON.stringify(j)); return j; };
// A browser that holds a verified invite challenge, so the request gets past the 401 for having none.
const proof = async () => {
  const made = await (await fromCall('/api/invites', 'admin', 'POST', {email: 'prf' + (++serial) + '@example.invalid', name: 'Crew', role: 'driver'})).json();
  const id = crypto.randomUUID(), secret = 'S'.repeat(43), now = Date.now();
  sqlite.prepare("INSERT INTO account_challenges(id,purpose,contact_kind,contact_mac,invite_id,browser_mac,code_mac,created_at,expires_at,verified_at,deliver) VALUES(?,'invite','email',?,?,?,?,?,?,?,1)")
    .run(id, 'c', made.invite.id, await authMac(env, 'browser', secret), 'k', now, now + 600000, now);
  return cookies.driver + '; __Host-mt_challenge=' + id + '.' + secret;
};
const rowsToCover = [
  {name: 'members PATCH', who: 'admin', make: () => ({method: 'PATCH', path: '/api/account/members', ...asJson({id: pendingId, version: sqlite.prepare('SELECT version FROM account_members WHERE id=?').get(pendingId).version, status: 'active', role: 'driver'})}),
    ok: r => assert.equal(r.status, 200)},
  {name: 'positions POST', who: 'admin', make: () => ({method: 'POST', path: '/api/account/positions', ...asJson({name: 'Cross Origin Test', baseRole: 'driver'})}),
    ok: r => assert.equal(r.status, 201)},
  {name: 'positions PATCH', who: 'admin', make: () => {
    const p = sqlite.prepare("SELECT id,version FROM account_positions WHERE name_key='cross origin test'").get();
    return {method: 'PATCH', path: '/api/account/positions/' + p.id, ...asJson({name: 'Cross Origin Renamed', version: p.version})}; },
    ok: r => assert.equal(r.status, 200)},
  {name: 'invites POST', who: 'admin', make: () => ({method: 'POST', path: '/api/invites', ...asJson({email: 'crew' + (++serial) + '@example.invalid', name: 'Crew', role: 'driver'})}),
    ok: r => assert.equal(r.status, 201)},
  {name: 'invites revoke', who: 'admin', make: async () => {
    const rr = await fromCall('/api/invites', 'admin', 'POST', {email: 'rev' + (++serial) + '@example.invalid', name: 'Crew', role: 'driver'}); const made = await rr.json(); if (!made.invite) throw new Error('setup ' + rr.status + JSON.stringify(made));
    return {method: 'POST', path: '/api/invites/' + made.invite.id + '/revoke'}; },
    ok: async r => { assert.equal(r.status, 200); assert.equal((await r.json()).invite.status, 'revoked'); }},
  {name: 'invites preview', who: 'driver', make: async () => ({cookie: await proof(), method: 'POST', path: '/api/invites/preview', ...asJson({token: 'A'.repeat(43), name: 'X'})}),
    ok: async r => { assert.equal(r.status, 404); assert.equal((await r.json()).error, 'invalid_invite'); }},
  {name: 'invites redeem', who: 'driver', make: async () => ({cookie: await proof(), method: 'POST', path: '/api/invites/redeem', ...asJson({token: 'A'.repeat(43), name: 'X'})}),
    ok: async r => { assert.equal(r.status, 404); assert.equal((await r.json()).error, 'invalid_invite'); }},
  {name: 'reimbursement PUT', who: 'driver', make: async () => {
    const head = await BUCKET.get('private-repayments/p-driver/current');
    return {method: 'PUT', path: '/api/reimbursement-profile?person=p-driver', ...asJson({method: 'cash', instructions: 'Pay cash', expectedRef: head ? (await head.json()).profileRef : ''})}; },
    ok: r => assert.equal(r.status, 200)},
  {name: 'field media profile PUT', who: 'driver', make: async () => {
    const head = await BUCKET.get('private-repayments/p-driver/current');
    return {method: 'PUT', path: '/api/field/media/profile', ...asJson({method: 'cash', instructions: 'Pay cash again', expectedRef: head ? (await head.json()).profileRef : ''})}; },
    ok: r => assert.equal(r.status, 200)},
  {name: 'expense receipt POST', who: 'finance', make: async () => {
    const ws = await workspace(), n = ++serial, form = new FormData(), amount = 12.5;
    form.set('attempt', crypto.randomUUID()); form.set('version', String(ws.version)); form.set('existing', 'no');
    form.set('claim', JSON.stringify({id: 'claim-x' + n, who: 'p-finance', amount, status: 'Receipt submitted', receipt: {amount, merchant: 'Shop'}}));
    form.append('photo', new File([jpeg], 'r.jpg', {type: 'image/jpeg'}));
    return {method: 'POST', path: '/api/expense-receipt', body: form}; },
    ok: r => assert.equal(r.status, 200)},
  {name: 'SOS POST', who: 'admin', make: () => ({method: 'POST', path: '/api/sos', ...asJson({id: 'sos-' + (++serial), reporter: 'p-driver', description: 'help', place: 'road', shift: ''})}),
    ok: r => assert.equal(r.status, 200)},
  {name: 'handover video POST', who: 'admin', make: () => {
    const form = new FormData();
    form.set('action', 'upload'); form.set('attempt', crypto.randomUUID()); form.set('handover', 'h-1');
    form.set('video', new File([mp4], 'w.mp4', {type: 'video/mp4'}));
    return {method: 'POST', path: '/api/handover-video', body: form}; },
    ok: r => assert.equal(r.status, 200)},
  {name: 'demo PUT', who: 'admin', make: async () => ({method: 'PUT', path: '/api/demo', ...asJson(await workspace())}),
    ok: r => assert.equal(r.status, 200)},
  {name: 'sign-out', who: 'driver', make: async () => ({method: 'POST', path: '/api/auth/sign-out', cookie: await sessionCookie(sqlite, people.driver.id)}),
    ok: async (r, spec) => { assert.equal(r.status, 200); assert.equal((await call('/api/account/session', {cookie: spec.cookie})).status, 401); }},
  {name: 'sign-out-everywhere', who: 'driver', make: async () => { await sessionCookie(sqlite, 'm-signer'); return {method: 'POST', path: '/api/auth/sign-out-everywhere', cookie: await sessionCookie(sqlite, 'm-signer')}; },
    ok: async r => { assert.equal(r.status, 200); assert.equal(sqlite.prepare('SELECT count(*) n FROM account_sessions WHERE member_id=?').get('m-signer').n, 0); }},
  {name: 'field entry (unknown section)', who: 'driver', make: () => ({method: 'POST', path: '/api/field/nosuch', ...asJson({})}),
    ok: async r => { assert.equal(r.status, 404); assert.equal((await r.json()).error, 'not_found'); }},
  {name: 'field roster POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/roster', ...asJson({})}),
    ok: async r => { await reached(r, 'roster'); assert.equal(r.status, 400); }},
  {name: 'field fleet POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/fleet', ...asJson({})}),
    ok: async r => { await reached(r, 'fleet'); assert.equal(r.status, 400); }},
  {name: 'field custody POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/custody/receive', ...asJson({})}),
    ok: async r => { await reached(r, 'custody'); assert.equal(r.status, 400); }},
  {name: 'field status POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/status/shift-1', ...asJson({})}),
    ok: async r => { await reached(r, 'status'); assert.ok(r.status >= 400 && r.status < 500 && r.status !== 403 && r.status !== 401, 'status ' + r.status); }},
  {name: 'field whatsapp POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/whatsapp', ...asJson({action: 'stop'})}),
    ok: async r => { assert.equal(r.status, 200); assert.equal((await r.json()).stopped, true); }},
  {name: 'field outreach POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/outreach', ...asJson({})}),
    ok: async r => { assert.equal(r.status, 400); assert.equal((await r.json()).error, 'invalid_outreach_request'); }},
  {name: 'field media start POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/media', ...asJson({id: mediaId, kind: 'licence', mime: 'image/jpeg', bytes: mediaBytes.length, sha256: sha(mediaBytes)})}),
    ok: r => assert.equal(r.status, 200)},
  {name: 'field media upload PUT', who: 'driver', make: () => ({method: 'PUT', path: '/api/field/media/' + mediaId + '/parts/0', body: mediaBytes,
      headers: {'content-type': 'application/octet-stream', 'x-chunk-sha256': sha(mediaBytes)}}),
    ok: r => assert.equal(r.status, 200)},
  {name: 'field media complete POST', who: 'driver', make: () => ({method: 'POST', path: '/api/field/media/' + mediaId + '/complete', ...asJson({})}),
    ok: r => assert.equal(r.status, 200)},
];
const crossVariants = [['foreign Origin', {origin: 'https://elsewhere.test'}], ['Sec-Fetch-Site: cross-site', {origin: undefined, 'sec-fetch-site': 'cross-site'}], ['Origin: null', {origin: 'null'}]];
const send = (row, spec, extra) => {
  const headers = {cookie: spec.cookie ?? cookies[row.who], ...(spec.headers || {}), ...extra};
  for (const k of Object.keys(headers)) if (headers[k] === undefined) delete headers[k];
  return worker.fetch(new Request(host + spec.path, {method: spec.method, headers, body: spec.body}), env);
};
await t('every cookie-authenticated write refuses a cross-origin request and changes nothing, and accepts the same request from the same origin', async () => {
  const problems = [];
  for (const row of rowsToCover) {
    try {
      for (const [label, extra] of crossVariants) {
        const spec = await row.make(), before = world();
        const res = await send(row, spec, extra), body = await res.json().catch(() => ({}));
        assert.equal(res.status, 403, label + ' gave ' + res.status + ' ' + JSON.stringify(body));
        assert.equal(body.error, row.refusal || 'origin_mismatch', label);
        assert.equal(world(), before, label + ' changed stored data');
      }
      const spec = await row.make();
      await row.ok(await send(row, spec, {origin: host}), spec);
    } catch (error) { problems.push(row.name + ': ' + String(error.message).replace(/\s+/g, ' ').slice(0, 260)); }
  }
  assert.equal(problems.length, 0, problems.join(' | '));
});

if (failures) { console.log(failures + ' identity-switch group(s) failed, ' + checks + ' passed.'); process.exit(1); }
console.log('Passed ' + checks + ' identity-switch groups.');
