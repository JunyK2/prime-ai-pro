/* Prime AI Pro — service worker. Static shell is offline-first; remote market data is never cached. */
const VERSION = 'prime-ai-pro-v1.0.0';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;
const CORE_ASSETS = [
  './', './index.html', './manifest.webmanifest', './assets/reference.css', './assets/app.css',
  './icons/icon-192.png', './icons/icon-512.png', './vendor/jszip.min.js', './src/data/master-prompt.txt',
  './src/js/app.js', './src/js/storage.js', './src/js/binance.js', './src/js/indicators.js',
  './src/js/collector.js', './src/js/parser.js', './src/js/market-chart-renderer.js',
  './src/js/exporter.js', './src/js/chart-overlays.js', './src/js/chart.js'
];
const CHART_CDN = 'https://cdn.jsdelivr.net/npm/lightweight-charts@5.4.0/dist/lightweight-charts.standalone.production.js';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const scopedAssets = CORE_ASSETS.map(path => new URL(path, self.registration.scope).href);
    await cache.addAll(scopedAssets);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('prime-ai-pro-') && ![SHELL_CACHE, RUNTIME_CACHE].includes(key)).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Do not cache Binance responses: stale market data must never look live.
  if (url.hostname === 'fapi.binance.com' || url.hostname.endsWith('.binance.com')) return;

  if (url.href === CHART_CDN) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return new Response('Lightweight Charts ainda não está disponível offline. Abra o Prime AI Pro uma vez com internet para armazenar a biblioteca.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    const path = url.pathname;
    const isPrompt = path.endsWith('/src/data/master-prompt.txt');
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      if (isPrompt) {
        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          return (await cache.match(request)) || new Response('', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }
      }
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok && request.url.startsWith(self.location.origin)) await cache.put(request, response.clone());
        return response;
      } catch {
        if (request.mode === 'navigate') return (await cache.match(new URL('./index.html', self.registration.scope).href)) || Response.error();
        return Response.error();
      }
    })());
  }
});
