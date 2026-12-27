// Saves the app on the phone so it opens with no internet. Change VERSION when files change.
const VERSION = 'v2';
const CACHE = 'exam-tracker-' + VERSION;
const APP = 'exam-tracker.html';
const FILES = [APP, 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))
    .then(() => self.skipWaiting()));
});
// Removes only this app's old file caches. Saved data is in localStorage and is not touched.
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('exam-tracker-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));

// Network first, so an update is picked up; the saved copy is used when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, {ignoreSearch: true})
        .then(hit => hit || (e.request.mode === 'navigate' ? caches.match(APP) : Response.error())))
  );
});
