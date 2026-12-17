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

// Web Push (FT-0227). Isolation: these handlers never read or write the cache, never call fetch and never use any browser
// storage. A push shows exactly the text the server chose (already reduced to a generic line when the member turned off
// lock-screen details); a tap opens a path inside this application. Nothing about the member's data is stored here.
// Every push must show a notification (userVisibleOnly): a message this code cannot read still shows a generic one.
const GENERIC_TITLE = 'Show Tracker';
const GENERIC_BODY = 'You have a new notification.';
const FALLBACK_PATH = '/notifications';

function safePath(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^\/(?![/\\])/.test(value) || /[\u0000-\u001f]/.test(value)) return FALLBACK_PATH;
  return value;
}

function readPush(event) {
  let data = null;
  try { data = event.data ? event.data.json() : null; } catch { data = null; }
  if (!data || typeof data !== 'object') data = {};
  const text = (value, fallback, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback);
  return {
    title: text(data.title, GENERIC_TITLE, 100),
    body: text(data.body, GENERIC_BODY, 200),
    url: safePath(data.url),
    tag: typeof data.tag === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(data.tag) ? data.tag : undefined
  };
}

if (!retire) {
  self.addEventListener('push', (event) => {
    const message = readPush(event);
    event.waitUntil(self.registration.showNotification(message.title, {
      body: message.body,
      icon: '/assets/brand/v1/icon-192.png',
      badge: '/assets/brand/v1/favicon-32x32.png',
      tag: message.tag,
      data: { url: message.url }
    }));
  });

  self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;
    event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        try {
          const navigated = 'navigate' in client ? await client.navigate(target) : null;
          await (navigated || client).focus();
          return;
        } catch {
          // Fall through to opening a new window.
        }
      }
      await self.clients.openWindow(target);
    })());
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
