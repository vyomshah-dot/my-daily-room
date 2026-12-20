// Keeps a full copy of the app's files on the device so it opens with no connection.
// Change VERSION whenever any app file changes, or installed copies will not update.
const PREFIX = 'my-daily-room-', VERSION = PREFIX + '9';
const FILES = ['./', 'style.css', 'app.js', 'board.js', 'calendar.js', 'chime.js', 'compat.js', 'db.js', 'github.js', 'logic.js', 'parse.js', 'photo.js', 'widget.js', 'work.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

// Taking over at once is safe: an open page has already loaded all its code, so it just shows the new version next time.
self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));

// Other sites on the same address can have caches too, so only this app's old ones are removed.
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k))))));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c =>
    (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
