// Offline cache for Closetly's app shell (your items live in IndexedDB, not here).
// Network first, so updates show up straight away; the cache is the fallback when offline.
const VERSION = 'closetly-v6';
const FILES = ['./', './index.html', './app.js', './vision.js', './pack.js', './wardrobe.js', './sample.js', './style.css', './manifest.webmanifest', './icon.svg', '../shared/base.css', '../shared/theme.js', '../shared/ai.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return; // weather goes to the network
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request)));
});
