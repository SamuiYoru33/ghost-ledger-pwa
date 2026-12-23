const CACHE_PREFIX = 'ghost-ledger-pwa-';
const CACHE_NAME = 'ghost-ledger-pwa-v9.4.2';

const CMAP_FILES = [
  'Adobe-CNS1-UCS2.bcmap', 'Adobe-GB1-0.bcmap', 'Adobe-GB1-1.bcmap', 'Adobe-GB1-2.bcmap',
  'Adobe-GB1-3.bcmap', 'Adobe-GB1-4.bcmap', 'Adobe-GB1-5.bcmap', 'Adobe-GB1-UCS2.bcmap',
  'Adobe-Japan1-UCS2.bcmap', 'Adobe-Korea1-UCS2.bcmap', 'GB-EUC-H.bcmap', 'GB-EUC-V.bcmap',
  'GB-H.bcmap', 'GB-V.bcmap', 'GBK-EUC-H.bcmap', 'GBK-EUC-V.bcmap', 'GBK2K-H.bcmap',
  'GBK2K-V.bcmap', 'GBKp-EUC-H.bcmap', 'GBKp-EUC-V.bcmap', 'GBpc-EUC-H.bcmap', 'GBpc-EUC-V.bcmap',
  'GBT-EUC-H.bcmap', 'GBT-EUC-V.bcmap', 'GBT-H.bcmap', 'GBT-V.bcmap', 'GBTpc-EUC-H.bcmap',
  'GBTpc-EUC-V.bcmap', 'UniCNS-UCS2-H.bcmap', 'UniCNS-UCS2-V.bcmap', 'UniGB-UCS2-H.bcmap',
  'UniGB-UCS2-V.bcmap', 'UniGB-UTF16-H.bcmap', 'UniGB-UTF16-V.bcmap', 'UniGB-UTF32-H.bcmap',
  'UniGB-UTF32-V.bcmap', 'UniGB-UTF8-H.bcmap', 'UniGB-UTF8-V.bcmap', 'UniJIS-UCS2-H.bcmap',
  'UniJIS-UCS2-HW-H.bcmap', 'UniJIS-UCS2-HW-V.bcmap', 'UniJIS-UCS2-V.bcmap',
  'UniJISPro-UCS2-HW-V.bcmap', 'UniJISPro-UCS2-V.bcmap', 'UniKS-UCS2-H.bcmap', 'UniKS-UCS2-V.bcmap'
].map((f) => './vendor/cmaps/' + f);

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './vendor/zip.min.js',
  './vendor/pdf.min.mjs',
  './vendor/pdf.worker.min.mjs',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  ...CMAP_FILES
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isVendor = url.pathname.includes('/vendor/');
  const isCore = !isVendor && (
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    /\.(html|css|js|mjs|webmanifest)$/.test(url.pathname)
  );

  if (isCore) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((c) => c.put(event.request, clone))
            );
            return res;
          }
          // Non-200 HTTP response: fall back to cache if available
          return caches.match(event.request).then((cached) => cached || res);
        })
        .catch(() =>
          caches.match(event.request).then((cached) => {
            if (cached) return cached;
            if (event.request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return Response.error();
          })
        )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          event.waitUntil(
            caches.open(CACHE_NAME).then((c) => c.put(event.request, clone))
          );
        }
        return res;
      });
    })
  );
});
