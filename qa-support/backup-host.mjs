// A site for the backup suites: the built Worker, every migration in node:sqlite, and an R2-like bucket (list, ranges, metadata).
import {readFileSync as read, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
export const W = await import('../dist/server/index.js');
export function makeSite(env = {}) {
  const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON');
  for (const f of readdirSync('drizzle').filter(x => x.endsWith('.sql')).sort()) sql.exec(read('drizzle/' + f, 'utf8'));
  let tick = 0; const objects = new Map(), site = {sql, objects, n: (q, ...a) => sql.prepare(q).get(...a)?.n};
  const stmt = (q, v = []) => { const run = () => ({results: sql.prepare(q).all(...v), success: true, meta: {}});
    return {bind: (...a) => stmt(q, a), execute: run, all: async () => run(), run: async () => run(), first: async () => sql.prepare(q).get(...v) ?? null}; };
  const DB = {prepare: q => { site.statements = (site.statements || 0) + 1; return stmt(q); }, async batch(items) { await site.beforeBatch?.(); sql.exec('BEGIN'); try { const r = items.map(i => i.execute()); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; } }};
  const view = (key, o, bytes) => ({key, size: o.bytes.length, etag: o.etag, uploaded: new Date(o.at), httpMetadata: o.http, customMetadata: o.custom,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), json: async () => JSON.parse(bytes.toString())});
  const BUCKET = {
    // Like R2: onlyIf that does not hold gives null, and a wrong sha256 is refused.
    async put(k, v, o = {}) { if (o.onlyIf?.etagDoesNotMatch === '*' && objects.has(k)) return null; const bytes = Buffer.from(v instanceof ReadableStream ? await new Response(v).arrayBuffer() : v); if (o.sha256 && createHash('sha256').update(bytes).digest('hex') !== o.sha256) throw Error('sha256'); objects.set(k, {at: ++tick, bytes, etag: createHash('md5').update(bytes).digest('hex'), http: o.httpMetadata || {}, custom: o.customMetadata || {}}); return view(k, objects.get(k), bytes); },
    async get(k, o = {}) { const x = objects.get(k); if (!x) return null; if (o.onlyIf?.etagMatches && o.onlyIf.etagMatches !== x.etag) return {key: k, etag: x.etag, size: x.bytes.length};
      return view(k, x, o.range ? x.bytes.subarray(o.range.offset, o.range.offset + o.range.length) : x.bytes); },
    async head(k) { const x = objects.get(k); return x ? view(k, x, x.bytes) : null; }, async delete(k) { objects.delete(k); },
    // Two to a page, so the Worker must follow the cursor.
    async list({cursor, startAfter, limit = 1000} = {}) { site.lists = (site.lists || 0) + 1; const keys = [...objects.keys()].sort(), at = cursor || startAfter ? keys.filter(k => k <= (cursor || startAfter)).length : 0, page = keys.slice(at, at + Math.min(limit, site.page || 2)), truncated = at + page.length < keys.length;
      return {objects: page.map(k => view(k, objects.get(k), objects.get(k).bytes)), truncated, cursor: truncated ? page.at(-1) : undefined}; }
  };
  site.env = {DB, BUCKET, FIELD_AUTH_SECRET: 'backup-test-secret-'.padEnd(44, 'b'), ...env};
  site.fetch = (path, init) => W.default.fetch(new Request('https://mitzvah.test' + path, init), site.env, {waitUntil() {}});
  return site;
}
// Made-up records: members, a contact, a shift with a driver (its trigger writes a reminder), an event history, sign-in rows, files.
export function fill(site, big = 9 * 1024 * 1024) {
  const run = (q, ...a) => site.sql.prepare(q).run(...a);
  for (const [id, role] of [['m1', 'admin'], ['m2', 'driver']]) {
    run("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)", id, 'sub-' + id, 'Sample "' + id + '" שלום 🚐\n2', id + '@example.invalid', role);
    run('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)', id, 'email', id + '@example.invalid', 1764800000000, 1764800000000);
  }
  run("INSERT INTO field_media(id,kind,owner_id,mime,bytes,sha256,created_at,completed_at) VALUES('v1','licence','m2','image/jpeg',5,?,'2026-12-03T00:00:00Z','2026-12-03T00:00:04Z')", 'a'.repeat(64));
  run("INSERT INTO account_sessions(id,member_id,token_hash,created_at,last_used_at,expires_at) VALUES('s1','m1','" + 'f'.repeat(64) + "',1,1,9999999999999)");
  const put = (k, v, o) => site.env.BUCKET.put(k, v, o);
  return Promise.all([put('a/empty', Buffer.alloc(0)), put('a/שלום note', Buffer.from('hello'), {httpMetadata: {contentType: 'text/plain'}, customMetadata: {owner: 'm1'}}),
    put('video/big', Buffer.alloc(big, 'xyz'), {httpMetadata: {contentType: 'video/mp4'}, customMetadata: {sha256: 'q'}}), put('z/last', Buffer.from([0, 255, 1]))]);
}
