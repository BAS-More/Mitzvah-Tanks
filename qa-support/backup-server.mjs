// Two sites over loopback for docs/validation/drive-backup.py: a filled source and an empty target. Prints their addresses; /__ routes are the test's own.
import http from 'node:http';
import {createHash} from 'node:crypto';
import {makeSite, fill} from './backup-host.mjs';
const env = JSON.parse(process.env.MT_SITES), sites = [makeSite(env.source), makeSite(env.target)];
await fill(sites[0]);
let mode = '', calls = 0;
const dump = s => ({tables: Object.fromEntries(s.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(x => [x.name, s.sql.prepare('SELECT * FROM "' + x.name + '" ORDER BY rowid').all()])),
  objects: [...s.objects].sort().map(([k, o]) => [k, createHash('sha256').update(o.bytes).digest('hex'), o.http, o.custom])});
sites.forEach((site, i) => http.createServer(async (q, r) => {
  const parts = []; for await (const c of q) parts.push(c); const body = Buffer.concat(parts);
  if (q.url === '/__dump') return r.end(JSON.stringify(dump(site)));
  if (q.url.startsWith('/__mode/')) { mode = q.url.slice(8); calls = 0; return r.end(); }
  calls++;
  if (mode === 'login') { r.setHeader('Content-Type', 'text/html'); return r.end('<html>sign in</html>'); }
  if (mode === 'cut') { r.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Length': '999'}); r.write('short'); return setTimeout(() => r.destroy(), 50); }
  if (mode === 'slow') await new Promise(done => setTimeout(done, 300));
  if (mode === 'redirect') { r.writeHead(302, {Location: '/elsewhere'}); return r.end(); }
  if (mode === 'changeonce' && calls === 3) await site.env.BUCKET.put('z/last', 'x');
  if (mode === 'changealways' && calls % 2 === 0) await site.env.BUCKET.put('z/last', String(calls));
  const x = await site.fetch(q.url, {method: q.method, headers: q.headers, body: q.method === 'GET' ? undefined : body});
  r.writeHead(x.status, Object.fromEntries(x.headers)); r.end(Buffer.from(await x.arrayBuffer()));
}).listen(0, '127.0.0.1', function () { console.log(i, this.address().port); }));
