// Pixelcast service worker: keeps the whole shell on the device so the app opens
// with no network, and keeps the last forecast around for when the API is out of reach.

const VERSION = 'v10';
const SHELL = `pixelcast-shell-${VERSION}`;
const DATA = `pixelcast-data-${VERSION}`;

const PRECACHE = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/scene.js',
  '/palettes.js',
  '/fonts.css',
  '/poppins-400.woff2',
  '/poppins-500.woff2',
  '/poppins-600.woff2',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/maskable-192.png',
  '/maskable-512.png',
  '/apple-touch-icon.png',
  '/startup-1170x2532.png',
  '/startup-1179x2556.png',
  '/startup-1290x2796.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      Promise.all(
        PRECACHE.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {
            /* one missing file must not fail the whole install */
          }),
        ),
      ),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

// A response replayed from cache is marked, so the app can tell the user it is
// looking at the last known forecast rather than a fresh one.
async function markCached(response) {
  const headers = new Headers(response.headers);
  headers.set('x-pixelcast-cached', '1');
  // cross-origin responses only expose safelisted headers unless we say so
  headers.set('access-control-expose-headers', 'x-pixelcast-cached');
  headers.delete('content-length');
  headers.delete('content-encoding');
  const body = await response.blob();
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request);
    if (fresh && (fresh.ok || fresh.type === 'opaque')) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: Boolean(fallbackUrl) });
    if (cached) return cacheName === DATA ? markCached(cached) : cached;
    if (fallbackUrl) {
      const shell = await caches.open(SHELL);
      const page = await shell.match(fallbackUrl);
      if (page) return page;
    }
    throw err;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: false });
  const network = fetch(request)
    .then((res) => {
      if (res && res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

const WEATHER_HOSTS = ['api.open-meteo.com', 'api.bigdatacloud.net'];

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    // the APK is versioned and large, and latest.json names the current one:
    // both always come from the network, never from cache
    if (url.pathname.endsWith('.apk') || url.pathname.endsWith('latest.json')) return;
    if (request.mode === 'navigate') {
      event.respondWith(networkFirst(request, SHELL, '/index.html'));
      return;
    }
    event.respondWith(staleWhileRevalidate(request, SHELL));
    return;
  }

  if (WEATHER_HOSTS.includes(url.hostname)) {
    event.respondWith(networkFirst(request, DATA));
  }
});

