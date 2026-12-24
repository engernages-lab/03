/* Starlight Score service worker: offline shell + runtime cache for mobile. */
const VERSION = 'v1';
const BASE = new URL('./', self.location.href).href;
const SHELL_CACHE = `starlight-shell-${VERSION}`;
const RUNTIME_CACHE = `starlight-runtime-${VERSION}`;
const PRECACHE = [
  'manifest.webmanifest',
  'favicon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(PRECACHE.map((path) => new URL(path, BASE).href));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('starlight-') && !keep.has(key))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request, cacheKey = request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(cacheKey, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // App navigations: network first, fall back to the cached page shell so the
  // installed home-screen app opens offline after the first visit.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME_CACHE);
        try {
          const response = await fetch(request);
          if (response && response.ok) await cache.put(BASE, response.clone());
          return response;
        } catch {
          const cached = (await cache.match(BASE)) || (await cache.match(request));
          if (cached) return cached;
          return new Response('星弦需要联网一次加载，请连接网络后重试。', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  const path = url.pathname;
  const basePath = new URL(BASE).pathname;
  const relative = path.startsWith(basePath) ? path.slice(basePath.length) : path;

  // Vite's hashed JS/CSS chunks are immutable; cache-first makes repeat mobile
  // launches fast. Everything else (samples, model, vendor) uses network-first
  // so updated assets replace stale cached copies while still working offline.
  if (relative.startsWith('assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (
    relative.startsWith('sounds/') ||
    relative.startsWith('basic-pitch/') ||
    relative.startsWith('vendor/') ||
    relative.startsWith('icons/') ||
    relative === 'manifest.webmanifest' ||
    relative === 'favicon.svg' ||
    relative.endsWith('.mp3') ||
    relative.endsWith('.wav')
  ) {
    event.respondWith(networkFirst(request));
  }
});
