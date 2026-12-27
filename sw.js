// Saves the app on the phone so it opens with no internet. Change VERSION when files change.
const VERSION = 'v18';
const CACHE = 'exam-tracker-' + VERSION;
const APP = 'index.html';
const FILES = ['./', APP, 'exam-tracker.html', 'manifest.json', 'sync.js', 'sample-import.json', 'icons/app-192.png', 'icons/app-512.png',
  'icons/app-maskable-512.png', 'icons/app-touch-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))));
});
// A new version waits here until the user taps "Update" (or closes every window of the app).
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
// Removes only this app's old file caches. Saved data is in IndexedDB and localStorage, which this never touches.
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('exam-tracker-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));

// The saved copy of this version is used, so the app opens at once and never changes under your hands.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(cache => cache.match(e.request, {ignoreSearch: true})
    .then(hit => hit || fetch(e.request).catch(() => (e.request.mode === 'navigate' ? cache.match(APP) : Response.error())))));
});
