// Test-only host for the browser end-to-end test of replacing a lost Admin contact.
// The built Worker (dist/server/index.js), an in-memory SQLite database with every migration, invented Admins,
// and two test-only stand-ins: the email provider (every outbound request is kept in memory and never leaves this
// machine) and the clock. Date.now() is a number the test moves, the way the Node suites move it, so "24 hours later"
// takes no waiting. Nothing here is a real contact, key or token.
//
// Control routes (loopback only, answered here, never by the Worker):
//   GET  /__test/mail?to=<address>        {code, count} for the newest single email to that address
//   GET  /__test/notices                  every batch (notice) sent so far: [{to: [...], text}]
//   GET  /__test/claim-code               what the WhatsApp relay would be given next: {phone, code} or {}
//   POST /__test/clock?add=<ms>|set=<ms>  moves the clock; answers {now}
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {seedMember, seedContact} from '../session-fixture.mjs';

const root = process.env.MT_APP_ROOT || process.cwd();
const read = path => readFile(resolve(root, path), 'utf8');
const W = await import(pathToFileURL(resolve(root, 'dist/server/index.js')));
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const {tag} of JSON.parse(await read('drizzle/meta/_journal.json')).entries) db.exec(await read('drizzle/' + tag + '.sql'));

function statement(sql, values = []) {
  const execute = () => ({results: db.prepare(sql).all(...values), success: true, meta: {}});
  return {q: sql, bind: (...args) => statement(sql, args), execute, all: async () => execute(), run: async () => execute(), first: async () => db.prepare(sql).get(...values) ?? null};
}
const DB = {prepare: q => statement(q), async batch(items) {
  db.exec('BEGIN');
  try { const out = items.map(i => i.execute()); db.exec('COMMIT'); return out; } catch (error) { db.exec('ROLLBACK'); throw error; }
}};
const MIN = 60_000, DAY = 24 * 60 * MIN;
let clock = Math.floor(Date.now() / DAY) * DAY + 2 * 60 * MIN;   // a round start: 02:00 UTC
Date.now = () => clock;

const env = {DB, FIELD_AUTH_SECRET: 'e2e-secret-'.padEnd(44, 's'), FIELD_EMAIL_API_KEY: 'fake-'.padEnd(20, 'k'), FIELD_EMAIL_FROM: 'Test <test@example.invalid>',
  FIELD_AUTH_ENABLE_WHATSAPP: 'true', FIELD_AUTH_RELAY_TOKEN: 'relay-'.padEnd(44, 'q'), FIELD_JOBS_TOKEN: 'jobs-'.padEnd(44, 'j')};
db.exec("INSERT INTO field_wa_heartbeat(singleton,state,engine,seen_at,codes) VALUES(1,'paired','GOWS',99999999999,1)");
db.exec("INSERT INTO account_positions(id,name,name_key,base_role,builtin) VALUES('admin','Admin','admin','admin',1),('driver','Driver','driver','driver',1)");
for (const [key, name, role, contacts] of [
  ['ava', 'Ava Cohen', 'admin', {email: 'ava@example.com', phone: '61400000001'}],
  ['ben', 'Ben Levi', 'admin', {email: 'ben@example.com', phone: '61400000002'}],
  ['cid', 'Cid Katz', 'admin', {email: 'cid@example.com', phone: '61400000003'}],
  ['dan', 'Dan Stern', 'driver', {email: 'dan@example.com'}]
]) {
  const id = randomUUID();
  seedMember(db, {id, subject: 'member:' + id, name, email: contacts.email, role});
  for (const [kind, value] of Object.entries(contacts)) seedContact(db, id, kind, value, clock - DAY);
}

// The email provider: a single message is a code; an array is a notice (Resend's batch endpoint).
const mail = [], notices = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (Array.isArray(body)) notices.push(...body.map(m => ({to: m.to, text: m.text})));
  else mail.push({to: String(body.to?.[0] || '').toLowerCase(), code: /(?<!\d)(\d{6})(?!\d)/.exec(body.text || '')?.[1] || ''});
  return new Response('{}', {status: 200});
};

const json = (res, status, body) => res.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
const server = http.createServer(async (req, res) => {
  const host = '127.0.0.1:' + server.address().port, origin = 'http://' + host, url = new URL(req.url, origin);
  if (req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1' || Object.keys(req.headers).some(k => k === 'forwarded' || k.startsWith('x-forwarded-')) ||
    (req.headers.origin && req.headers.origin !== origin)) return res.writeHead(403).end();
  try {
    if (url.pathname === '/__test/mail') {
      const to = (url.searchParams.get('to') || '').toLowerCase(), mine = mail.filter(m => m.to === to);
      return json(res, mine.length ? 200 : 404, mine.length ? {code: mine.at(-1).code, count: mine.length} : {error: 'none'});
    }
    if (url.pathname === '/__test/notices') return json(res, 200, notices);
    if (url.pathname === '/__test/claim-code') return json(res, 200, (await W.authClaimCode(env, clock)) || {});
    if (url.pathname === '/__test/clock') {
      if (url.searchParams.has('add')) clock += Number(url.searchParams.get('add'));
      if (url.searchParams.has('set')) clock = Number(url.searchParams.get('set'));
      return json(res, 200, {now: clock});
    }
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const pending = [];
    const response = await W.default.fetch(new Request(origin + req.url, {method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined}), env, {waitUntil: p => pending.push(p)});
    const out = {};
    for (const [name, value] of response.headers) if (name !== 'set-cookie') out[name] = value;
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    const bytes = Buffer.from(await response.arrayBuffer());
    await Promise.all(pending);
    res.writeHead(response.status, out).end(bytes);
  } catch (error) { console.error(error); res.writeHead(500).end(); }
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({origin: 'http://127.0.0.1:' + server.address().port, now: clock})));
