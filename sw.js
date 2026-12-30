/* A model that changes gets a new ?v= number where it is loaded, because models are never re-checked once saved. Code is always checked.
   Keeps the app and its models on the phone, so it opens fast and works offline. Code is refreshed from the network when there is one. */
const V = 'thirds-3';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('thirds-') && x !== V).map(x => caches.delete(x)))).then(() => caches.open(V)).then(async c => { for (const q of await c.keys()) if (/asyncify|webgpu/.test(q.url) || /scene\.onnx$/.test(q.url)) await c.delete(q); }).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || (u.origin !== location.origin && u.host !== 'cdn.jsdelivr.net')) return;
  const big = /\.(onnx|wasm)$/.test(u.pathname) || u.host === 'cdn.jsdelivr.net';
  const net = c => (u.origin === location.origin ? fetch(e.request.url, big ? {} : {cache: 'no-cache'}) : fetch(e.request.url, {mode: 'cors', credentials: 'omit'})).then(r => { if (r.ok && r.status === 200) { const copy = r.clone(); (async () => { if (big && u.search) for (const q of await c.keys()) if (q.url !== e.request.url && q.url.split('?')[0] === e.request.url.split('?')[0]) await c.delete(q); await c.put(e.request.url, copy); })().catch(() => {}); } return r; });
  e.respondWith(caches.open(V).then(async c => { if (big) return (await c.match(e.request.url)) || net(c); try { return await net(c); } catch (x) { return (await c.match(e.request.url, {ignoreSearch: true})) || Promise.reject(x); } }));
});
