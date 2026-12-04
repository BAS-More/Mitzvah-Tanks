// Encrypted export and restore, through the built Worker (npm run build first).
import assert from 'node:assert/strict';
import {createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, constants} from 'node:crypto';
import {makeSite, fill} from '../backup-host.mjs';
const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength: 3072});
const PUB = publicKey.export({type: 'spki', format: 'der'}).toString('base64'), TOKEN = 'backup-token-'.padEnd(40, 't'), RESTORE = 'restore-token-'.padEnd(40, 'r');
const source = (extra = {}) => makeSite({FIELD_BACKUP_TOKEN: TOKEN, FIELD_BACKUP_PUBLIC_KEY: PUB, ...extra});
// Every stored object in a chunk: one chunk may hold many, and a large one is cut into parts.
const parts = chunks => chunks.filter(c => c.kind === 'objects').flatMap(c => { let at = 0; return c.items.map(x => ({...x, body: c.body.subarray(at, at += x.length)})); });
const post = (s, path, token, body, headers = {}) => s.fetch(path, {method: 'POST', headers: {...(token ? {Authorization: 'Bearer ' + token} : {}), 'Content-Type': 'application/json', ...headers}, body: body instanceof Uint8Array ? body : JSON.stringify(body)});
const open = (bytes, run, index) => {
  const key = privateDecrypt({key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256'}, bytes.subarray(0, 384));
  const d = createDecipheriv('aes-256-gcm', key, bytes.subarray(384, 396)); d.setAAD(Buffer.from('mtb1|' + run + '|' + index)); d.setAuthTag(bytes.subarray(-16));
  const plain = Buffer.concat([d.update(bytes.subarray(396, -16)), d.final()]), n = plain.readUInt32BE(0);
  return {...JSON.parse(plain.subarray(4, 4 + n)), body: plain.subarray(4 + n)};
};
const target = (extra = {}) => makeSite({FIELD_RESTORE_TOKEN: RESTORE, ...extra});
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64');
const putObject = (s, meta, body) => post(s, '/api/v1/restore/object', RESTORE, new Uint8Array(body), {'Content-Type': 'application/octet-stream', 'X-Restore-Object': b64(meta)});
async function exportAll(s, each = () => {}) {
  const raw = [], chunks = []; let cursor;
  for (let i = 0; i < 100; i++) {
    const r = await post(s, '/api/v1/backup', TOKEN, cursor ? {cursor} : {}); if (r.status !== 200) return {status: r.status, error: (await r.json()).error};
    const bytes = Buffer.from(await r.arrayBuffer()), run = r.headers.get('x-backup-run'); assert.equal(r.headers.get('x-backup-index'), String(i)); assert.match(r.headers.get('cache-control'), /no-store/);
    raw.push(bytes); chunks.push(open(bytes, run, i)); cursor = r.headers.get('x-backup-next'); if (!cursor) return {status: 200, raw, chunks}; await each(i, s);
  }
  throw Error('never ended');
}
let passed = 0; const t = async (name, fn) => { try { await fn(); passed++; } catch (e) { e.message = '[' + name + '] ' + e.message; throw e; } };
const closed = async (r, status) => { assert.equal(r.status, status); assert.deepEqual(Object.keys(await r.json()), ['error']); };

await t('export is refused without the exact token, with a short or reused token, or a bad key', async () => {
  const s = source(); await fill(s, 10);
  await closed(await post(s, '/api/v1/backup', null, {}), 403); await closed(await post(s, '/api/v1/backup', TOKEN + 'x', {}), 403);
  await closed(await s.fetch('/api/v1/backup', {headers: {Authorization: 'Bearer ' + TOKEN}}), 405);
  await closed(await post(source({FIELD_BACKUP_TOKEN: 'short'}), '/api/v1/backup', 'short', {}), 403);
  await closed(await post(source({FIELD_JOBS_TOKEN: TOKEN}), '/api/v1/backup', TOKEN, {}), 403);
  await closed(await post(makeSite(), '/api/v1/backup', 'undefined', {}), 403);
  for (const key of [undefined, 'zz', PUB.slice(0, 80), generateKeyPairSync('rsa', {modulusLength: 1024}).publicKey.export({type: 'spki', format: 'der'}).toString('base64')]) await closed(await post(source({FIELD_BACKUP_PUBLIC_KEY: key}), '/api/v1/backup', TOKEN, {}), 503);
  for (const cursor of ['x', 'v1.' + 'A'.repeat(16) + '.' + 'A'.repeat(40), 5]) await closed(await post(s, '/api/v1/backup', TOKEN, {cursor}), 400);
});
await t('the export holds every row and file, encrypted, and leaves sign-in state out', async () => {
  const s = source(); await fill(s); const out = await exportAll(s); assert.equal(out.status, 200);
  const [db] = out.chunks; assert.equal(db.kind, 'database'); const data = JSON.parse(db.body);
  assert.equal(data.tables.account_members.rows.length, 2); for (const x of ['account_sessions', 'account_challenges', 'account_code_jobs', 'account_send_counts', 'account_recoveries']) assert.equal(x in data.tables, false, x);
  const all = s.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(x => x.name); assert.equal(Object.keys(data.tables).length, all.length - 5);
  assert.deepEqual(data.tables.account_members.rows.map(r => Object.fromEntries(r.map((v, i) => [data.tables.account_members.columns[i], v]))), s.sql.prepare('SELECT * FROM account_members ORDER BY rowid').all().map(r => ({...r})));
  const files = {}; for (const c of parts(out.chunks)) { assert.equal(c.offset, (files[c.key] || Buffer.alloc(0)).length); files[c.key] = Buffer.concat([files[c.key] || Buffer.alloc(0), c.body]); }
  assert.deepEqual(Object.keys(files), [...s.objects.keys()].sort()); for (const [k, o] of s.objects) assert.ok(files[k].equals(o.bytes), k);
  const note = parts(out.chunks).find(c => c.key === 'a/שלום note'); assert.deepEqual([note.httpMetadata, note.customMetadata], [{contentType: 'text/plain'}, {owner: 'm1'}]);
  assert.equal(out.chunks.at(-1).kind, 'end'); assert.equal(out.chunks.at(-1).objects, 4);
  const cipher = Buffer.concat(out.raw).toString('latin1'); for (const secret of ['m1@example.invalid', 'account_members', 'hello', TOKEN]) assert.ok(!cipher.includes(secret), secret);
});
await t('a file replaced or removed while it runs stops the export', async () => {
  for (const change of [s => s.env.BUCKET.put('z/last', 'changed'), s => s.env.BUCKET.put('z/last', s.objects.get('z/last').bytes), s => s.env.BUCKET.delete('z/last'), s => s.env.BUCKET.put('a/empty', 'x')]) for (const when of [0, 1]) {
    const s = source(); await fill(s); const out = await exportAll(s, (i, x) => i === when ? change(x) : null); assert.deepEqual(out, {status: 409, error: 'changed'});
  }
  const s = source(); await fill(s, 10); let done = false; s.beforeBatch = async () => { if (!done) { done = true; await s.env.BUCKET.put('zz/mid', 'x'); } }; assert.equal((await exportAll(s)).status, 409, 'during the database read');
});
await t('a file added while it runs does not stop the export and is left for the next one', async () => {
  for (const when of [0, 1]) for (const key of ['a/new', 'zz/new']) { const s = source(); await fill(s); const out = await exportAll(s, (i, x) => i === when ? x.env.BUCKET.put(key, 'x') : null);
    assert.equal(out.status, 200); assert.ok(!parts(out.chunks).some(c => c.key === key)); assert.equal(out.chunks.at(-1).objects, 4); assert.equal(new Set(parts(out.chunks).map(c => c.key)).size, 4); }
});
await t('a large file removed or replaced part way stops the export at once; one added before it does not', async () => {
  const at = async (s, change) => { let n = 0; const out = await exportAll(s, (i, x) => { if (i === 1) { n++; return change(x); } }); assert.equal(n, 1); return out; };
  const site = async () => { const s = source(); await fill(s); s.page = 1000; await s.env.BUCKET.put('video/c', Buffer.alloc(8 * 1024 * 1024)); return s; };
  assert.equal((await at(await site(), x => x.env.BUCKET.delete('video/big'))).error, 'changed');
  assert.equal((await at(await site(), x => x.env.BUCKET.put('video/big', 'small'))).error, 'changed');
  const s = await site(), out = await at(s, x => x.env.BUCKET.put('video/aa', 'new')); assert.equal(out.status, 200); assert.equal(out.chunks.at(-1).objects, 5);
  const big = parts(out.chunks).filter(c => c.key === 'video/big'); assert.ok(Buffer.concat(big.map(c => c.body)).equals(s.objects.get('video/big').bytes));
});
await t('many small files share a chunk, and the list of files is not read in full for each one', async () => {
  const s = source(); await fill(s, 10); for (let i = 0; i < 200; i++) await s.env.BUCKET.put('m/' + i, 'part ' + i);
  s.page = 1000; s.lists = 0; const out = await exportAll(s); assert.equal(out.status, 200); assert.equal(parts(out.chunks).length, 204); assert.ok(out.chunks.length <= 12, String(out.chunks.length)); assert.ok(s.lists <= 16, String(s.lists));
  for (const c of out.chunks) if (c.kind === 'objects') assert.ok(c.items.length <= 30);
});
await t('one call stays under 50 database statements, and the key in use is named', async () => {
  const s = source(); await fill(s, 10); s.statements = 0; const r = await post(s, '/api/v1/backup', TOKEN, {}); assert.equal(r.status, 200); assert.ok(s.statements < 50, String(s.statements));
  assert.equal(r.headers.get('x-backup-key'), createHash('sha256').update(Buffer.from(PUB, 'base64')).digest('hex'));
  const b = target(); b.statements = 0; assert.equal((await putObject(b, {key: 'k'}, Buffer.from('v'))).status, 200); assert.ok(b.statements < 10, String(b.statements));
});

async function restoreAll(s, chunks) {
  const files = new Map(); for (const c of parts(chunks)) { const f = files.get(c.key) || {meta: {key: c.key, httpMetadata: c.httpMetadata, customMetadata: c.customMetadata}, parts: []}; f.parts.push(c.body); files.set(c.key, f); }
  for (const f of files.values()) { const body = Buffer.concat(f.parts), r = await putObject(s, f.meta, body); assert.equal(r.status, 200); assert.equal((await r.json()).sha256, createHash('sha256').update(body).digest('hex')); }
  return post(s, '/api/v1/restore/database', RESTORE, {...JSON.parse(chunks[0].body), objects: [...files.values()].map(f => [f.meta.key, Buffer.concat(f.parts).length])});
}
await t('restore into an empty site brings back every row and file, adds nothing, keeps the triggers, then closes', async () => {
  const a = source(); await fill(a);
  a.sql.exec("INSERT INTO field_reminders(shift_id,recipient_id,kind) SELECT 'none','m2','pickup' WHERE 0");
  const out = await exportAll(a), b = target(); const r = await restoreAll(b, out.chunks); assert.equal(r.status, 200, await r.clone().text()); const reply = await r.json();
  for (const name of Object.keys(JSON.parse(out.chunks[0].body).tables)) {
    const rows = x => x.sql.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all().map(v => ({...v})); assert.deepEqual(rows(b), rows(a), name);
    assert.equal(reply.tables[name].rows, rows(a).length); assert.match(reply.tables[name].sha256, /^[0-9a-f]{64}$/);
  }
  const schema = x => x.sql.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all().map(v => ({...v})); assert.deepEqual(schema(b), schema(a));
  assert.deepEqual([...b.objects].map(([k, o]) => [k, o.etag, o.http, o.custom]).sort(), [...a.objects].map(([k, o]) => [k, o.etag, o.http, o.custom]).sort());
  assert.equal(b.n('SELECT count(*) n FROM account_sessions'), 0);
  await closed(await post(b, '/api/v1/restore/database', RESTORE, {...JSON.parse(out.chunks[0].body), objects: []}), 409); await closed(await putObject(b, {key: 'z/last'}, Buffer.from('evil')), 409);
  assert.equal(b.objects.get('z/last').bytes.length, 3);
});
await t('restore never overwrites a stored file, accepts the same file again, and ends only with exactly the files of the backup', async () => {
  const a = source(); await fill(a, 10); const out = await exportAll(a), b = target(); await b.env.BUCKET.put('z/last', 'LIVE');
  await closed(await putObject(b, {key: 'z/last'}, Buffer.from('evil')), 409); assert.equal(b.objects.get('z/last').bytes.toString(), 'LIVE');
  const c = target(); for (let i = 0; i < 2; i++) assert.equal((await putObject(c, {key: 'z/last'}, Buffer.from([0, 255, 1]))).status, 200);
  await c.env.BUCKET.put('other', 'x'); const r = await restoreAll(c, out.chunks); assert.equal(r.status, 409); assert.equal((await r.json()).error, 'files_differ'); assert.equal(c.n('SELECT count(*) n FROM account_members'), 0);
  await closed(await post(target(), '/api/v1/restore/database', RESTORE, {...JSON.parse(out.chunks[0].body), objects: [['a/empty', 0]]}), 409);
});
await t('a stored file with the same bytes but other details is not the same file', async () => {
  const meta = {key: 'k', httpMetadata: {contentType: 'image/png'}, customMetadata: {owner: 'm1', linkedPerson: 'p1'}}, bytes = Buffer.from('v');
  for (const other of [{...meta, customMetadata: {owner: 'm2', linkedPerson: 'p1'}}, {...meta, customMetadata: {}}, {...meta, httpMetadata: {contentType: 'text/html'}}]) {
    const b = target(); assert.equal((await putObject(b, other, bytes)).status, 200); await closed(await putObject(b, meta, bytes), 409); assert.deepEqual(b.objects.get('k').custom, other.customMetadata); }
  const b = target(); assert.equal((await putObject(b, meta, bytes)).status, 200); assert.equal((await putObject(b, {...meta, customMetadata: {linkedPerson: 'p1', owner: 'm1'}}, bytes)).status, 200, 'the order of the details does not matter');
});
await t('a contact link that has not been used is not in the backup', async () => {
  const s = source(); await fill(s, 10); s.sql.exec("INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at,link_hash,link_expires_at) VALUES('m2','phone','+61400000000',NULL,1,'" + 'c'.repeat(64) + "',9999999999999)");
  const c = JSON.parse((await exportAll(s)).chunks[0].body).tables.account_contacts, row = Object.fromEntries(c.rows.find(r => r.includes('+61400000000')).map((v, i) => [c.columns[i], v]));
  assert.deepEqual([row.link_hash, row.link_expires_at, row.member_id, row.verified_at], [null, null, 'm2', null]);
  assert.equal(c.rows.filter(r => r[c.columns.indexOf('verified_at')]).length, 2);
});
await t('an oversized upload without a declared size is cut off early', async () => {
  let sent = 0; const body = new ReadableStream({pull(c) { if (sent >= 100) return c.close(); sent++; c.enqueue(new Uint8Array(1024 * 1024)); }});
  const b = target(), r = await b.fetch('/api/v1/restore/object', {method: 'POST', duplex: 'half', headers: {Authorization: 'Bearer ' + RESTORE, 'X-Restore-Object': b64({key: 'k'})}, body});
  await closed(r, 400); assert.ok(sent < 70, String(sent)); assert.equal(b.objects.size, 0);
});
await t('a record saved while the restore is being prepared stops it', async () => {
  const a = source(); await fill(a, 10); const out = await exportAll(a), b = target(); let n = 0;
  b.beforeBatch = async () => { if (!n++) b.sql.exec("INSERT INTO account_members(id,subject,name,email,status,role) VALUES('live','live','live','live@example.invalid','active','admin')"); };
  const r = await restoreAll(b, out.chunks); assert.equal(r.status, 409); assert.equal(b.n('SELECT count(*) n FROM account_members'), 1); assert.ok(b.n("SELECT count(*) n FROM sqlite_master WHERE type='trigger'") > 10);
});
await t('rows whose insert would fire a trigger come back exactly', async () => {
  const a = source(); await fill(a, 10);
  const cols = a.sql.prepare("SELECT name,type,\"notnull\" nn,dflt_value d,pk FROM pragma_table_info('field_shifts')").all();
  const vals = cols.map(c => c.name === 'driver_id' ? 'm2' : c.name === 'id' ? 'shift1' : c.name === 'driver_status' ? 'accepted' : c.name === 'date' ? '2026-12-11' : c.name === 'start_time' ? '09:00' : c.name === 'end_time' ? '12:00' : c.name === 'status' ? undefined : c.d !== null || !c.nn ? undefined : /INT/i.test(c.type) ? 1 : 'x');
  const use = cols.map((c, i) => [c.name, vals[i]]).filter(x => x[1] !== undefined);
  a.sql.exec('PRAGMA foreign_keys=OFF'); a.sql.prepare('INSERT INTO field_shifts(' + use.map(x => x[0]) + ') VALUES(' + use.map(() => '?') + ')').run(...use.map(x => x[1]));
  const n = x => x.n('SELECT count(*) n FROM field_reminders'); assert.ok(n(a) > 0, 'the trigger fired in the source');
  const b = target(); b.sql.exec('PRAGMA foreign_keys=OFF'); const r = await restoreAll(b, (await exportAll(a)).chunks); assert.equal(r.status, 200, await r.text()); assert.equal(n(b), n(a));
});
await t('restore is refused without its token, on a used site, for another schema, and leaves nothing half done', async () => {
  const a = source(); await fill(a, 10); const data = {...JSON.parse((await exportAll(a)).chunks[0].body), objects: []};
  await closed(await post(makeSite(), '/api/v1/restore/database', 'undefined', data), 403); await closed(await post(target(), '/api/v1/restore/database', RESTORE + 'x', data), 403);
  await closed(await post(target({FIELD_BACKUP_TOKEN: RESTORE}), '/api/v1/restore/database', RESTORE, data), 403);
  for (const q of ["INSERT INTO account_members(id,subject,name,email,status,role) VALUES('x','x','x','x@example.invalid','active','driver')", "INSERT INTO account_positions(id,name,name_key,base_role,grants_json) VALUES('p','p','p','driver','{}')"]) {
    const b = target(); try { b.sql.exec(q); } catch { b.sql.exec("INSERT INTO account_members(id,subject,name,email,status,role) VALUES('y','y','y','y@example.invalid','active','driver')"); } await closed(await post(b, '/api/v1/restore/database', RESTORE, data), 409); }
  for (const bad of [{...data, tables: {...data.tables, evil: {columns: ['a'], rows: []}}}, {...data, tables: {...data.tables, account_members: {columns: ['id'], rows: []}}}, (({account_members, ...rest}) => ({...data, tables: rest}))(data.tables), {}, {tables: {}}]) await closed(await post(target(), '/api/v1/restore/database', RESTORE, bad), 400);
  const b = target(), dup = structuredClone(data); dup.tables.account_members.rows.push(dup.tables.account_members.rows[0]); await closed(await post(b, '/api/v1/restore/database', RESTORE, dup), 409);
  assert.equal(b.n('SELECT count(*) n FROM account_members'), 0); assert.ok(b.n("SELECT count(*) n FROM sqlite_master WHERE type='trigger'") > 10);
});
console.log('Passed ' + passed + ' backup and restore groups.');
