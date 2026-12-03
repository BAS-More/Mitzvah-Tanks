import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Worker from '../dist/server/index.js';

const sqlite = new DatabaseSync(':memory:');
const migrations = new URL('../drizzle/', import.meta.url);
const { entries } = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));

function transaction(fn) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

sqlite.exec('PRAGMA foreign_keys = ON');
transaction(() => {
  for (const { tag } of entries) {
    sqlite.exec(readFileSync(new URL(tag + '.sql', migrations), 'utf8'));
  }
});

const counters = sqlite.prepare('SELECT total_changes() AS changes, last_insert_rowid() AS lastId');

class PreviewStatement {
  constructor(sql, params = []) {
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new PreviewStatement(this.sql, params);
  }

  execute() {
    const started = performance.now();
    const before = counters.get();
    const results = sqlite.prepare(this.sql).all(...this.params);
    const after = counters.get();
    return { success: true, results, meta: {
      changes: after.changes - before.changes,
      last_row_id: after.lastId,
      duration: performance.now() - started
    } };
  }

  async first(column) {
    const row = sqlite.prepare(this.sql).get(...this.params);
    if (!row) return null;
    if (column === undefined) return row;
    if (!Object.hasOwn(row, column)) throw new Error('Unknown column: ' + column);
    return row[column];
  }

  async all() { return this.execute(); }
  async run() { return this.execute(); }

  async raw({ columnNames = false } = {}) {
    const stmt = sqlite.prepare(this.sql);
    stmt.setReturnArrays(true);
    const rows = stmt.all(...this.params);
    if (columnNames) rows.unshift(stmt.columns().map(column => column.name));
    return rows;
  }
}

const DB = {
  prepare: sql => new PreviewStatement(sql),
  async batch(statements) {
    return transaction(() => statements.map(stmt => stmt.execute()));
  },
  async exec(sql) {
    const started = performance.now();
    let count = 0;
    while (sql.trim()) {
      let stmt;
      try {
        stmt = sqlite.prepare(sql);
      } catch (error) {
        if (error.code === 'ERR_INVALID_ARG_VALUE' && error.message === 'The SQL query contains no statements.') break;
        throw error;
      }
      // Node builds differ on SQL with no statements: prepare() throws, or returns an already finalized statement.
      let source;
      try {
        source = stmt.sourceSQL;
      } catch (error) {
        if (error.code === 'ERR_INVALID_STATE' && error.message === 'statement has been finalized') break;
        throw error;
      }
      stmt.run();
      sql = sql.slice(source.length);
      count++;
    }
    return { count, duration: performance.now() - started };
  }
};

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const localAdmin = process.argv.includes('--local-admin-fixture');
const loopback = new Set(['127.0.0.1', '::1', 'localhost']);
const host = option('--host', localAdmin ? '127.0.0.1' : '0.0.0.0');
const port = Number(option('--port', process.env.PORT || 5173));
if (localAdmin && !loopback.has(host)) throw new Error('--local-admin-fixture requires a loopback host');
const env = { DB };

// --real-sign-in (only with --local-admin-fixture): the real sign-in routes work end to end, for tests.
// The Worker gets a random one-run auth secret and a fake email key. Its one outbound call, Resend's
// send, is answered here and never leaves the machine; the sent message is kept in memory and read back at
// GET /__preview/mail?to=<address> ({code}). A request with no x-preview-member header and no session is then
// anonymous (not the preview Admin), so a browser can sign in for real. The header still mints a session.
const realSignIn = process.argv.includes('--real-sign-in');
if (realSignIn && !localAdmin) throw new Error('--real-sign-in requires --local-admin-fixture');
const previewMail = [];
if (realSignIn) {
  Object.assign(env, {
    FIELD_AUTH_SECRET: randomBytes(33).toString('base64url'),
    FIELD_EMAIL_API_KEY: 'preview-' + randomBytes(16).toString('hex'),
    FIELD_EMAIL_FROM: 'Preview <preview@example.invalid>'
  });
  // A closed list: the Resend send is captured; every other outbound request (any host, string, URL or Request) throws.
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input instanceof URL ? input.href : input);
    const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url !== 'https://api.resend.com/emails' || method !== 'POST') throw new TypeError('The local preview blocks outbound requests');
    const sent = JSON.parse(init?.body ?? await input.text());
    previewMail.push({ to: String(sent.to?.[0] || '').toLowerCase(), code: /(?<!\d)(\d{6})(?!\d)/.exec(sent.text || '')?.[1] || '' });
    return new Response('{}', { status: 200 });
  };
}

