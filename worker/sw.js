const offlineShiftShell = /*__OFFLINE_SHELL__*/ null;
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('fieldbook-sample-shell-v1');
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' || url.origin !== self.location.origin) return;
  if (url.pathname === '/offline-shift' && offlineShiftShell) {
    event.respondWith(new Response(offlineShiftShell,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}));
    return;
  }
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mitzvah Tank Melbourne</title><main><h1>You’re offline</h1><p><a href="/offline-shift">Unlock saved shift cards</a></p><p>Reconnect to load the full workspace.</p><button onclick="location.reload()">Try again</button></main></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
