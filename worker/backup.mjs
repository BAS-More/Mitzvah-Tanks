// Encrypted export of the whole site, and restore into a new, empty one. See docs/superpowers/specs/2026-12-04-drive-backup-design.md.
// Left out of a backup: sign-in state that must not come back to life somewhere else.
const backupSkip = new Set(['account_sessions', 'account_challenges', 'account_code_jobs', 'account_send_counts']);
const backupPart = 8 * 1024 * 1024, backupObjectMax = 20000, backupRowsText = 400000, backupObjectBytes = 64 * 1024 * 1024;
const backupName = /^[A-Za-z_][A-Za-z0-9_]*$/;

// The bearer token `name` is set, long enough, not used as any other secret, and the one sent.
async function backupAllowed(request, env, name) {
  const secret = env[name], header = request.headers.get('Authorization') || '';
  if (typeof secret !== 'string' || secret.length < 32 || header.length > 1024 || !header.startsWith('Bearer ')) return false;
  for (const other of Object.keys(env)) if (other !== name && authOtherSecretName.test(other) && env[other] === secret) return false;
  const hash = text => crypto.subtle.digest('SHA-256', authBytes(text));
  const [want, got] = (await Promise.all([hash(secret), hash(header.slice(7))])).map(x => new Uint8Array(x));
  let different = 0;
  for (let i = 0; i < want.length; i++) different |= want[i] ^ got[i];
  return different === 0;
}

