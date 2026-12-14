const VERSION = 'v2026-12-07T00-34-36-c2cb7b0';
const CACHE = 'show-tracker-assets-' + VERSION;
const ICONS = [
  '/assets/brand/v1/favicon.svg',
  '/assets/brand/v1/favicon-16x16.png',
  '/assets/brand/v1/favicon-32x32.png',
  '/assets/brand/v1/favicon.ico',
  '/assets/brand/v1/apple-touch-icon.png',
  '/assets/brand/v1/icon-192.png',
  '/assets/brand/v1/icon-512.png',
  '/assets/brand/v1/icon-maskable-192.png',
  '/assets/brand/v1/icon-maskable-512.png'
];
const host = self.location.hostname;
const local = host === 'localhost' || host.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(host) || host === '[::1]';
const retire = local || new URL(self.location.href).searchParams.has('retire');

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (!retire) {
      const cache = await caches.open(CACHE);
      await cache.addAll(ICONS.map((path) => new Request(path, { credentials: 'omit' })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('show-tracker-') && (retire || key !== CACHE))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
    if (retire) await self.registration.unregister();
  })());
});

// The retirement worker replaces old controllers without intercepting any requests.
if (!retire) {
  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    if (url.pathname.startsWith('/api/')) {
      event.respondWith(fetch(request).catch(() => Response.json(
        { error: 'You are offline. Please check your connection and try again.', offline: true },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      )));
      return;
    }

    if (request.method !== 'GET') return;
    if (request.mode === 'navigate') {
      event.respondWith(fetch(request).catch(() => new Response(
        '<!doctype html><html lang="en"><title>Show Tracker is offline</title><h1>You are offline</h1><p>Reconnect and reload to see your shows.</p></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
      )));
      return;
    }

    const icon = ICONS.includes(url.pathname);
    const immutableAsset = url.pathname.startsWith('/_next/static/') &&
      ['script', 'style', 'font', 'image'].includes(request.destination);
    if (!url.search && (icon || immutableAsset)) {
      event.respondWith(publicAsset(request, icon));
    }
  });
}

async function publicAsset(request, icon) {
  const publicRequest = new Request(request, { credentials: 'omit' });
  let response;
  try {
    response = await fetch(publicRequest);
  } catch {
    const cache = await caches.open(CACHE);
    return (await cache.match(publicRequest)) ?? Response.error();
  }

  const directives = response.headers.get('Cache-Control') ?? '';
  if (response.ok && !response.redirected && !/\b(?:private|no-store|no-cache)\b/i.test(directives) &&
      (icon || /\bimmutable\b/i.test(directives))) {
    const copy = response.clone();
    await caches.open(CACHE).then((cache) => cache.put(publicRequest, copy)).catch(() => {});
  }
  return response;
}
