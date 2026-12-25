// Caches Bloom and the three.js CDN files after the first visit so it works offline.
// App files: network first (updates show straight away). CDN files are versioned, so cache first.
const VERSION = 'bloom-v6';
const LOCAL = ['./', './index.html', './app.js', './giftcode.js', './flower.js', './style.css', '../shared/base.css', '../shared/theme.js', '../shared/ai.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(LOCAL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const keep = (req, res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; };
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  if (url.includes('cdn.jsdelivr.net')) e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => keep(e.request, res))));
  else if (url.startsWith(self.location.origin)) e.respondWith(fetch(e.request).then(res => keep(e.request, res)).catch(() => caches.match(e.request)));
});