async function backupHex(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

async function backupPublicKey(env) {
  try {
    const raw = Uint8Array.from(atob(env.FIELD_BACKUP_PUBLIC_KEY), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('spki', raw, {name: 'RSA-OAEP', hash: 'SHA-256'}, false, ['encrypt']);
    return key.algorithm.modulusLength === 3072 ? key : null;
  } catch { return null; }
}

// Wrapped key (384 bytes), IV (12), then the ciphertext of: head length, head JSON, body. The run and the index are authenticated,
// so a chunk cannot be moved to another place or another backup.
async function backupChunk(publicKey, run, index, head, body, next) {
  const text = authBytes(JSON.stringify(head)), plain = new Uint8Array(4 + text.length + body.length);
  new DataView(plain.buffer).setUint32(0, text.length); plain.set(text, 4); plain.set(body, 4 + text.length);
  const key = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: authBytes('mtb1|' + run + '|' + index)}, aes, plain));
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({name: 'RSA-OAEP'}, publicKey, key));
  const out = new Uint8Array(wrapped.length + 12 + sealed.length);
  out.set(wrapped); out.set(iv, wrapped.length); out.set(sealed, wrapped.length + 12);
  return new Response(out, {headers: {'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'X-Backup-Run': run, 'X-Backup-Index': String(index), ...(next ? {'X-Backup-Next': next} : {})}});
}

async function backupInventory(env) {
  const objects = []; let cursor;
  do {
    const page = await env.BUCKET.list(cursor ? {cursor} : {});
    for (const o of page.objects) objects.push([o.key, o.size, o.etag]);
    if (objects.length > backupObjectMax) throw Error('backup_too_many_objects');
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  objects.sort((a, b) => a[0] < b[0] ? -1 : 1);
  return {objects, hash: await backupHex(authBytes(JSON.stringify(objects)))};
}

async function backupTables(env) {
  const rows = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).results;
  const names = rows.map(r => r.name).filter(n => backupName.test(n) && !/^(sqlite_|_cf_|d1_|__)/.test(n) && !backupSkip.has(n));
  const columns = {};
  for (const n of names) columns[n] = (await env.DB.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid').bind(n).all()).results.map(c => c.name);
  return {names, columns};
}

const backupSelect = (name, columns) => 'SELECT ' + columns.map(c => '"' + c + '"').join(',') + ' FROM "' + name + '" ORDER BY rowid';
const backupRows = (result, columns) => result.results.map(r => columns.map(c => r[c]));

async function backupRequest(request, env) {
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (!await backupAllowed(request, env, 'FIELD_BACKUP_TOKEN')) return json({error: 'unavailable'}, 403);
  const publicKey = await backupPublicKey(env);
  if (!publicKey || !authSecretReady(env) || !env.DB || !env.BUCKET) return json({error: 'backup_unavailable'}, 503);
  const parsed = await authBody(request);
  if (!parsed.value) return json({error: 'invalid_request'}, 400);
  let at = null;
  if (parsed.value.cursor !== undefined) {
    try { at = JSON.parse(await authOpen(env, parsed.value.cursor)); } catch { at = null; }
    if (at?.v !== 'backup') return json({error: 'invalid_request'}, 400);
  }
  const changed = () => json({error: 'changed'}, 409);
  const stock = await backupInventory(env);
  const seal = state => authSeal(env, JSON.stringify({v: 'backup', ...state}));
  if (!at) {
    const run = crypto.randomUUID(), {names, columns} = await backupTables(env);
    // One batch is one transaction: every table as it was at the same moment.
    const results = await env.DB.batch(names.map(n => env.DB.prepare(backupSelect(n, columns[n]))));
    if ((await backupInventory(env)).hash !== stock.hash) return changed();
    const tables = {};
    names.forEach((n, i) => { tables[n] = {columns: columns[n], rows: backupRows(results[i], columns[n])}; });
    return backupChunk(publicKey, run, 0, {kind: 'database', format: 1, at: new Date().toISOString(), objects: stock.objects.length}, authBytes(JSON.stringify({tables})),
      await seal({run, index: 1, item: 0, offset: 0, hash: stock.hash}));
  }
  if (stock.hash !== at.hash) return changed();
  if (at.item >= stock.objects.length) return backupChunk(publicKey, at.run, at.index, {kind: 'end', objects: stock.objects.length, inventory: stock.hash}, new Uint8Array(0));
  const [key, size, etag] = stock.objects[at.item], length = Math.min(backupPart, size - at.offset);
  const found = size === 0 ? await env.BUCKET.head(key) : await env.BUCKET.get(key, {range: {offset: at.offset, length}, onlyIf: {etagMatches: etag}});
  if (!found || found.etag !== etag || (size && !found.arrayBuffer)) return changed();
  const body = size === 0 ? new Uint8Array(0) : new Uint8Array(await found.arrayBuffer());
  if (body.length !== length) return changed();
  const done = at.offset + length >= size, next = await seal({...at, index: at.index + 1, item: done ? at.item + 1 : at.item, offset: done ? 0 : at.offset + length});
  return backupChunk(publicKey, at.run, at.index, {kind: 'object', key, size, offset: at.offset, httpMetadata: found.httpMetadata || {}, customMetadata: found.customMetadata || {}}, body, next);
}

// True while the site holds no record at all. A restored or used site is never written to.
async function backupEmpty(env, names) {
  const results = await env.DB.batch(names.map(n => env.DB.prepare('SELECT 1 AS used FROM "' + n + '" LIMIT 1')));
  return results.every(r => !r.results.length);
}

async function restoreRequest(request, env) {
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (!await backupAllowed(request, env, 'FIELD_RESTORE_TOKEN')) return json({error: 'unavailable'}, 403);
  if (!env.DB || !env.BUCKET) return json({error: 'backup_unavailable'}, 503);
  const action = new URL(request.url).pathname.split('/')[4];
  if (action !== 'object' && action !== 'database') return json({error: 'not_found'}, 404);
  const {names, columns} = await backupTables(env);
  if (!await backupEmpty(env, names)) return json({error: 'not_empty'}, 409);
  if (action === 'object') {
    let meta;
    try { meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.headers.get('X-Restore-Object') || ''), c => c.charCodeAt(0)))); } catch { meta = null; }
    if (typeof meta?.key !== 'string' || !meta.key || meta.key.length > 1024) return json({error: 'invalid_request'}, 400);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > backupObjectBytes) return json({error: 'invalid_request'}, 400);
    await env.BUCKET.put(meta.key, bytes, {httpMetadata: meta.httpMetadata || {}, customMetadata: meta.customMetadata || {}});
    const stored = await env.BUCKET.get(meta.key);
    return json({sha256: await backupHex(new Uint8Array(await stored.arrayBuffer()))});
  }
  let tables;
  try { tables = (await request.json()).tables; } catch { tables = null; }
  const same = tables && typeof tables === 'object' && JSON.stringify(Object.keys(tables).sort()) === JSON.stringify([...names].sort()) &&
    names.every(n => JSON.stringify(tables[n].columns) === JSON.stringify(columns[n]) && Array.isArray(tables[n].rows) && tables[n].rows.every(r => Array.isArray(r) && r.length === columns[n].length));
  if (!same) return json({error: 'wrong_schema'}, 400);
  // One batch: the triggers are set aside so no insert writes a row of its own, then put back exactly as they were.
  const triggers = (await env.DB.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY rowid").all()).results;
  const statements = [env.DB.prepare('PRAGMA defer_foreign_keys=ON'), ...triggers.map(x => env.DB.prepare('DROP TRIGGER "' + x.name + '"'))];
  for (const n of names) {
    const insert = 'INSERT INTO "' + n + '"(' + columns[n].map(c => '"' + c + '"').join(',') + ') SELECT ' + columns[n].map((c, i) => "json_extract(value,'$[" + i + "]')").join(',') + ' FROM json_each(?)';
    let part = [], size = 0;
    const flush = () => { if (part.length) statements.push(env.DB.prepare(insert).bind('[' + part.join(',') + ']')); part = []; size = 0; };
    for (const row of tables[n].rows) {
      const text = JSON.stringify(row);
      if (size + text.length > backupRowsText) flush();
      part.push(text); size += text.length;
    }
    flush();
  }
  statements.push(...triggers.map(x => env.DB.prepare(x.sql)));
  const reads = statements.length;
  statements.push(...names.map(n => env.DB.prepare(backupSelect(n, columns[n]))));
  let results;
  try { results = await env.DB.batch(statements); } catch { return json({error: 'restore_failed'}, 409); }
  const reply = {};
  for (let i = 0; i < names.length; i++) {
    const rows = backupRows(results[reads + i], columns[names[i]]);
    reply[names[i]] = {rows: rows.length, sha256: await backupHex(authBytes(JSON.stringify(rows)))};
  }
  return json({tables: reply});
}
