/* PodForge service worker.
   The cache name carries the build stamp and every shell URL carries the same
   stamp in its query string, so a new build can never mix with old files. The
   install pass fetches each shell file with cache:'reload' so it cannot copy a
   stale HTTP-cache entry into the new cache. Navigations stay network-first;
   stamped assets are immutable, so they are served from cache. */
const BUILD = '2026-12-18T17:50:00Z';
const CACHE = 'podforge-' + BUILD;
const V = '?v=' + BUILD;
/* Baked at build time: the exact bytes this build shipped for each stamped
   shell file. The origin is shared with every other project published under the
   same account, and any page on that origin can write into this cache, so a
   cache hit is only trusted when the bytes hash to what this build shipped.
   Anything else is dropped and fetched again from the network. */
const INTEGRITY = {
  '/PodForge/': '57832840a20ce94e42eb002e790310c21fc581712fba2c748feb1fa7a1e3414e',
  '/PodForge/index.html': '57832840a20ce94e42eb002e790310c21fc581712fba2c748feb1fa7a1e3414e',
  '/PodForge/js/app.js?v=2026-12-18T17:50:00Z': 'dc37e33582923fb180416e3e141f2eb7215ebb191eee21f35ff6c52c422fbc6e',
  '/PodForge/css/app.css?v=2026-12-18T17:50:00Z': '21ba4d1dcf18c738cd2c630ef4cc7af1011198515d2ee2aab546766513487d6f',
};

async function digest(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function wantFor(req) {
  const u = new URL(req.url);
  return INTEGRITY[u.pathname + u.search] || '';
}
const SHELL = [
  './',
  './index.html',
  './css/app.css' + V,
  './js/app.js' + V,
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) =>
        fetch(new Request(u, { cache: 'reload' }))
          .then((r) => (r && r.ok ? c.put(u, r) : null))
          .catch(() => null)
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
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
      const shell = (await cache.match('./index.html')) || (await cache.match('./'));
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const want = wantFor(req);
  const hit = await cache.match(req, { ignoreSearch: false });
  if (hit) {
    if (!want) return hit;
    let ok = false;
    try { ok = (await digest(await hit.clone().arrayBuffer())) === want; } catch (e) { ok = false; }
    if (ok) return hit;
    /* the bytes in this cache are not the bytes this build shipped */
    await cache.delete(req);
  }
  const res = await fetch(req);
  if (res && res.ok) {
    const forHash = res.clone();
    const forCache = res.clone();
    let ok = true;
    if (want) {
      try { ok = (await digest(await forHash.arrayBuffer())) === want; } catch (e) { ok = true; }
    }
    if (ok) cache.put(req, forCache).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;
  if (/\.(mp3|m4a|aac|ogg|opus|mp4)$/i.test(url.pathname)) return;
  if (url.origin !== location.origin) return;

  // A stamped asset never changes, so the cache is authoritative for it.
  if (url.searchParams.get('v') === BUILD) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (req.destination === 'image') {
    event.respondWith(cacheFirst(req));
    return;
  }
  event.respondWith(networkFirst(req));
});
