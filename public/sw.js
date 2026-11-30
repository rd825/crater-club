// Crater Club service worker: lets the game load with no connection after one online visit.
//
// The game makes no requests of its own once loaded, so this only has to keep the app shell:
//   - the page itself is fetched from the network first, so a new deploy is picked up at once,
//     and falls back to the cached copy when offline;
//   - /assets/* files are content-hashed by the build, so a cached one is always right;
//   - everything else (fonts, icons, manifest) is served from cache and refreshed in the background.
// Registered by src/main.tsx in production builds only.

const CACHE = 'crater-club-shell-v1';
// Look cached files up by URL alone. Servers commonly send `Vary: Origin`, and the page's module
// script, stylesheet and fonts are requested in CORS mode: an ordinary match would then miss the
// copy this worker stored and the page would fail to load offline.
const BY_URL = { ignoreVary: true };

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The page reports what it loaded (see main.tsx): cache those, and drop hashed assets from older
// deploys that the current page no longer uses, so the cache doesn't grow with every release.
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'shell' || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const wanted = new Set(data.urls.filter((u) => typeof u === 'string' && u.startsWith(self.location.origin)));
    await Promise.all([...wanted].map(async (url) => {
      if (await cache.match(url, BY_URL)) return;
      try { const res = await fetch(url, { cache: 'no-cache' }); if (res.ok) await cache.put(url, res); } catch { /* offline: try again next visit */ }
    }));
    for (const req of await cache.keys()) {
      if (new URL(req.url).pathname.startsWith('/assets/') && !wanted.has(req.url)) await cache.delete(req);
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok) await cache.put(self.location.origin + '/', res.clone());
        return res;
      } catch {
        return (await cache.match(self.location.origin + '/', BY_URL)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, BY_URL);
    if (hit && url.pathname.startsWith('/assets/')) return hit;
    const refresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
    if (!hit) return refresh;
    event.waitUntil(refresh.catch(() => {}));
    return hit;
  })());
});
