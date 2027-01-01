// Service worker for Deadly Gambit. It keeps the game playable offline.
const CACHE = 'deadly-gambit-v2';
const CORE = ['', 'index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

async function cacheCore() {
  const cache = await caches.open(CACHE);
  const scope = self.registration.scope;
  const add = (url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {});
  await Promise.all(CORE.map((path) => add(new URL(path, scope).href)));

  // Cache the built script and style files too, so the game works offline after one visit.
  try {
    const pageUrl = new URL('index.html', scope).href;
    const res = await fetch(pageUrl, { cache: 'reload' });
    if (res.ok) {
      const html = await res.text();
      const urls = new Set();
      for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        const value = match[1];
        if (!value || value.startsWith('data:') || value.startsWith('http') || value.startsWith('#')) continue;
        const url = new URL(value, pageUrl).href;
        if (url.startsWith(scope)) urls.add(url);
      }
      await Promise.all([...urls].map(add));
    }
  } catch {
    // The first visit may be offline. Later fetches fill the cache.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(cacheCore().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The app files are on the same site. Fonts and other sites go to the network.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(async () => {
          const cached =
            (await caches.match(req)) ||
            (await caches.match(new URL('index.html', self.registration.scope).href)) ||
            (await caches.match(new URL('', self.registration.scope).href));
          return cached || Response.error();
        }),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => Response.error());
    }),
  );
});
