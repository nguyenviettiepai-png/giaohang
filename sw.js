const CACHE_NAME = 'sgddt-cache-v3.6';
const MAP_TILE_CACHE = 'sgddt-map-tiles-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './services/database.js',
  './services/firebase.js'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== MAP_TILE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Giữ nguyên bộ nhớ đệm bản đồ Offline
  if (url.hostname.includes('tile.openstreetmap.org') || url.hostname.includes('mt1.google.com')) {
    event.respondWith(
      caches.open(MAP_TILE_CACHE).then(cache =>
        cache.match(req).then(cached => {
          if (cached) return cached;
          return fetch(req).then(res => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          }).catch(() => cached);
        })
      )
    );
    return;
  }

  // Không cache API động (Firebase, Gemini, VietQR, OSRM)
  if (
    url.hostname.includes('firebasedatabase.app') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('vietqr.io') ||
    url.hostname.includes('project-osrm.org')
  ) {
    return;
  }

  // Ưu tiên mạng (Network-First) cho HTML/JS để cập nhật ngay bản mới, mất mạng dùng cache
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then(cached => cached || caches.match('./index.html')))
  );
});