// The local fixture only. It is the one place that turns the header x-preview-member into a session:
// the header names a member id, and the preview mints a real session cookie for that member and
// sends the request on with it. The Worker itself never reads the header. Without the fixture flag
// the header is left alone, so the Worker treats the request as anonymous.
//   x-preview-member: <id>   that member (a member who is not active gets no session: 401)
//   x-preview-member:        empty, anonymous
//   header absent            the local preview Admin, unless the request already carries a session cookie
// MT_PREVIEW_MEMBERS (JSON array) seeds more members: {id, name, email, role, positionId?, status?}.
const previewAdminId = '00000000-0000-4000-8000-000000000001';
const previewCookies = new Map();
let previewSession = async () => null;
let withSession = header => header;
if (localAdmin) {
  const { seedMember, sessionCookie, replaceSessionCookie } = await import('../qa-support/session-fixture.mjs');
  withSession = replaceSessionCookie;
  seedMember(sqlite, { id: previewAdminId, subject: 'local-preview-admin', name: 'Local preview admin', email: 'owner@example.invalid', role: 'admin' });
  for (const member of JSON.parse(process.env.MT_PREVIEW_MEMBERS || '[]')) seedMember(sqlite, member);
  previewSession = async id => {
    // A fixture session passes the extra check for 15 minutes; mint a new one before that runs out,
    // or when the Worker deleted it (a revocation or sign-out ends the member's sessions).
    const known = previewCookies.get(id);
    const stored = known?.cookie && sqlite.prepare('SELECT 1 FROM account_sessions WHERE token_hash=?')
      .get(createHash('sha256').update(known.cookie.split('=')[1]).digest('hex'));
    if (stored && Date.now() - known.at < 10 * 60 * 1000) return known.cookie;
    let cookie = null;
    try { cookie = await sessionCookie(sqlite, id); } catch { /* not a member: no session */ }
    previewCookies.set(id, { cookie, at: Date.now() });
    return cookie;
  };
}

// Public configuration only. Provider credentials never flow into a local fixture.
for (const key of ['FIELD_COMMUNITY_NAME','FIELD_TIME_ZONE','FIELD_CURRENCY','FIELD_LOCALE','FIELD_RETURN_CUTOFF','FIELD_VISITOR_ORIGIN']){
  if(process.env[key])env[key]=process.env[key];
}
const server = http.createServer(async (req, res) => {
  try {
    const headers = new Headers(req.headers);
    const origin = localAdmin
      ? 'http://' + req.headers.host
      : (headers.get('x-forwarded-proto') || 'http') + '://' + (headers.get('x-forwarded-host') || req.headers.host);

    if (localAdmin) {
      const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '');
      if (!loopback.has(hostname) || ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(name => headers.has(name))) {
        res.writeHead(403).end('The local Admin fixture requires a direct loopback connection.');
        return;
      }
      const asked = headers.get('x-preview-member');
      headers.delete('x-preview-member');
      if (realSignIn && new URL(req.url, origin).pathname === '/__preview/mail') {
        const wanted = (new URL(req.url, origin).searchParams.get('to') || '').toLowerCase();
        const found = previewMail.findLast(m => m.to === wanted);
        res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(found ? { code: found.code, count: previewMail.filter(m => m.to === wanted).length } : { error: 'none' }));
        return;
      }
      if (asked !== null || (!realSignIn && !/(^|;\s*)__Host-mt_session=/.test(headers.get('cookie') || ''))) {
        const cookie = asked === '' ? null : await previewSession(asked ?? previewAdminId);
        // Only the session cookie is replaced or removed: the sign-in challenge (and any other cookie) still reaches the Worker.
        const merged = withSession(headers.get('cookie'), cookie);
        if (merged) headers.set('cookie', merged); else headers.delete('cookie');
      }
    }

    const options = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      options.body = Buffer.concat(chunks);
    }
    const response = await Worker.fetch(new Request(new URL(req.url, origin), options), env);
    // Set-Cookie can repeat (session and challenge together), so it cannot go through Object.fromEntries.
    const out = {};
    for (const [name, value] of response.headers) if (name !== 'set-cookie') out[name] = value;
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(response.status, out);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(500).end('Preview error');
    console.error(error);
  }
});

server.listen(port, host, () => {
  console.log('Local preview listening on ' + host + ':' + server.address().port + (localAdmin ? ' (synthetic Admin enabled)' : ''));
});
