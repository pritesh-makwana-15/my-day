// Saves the app on the phone so it opens with no internet. Change VERSION when files change.
const VERSION = 'v11';
const CACHE = 'exam-tracker-' + VERSION;
const APP = 'index.html';
const FILES = ['./', APP, 'exam-tracker.html', 'manifest.json', 'sync.js', 'sample-import.json', 'icons/app-192.png', 'icons/app-512.png',
  'icons/app-maskable-512.png', 'icons/app-touch-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))
    .then(() => self.skipWaiting()));
});
// Removes only this app's old file caches. Saved data is in IndexedDB and localStorage, which this never touches.
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('exam-tracker-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));

// Network first, so an update is picked up. If the network is slow (3 seconds) or off, the saved copy is used.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const saved = () => caches.match(e.request, {ignoreSearch: true})
    .then(hit => hit || (e.request.mode === 'navigate' ? caches.match(APP) : undefined));
  const net = fetch(e.request.url, {cache: 'no-cache'}).then(res => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  const slow = new Promise(done => setTimeout(done, 3000));
  e.respondWith(Promise.race([net, slow])
    .then(res => res || saved().then(hit => hit || net))
    .catch(() => saved().then(hit => hit || Response.error())));
});
