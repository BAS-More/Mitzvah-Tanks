// Local check of worker.js with a stubbed fetch. Run: node qa-support/host-proof/check.mjs
import assert from 'node:assert/strict';
import worker from './worker.js';

const calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response('{}', { status: 401 }); };
const ctx = { waitUntil() {} };
const get = (path = '/', headers = {}, method = 'GET') =>
  worker.fetch(new Request('https://x.test' + path, { method, headers }), {}, ctx);

let r = await get('/', { 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '198.51.100.7' });
let body = await r.json();
assert.deepEqual(Object.keys(body).sort(), ['clientAddressHeaders', 'cookieEchoed', 'fetchStatus', 'waitUntil']);
assert.equal(body.fetchStatus, 401);
assert.equal(body.waitUntil, true);
assert.equal(body.cookieEchoed, false);
assert.deepEqual(body.clientAddressHeaders, ['cf-connecting-ip', 'x-forwarded-for']);
assert.ok(!JSON.stringify(body).includes('203.0.113.9') && !JSON.stringify(body).includes('198.51.100.7'));
assert.equal(r.headers.get('cache-control'), 'no-store');
assert.match(r.headers.get('set-cookie'), /^__Host-mt_probe=1; Path=\/; Secure/);
assert.equal(calls[0].url, 'https://api.resend.com/emails');
assert.equal(calls[0].init.method, 'POST');
assert.ok(!JSON.stringify(calls[0].init).toLowerCase().includes('authorization'));

body = await (await get('/', { cookie: '__Host-mt_probe=1' })).json();
assert.equal(body.cookieEchoed, true);

globalThis.fetch = async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; };
body = await (await worker.fetch(new Request('https://x.test/'), {}, undefined)).json();
assert.equal(body.fetchStatus, 'TimeoutError');
assert.equal(body.waitUntil, false);

for (const [p, m] of [['/other', 'GET'], ['/', 'POST']]) {
  r = await get(p, {}, m);
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('cache-control'), 'no-store');
}
console.log('host-proof check: PASS');
