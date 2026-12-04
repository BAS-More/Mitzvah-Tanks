// Encrypted export of the whole site, and restore into a new, empty one. See docs/superpowers/specs/2026-12-04-drive-backup-design.md.
// Left out of a backup: sign-in state that must not come back to life somewhere else, and contact replacements in progress.
const backupSkip = new Set(['account_sessions', 'account_challenges', 'account_code_jobs', 'account_send_counts', 'account_recoveries']);
const backupPart = 8 * 1024 * 1024, backupItems = 30, backupObjectMax = 20000, backupRowsText = 400000, backupObjectBytes = 64 * 1024 * 1024;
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
    return key.algorithm.modulusLength === 3072 ? {key, id: await backupHex(raw)} : null;  // the PC checks that the id is still the one it knows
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
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({name: 'RSA-OAEP'}, publicKey.key, key));
  const out = new Uint8Array(wrapped.length + 12 + sealed.length);
  out.set(wrapped); out.set(iv, wrapped.length); out.set(sealed, wrapped.length + 12);
  return new Response(out, {headers: {'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'X-Backup-Run': run, 'X-Backup-Key': publicKey.id, 'X-Backup-Index': String(index), ...(next ? {'X-Backup-Next': next} : {})}});
}

// Every stored file, up to the upload time `max` when one is given: files added later are no part of the backup.
async function backupInventory(env, max) {
  const objects = []; let cursor, newest = 0;
  do {
    const page = await env.BUCKET.list(cursor ? {cursor} : {});
    for (const o of page.objects) if (max === undefined || +o.uploaded <= max) { objects.push([o.key, o.size, o.etag, +o.uploaded]); newest = Math.max(newest, +o.uploaded); }
    if (objects.length > backupObjectMax) throw Error('backup_too_many_objects');
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  objects.sort((a, b) => a[0] < b[0] ? -1 : 1);
  return {objects, newest, hash: await backupHex(authBytes(JSON.stringify(objects)))};
}

async function backupTables(env) {
  const rows = (await env.DB.prepare("SELECT m.name AS t,p.name AS c FROM sqlite_master m CROSS JOIN pragma_table_info(m.name) p WHERE m.type='table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND m.name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY m.name,p.cid").all()).results;
  const columns = {};
  for (const {t, c} of rows) if (backupName.test(t) && !/^(d1_|__)/.test(t) && !backupSkip.has(t)) (columns[t] ||= []).push(c);
  return {names: Object.keys(columns), columns};
}

const backupSelect = (name, columns) => 'SELECT ' + columns.map(c => '"' + c + '"').join(',') + ' FROM "' + name + '" ORDER BY rowid';
const backupRows = (result, columns) => result.results.map(r => columns.map(c => r[c]));
// An unused contact link would sign someone in on the restored site, so it is blanked. The contact itself stays.
const backupBlank = {account_contacts: new Set(['link_hash', 'link_expires_at'])};

// A request body up to `max` bytes, or null. Reading stops at the limit, whatever size was declared.
async function backupBody(request, max) {
  const reader = request.body?.getReader(), parts = [];
  let size = 0;
  while (reader) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  return bytes;
}

const backupDetails = o => JSON.stringify([o?.httpMetadata, o?.customMetadata].map(m => Object.entries(JSON.parse(JSON.stringify(m || {}))).sort()));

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
  const seal = state => authSeal(env, JSON.stringify({v: 'backup', ...state}));
  if (!at) {
    const run = crypto.randomUUID(), {names, columns} = await backupTables(env), stock = await backupInventory(env);
    // One batch is one transaction: every table as it was at the same moment.
    const results = await env.DB.batch(names.map(n => env.DB.prepare(backupSelect(n, columns[n]))));
    if ((await backupInventory(env)).hash !== stock.hash) return changed();
    const tables = {};
    names.forEach((n, i) => { tables[n] = {columns: columns[n], rows: backupRows(results[i], columns[n]).map(r => backupBlank[n] ? r.map((v, j) => backupBlank[n].has(columns[n][j]) ? null : v) : r)}; });
    return backupChunk(publicKey, run, 0, {kind: 'database', format: 2, at: new Date().toISOString(), objects: stock.objects.length}, authBytes(JSON.stringify({tables})),
      await seal({run, index: 1, after: '', offset: 0, max: stock.newest, hash: stock.hash}));
  }
  if (at.end) {
    // Every file of the first call is still there, unchanged, so what was read in between is what the database refers to.
    const stock = await backupInventory(env, at.max);
    if (stock.hash !== at.hash) return changed();
    return backupChunk(publicKey, at.run, at.index, {kind: 'end', objects: stock.objects.length, inventory: stock.hash}, new Uint8Array(0));
  }
  const page = await env.BUCKET.list({limit: 100, ...(at.after ? {startAfter: at.after} : {})});
  const items = [], bodies = [];
  let {after, offset, part} = at, room = backupPart, full = false;
  for (const o of page.objects) {
    if (part && (o.key > part[0] || (o.key === part[0] && o.etag !== part[1]))) return changed();
    if (+o.uploaded > at.max) { if (part?.[0] === o.key) return changed(); after = o.key; continue; }
    if (part && o.key !== part[0]) return changed();
    const length = Math.min(room, o.size - offset);
    if (items.length === backupItems || (o.size && !length)) { full = true; break; }
    const found = o.size === 0 ? await env.BUCKET.head(o.key) : await env.BUCKET.get(o.key, {range: {offset, length}, onlyIf: {etagMatches: o.etag}});
    if (!found || found.etag !== o.etag || (o.size && !found.arrayBuffer)) return changed();
    const body = o.size === 0 ? new Uint8Array(0) : new Uint8Array(await found.arrayBuffer());
    if (body.length !== length) return changed();
    items.push({key: o.key, size: o.size, offset, length, httpMetadata: found.httpMetadata || {}, customMetadata: found.customMetadata || {}}); bodies.push(body);
    room -= length;
    if (offset + length < o.size) { offset += length; part = [o.key, o.etag]; full = true; break; }
    after = o.key; offset = 0; part = null;
  }
  if (part && !items.length && !page.truncated) return changed();
  const body = new Uint8Array(backupPart - room);
  let filled = 0;
  for (const x of bodies) { body.set(x, filled); filled += x.length; }
  return backupChunk(publicKey, at.run, at.index, {kind: 'objects', items}, body, await seal({...at, index: at.index + 1, after, offset, part, end: !full && !page.truncated}));
}

// SQL that is true when the site holds any record. A restored or used site is never written to.
const backupUsed = names => names.map(n => 'EXISTS(SELECT 1 FROM "' + n + '")').join('+');

async function restoreRequest(request, env) {
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (!await backupAllowed(request, env, 'FIELD_RESTORE_TOKEN')) return json({error: 'unavailable'}, 403);
  if (!env.DB || !env.BUCKET) return json({error: 'backup_unavailable'}, 503);
  const action = new URL(request.url).pathname.split('/')[4];
  if (action !== 'object' && action !== 'database') return json({error: 'not_found'}, 404);
  const {names, columns} = await backupTables(env);
  if ((await env.DB.prepare('SELECT ' + backupUsed(names) + ' AS used').first())?.used) return json({error: 'not_empty'}, 409);
  if (action === 'object') {
    let meta;
    try { meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.headers.get('X-Restore-Object') || ''), c => c.charCodeAt(0)))); } catch { meta = null; }
    if (typeof meta?.key !== 'string' || !meta.key || meta.key.length > 1024) return json({error: 'invalid_request'}, 400);
    if (Number(request.headers.get('Content-Length')) > backupObjectBytes) return json({error: 'invalid_request'}, 400);
    const bytes = await backupBody(request, backupObjectBytes);
    if (!bytes) return json({error: 'invalid_request'}, 400);
    // The bucket checks the hash of what it stores. A file already there is never replaced, but the same one may be sent again.
    const sha256 = await backupHex(bytes);
    if (!await env.BUCKET.put(meta.key, bytes, {sha256, onlyIf: {etagDoesNotMatch: '*'}, httpMetadata: meta.httpMetadata || {}, customMetadata: meta.customMetadata || {}})) {
      const stored = await env.BUCKET.get(meta.key);
      if (!stored || stored.size !== bytes.length || backupDetails(stored) !== backupDetails(meta) || await backupHex(new Uint8Array(await stored.arrayBuffer())) !== sha256) return json({error: 'file_exists'}, 409);
    }
    return json({sha256});
  }
  let tables, files;
  try { ({tables, objects: files} = await request.json()); } catch { tables = null; }
  const same = tables && typeof tables === 'object' && JSON.stringify(Object.keys(tables).sort()) === JSON.stringify([...names].sort()) &&
    names.every(n => JSON.stringify(tables[n].columns) === JSON.stringify(columns[n]) && Array.isArray(tables[n].rows) && tables[n].rows.every(r => Array.isArray(r) && r.length === columns[n].length));
  if (!same || !Array.isArray(files)) return json({error: 'wrong_schema'}, 400);
  const sorted = list => JSON.stringify(list.map(f => JSON.stringify([f[0], f[1]])).sort());
  if (sorted(files.filter(Array.isArray)) !== sorted((await backupInventory(env)).objects)) return json({error: 'files_differ'}, 409);
  // One batch: the triggers are set aside so no insert writes a row of its own, then put back exactly as they were.
  const triggers = (await env.DB.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY rowid").all()).results;
  // The first statement fails, and the batch with it, if a record was saved since the check above (a table name is not JSON).
  const statements = [env.DB.prepare('SELECT json(name) FROM sqlite_master WHERE ' + backupUsed(names) + ' LIMIT 1'), env.DB.prepare('PRAGMA defer_foreign_keys=ON'), ...triggers.map(x => env.DB.prepare('DROP TRIGGER "' + x.name + '"'))];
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
  try { results = await env.DB.batch(statements); } catch (err) {
    const text = String(err?.message);
    return json({error: /malformed JSON/i.test(text) ? 'not_empty' : /UNIQUE/.test(text) ? 'restore_duplicate' : /FOREIGN KEY/.test(text) ? 'restore_reference' : /too (big|large|many|long)/i.test(text) ? 'restore_limit' : 'restore_failed'}, 409);
  }
  const reply = {};
  for (let i = 0; i < names.length; i++) {
    const rows = backupRows(results[reads + i], columns[names[i]]);
    reply[names[i]] = {rows: rows.length, sha256: await backupHex(authBytes(JSON.stringify(rows)))};
  }
  return json({tables: reply});
}
