// Offline cache for Closetly's app shell (your items live in IndexedDB, not here).
const VERSION = 'closetly-v2';
const FILES = ['./', './index.html', './app.js', './vision.js', './style.css', './manifest.webmanifest', './icon.svg', '../shared/base.css', '../shared/ai.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return; // weather goes to the network
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
