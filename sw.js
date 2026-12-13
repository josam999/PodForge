/* PodForge service worker.
   The cache name carries the build stamp, so every release starts from an empty
   cache and the old ones are deleted on activate. The app shell is fetched
   network-first (the cache is only the offline fallback), which is what stops a
   returning phone from running last week's app.js. Images and audio stay
   cache-first because they never change once published. */
const BUILD = '2026-12-13T21:14:37Z';
const CACHE = 'podforge-' + BUILD;
const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const net = fetch(req)
    .then((res) => {
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never intercept the API, audio streams, or anything off-origin.
  if (url.pathname.startsWith('/api/')) return;
  if (/\.(mp3|m4a|aac|ogg|opus|mp4)$/i.test(url.pathname)) return;
  if (url.origin !== location.origin) return;

  // Cover art: cached, refreshed in the background.
  if (req.destination === 'image') {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Navigations, js, css, the catalog and the manifest: network first.
  event.respondWith(networkFirst(req));
});
