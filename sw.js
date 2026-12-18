// Keeps the app and its libraries on the device, so it opens and reads without internet.
// Voice models are stored by piper-worker.js in their own cache and are not touched here.
const APP = 'app-v1', LIBS = 'libs-v1';
const SHELL = ['./', 'index.html', 'app.js', 'piper-worker.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('app-') && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (/(^|\.)(huggingface\.co|hf\.co)$/.test(u.hostname)) return;
  // The app itself: newest version when online, saved copy when offline.
  if (u.origin === location.origin) {
    e.respondWith(fetch(r).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(APP).then(c => c.put(r, cp)); }
      return res;
    }).catch(() => caches.match(r, { ignoreSearch: true }).then(x => x || caches.match('index.html'))));
    return;
  }
  // Libraries and fonts never change at a pinned version: keep the first copy.
  if (/(^|\.)(jsdelivr\.net|cloudflare\.com|googleapis\.com|gstatic\.com)$/.test(u.hostname)) {
    e.respondWith(caches.open(LIBS).then(async c => {
      const hit = await c.match(r);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok || res.type === 'opaque') c.put(r, res.clone());
      return res;
    }));
  }
});
