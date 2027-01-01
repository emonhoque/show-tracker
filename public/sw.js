const VERSION = 'v2026-12-07T00-34-36-c2cb7b0';
const ASSETS = 'show-tracker-assets-' + VERSION;
// The offline page and the scripts it needs, stored together per version so it never mixes builds (FT-0275).
const SHELL = 'show-tracker-shell-' + VERSION;
// Posters of the member's saved shows: written by the page (lib/offline/store.ts), only read here, cleared at sign-out.
const ART = 'show-tracker-offline-art';
// The posters and artist pictures the pages showed, by an address that names one picture for ever. Not per version: a deployment
// changes no picture. Emptied at sign-out (lib/kept/store.ts). The second name exists while saving is turned off on this device.
const PICTURES = 'show-tracker-pictures';
const PICTURES_OFF = 'show-tracker-pictures-off';
const SHELL_PATH = '/offline';
// The last entry written to a shell cache: a cache without it is incomplete and never used.
const SHELL_READY = '/__offline-shell-ready';
// How long a page request may take before the saved copy is shown instead (a crowded venue's "connected, but nothing
// arrives"). Shorter right after a failure, so moving around offline never waits on the network twice.
const NAVIGATION_TIMEOUT_MS = 4000;
const NAVIGATION_TIMEOUT_AFTER_FAILURE_MS = 1500;
const FAILURE_MEMORY_MS = 60000;
// A page that is late although this site answers is waited for longer: the connection works, and a server that was idle needs a
// moment to start. The site is asked for one small file while the page is still on its way.
const ASK_SITE_AFTER_MS = 2500;
const SLOW_SERVER_TIMEOUT_MS = 6000;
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

/*
 * Caching boundary (DR-053, SEC-012, FT-0275). Stored: the brand icons, immutable /_next/static files, and one offline page
 * that holds no member data (a static build, the same with or without a session). Never stored: any page a member requests, React Server Component
 * payloads, /api/* answers, /auth/*, anything sent with a method other than GET. The member's own saved copy is not here: it
 * is in the page's own storage, written by the signed-in page (lib/offline). Kept as well: posters and Spotify artwork in the sizes the
 * pages asked for (/_next/image), whose addresses name one public file for ever; never merchandise, never a proxied picture. Offline the application is read-only; this worker never
 * queues, retries or replays a request.
 */

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (!retire) {
      const cache = await caches.open(ASSETS);
      // Best effort too: an icon that cannot be fetched (a Preview's sign-in gate, a brief outage) must not stop the worker
      // installing, or a member would get no offline page at all.
      await cache.addAll(ICONS.map((path) => new Request(path, { credentials: 'same-origin' }))).catch(() => {});
      // Best effort: without it the previous offline page stays in use (activate keeps it) and it is retried later.
      await storeShellOnce().catch(() => {});
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const keepShell = retire ? null : await newestReadyShell(keys);
    currentShell = keepShell;
    await Promise.all(keys
      .filter((key) => key.startsWith('show-tracker-') && (retire || (![ASSETS, ART, PICTURES, PICTURES_OFF].includes(key) && key !== keepShell)))
      .map((key) => caches.delete(key)));
    // Navigation preload stays off (and is switched off where an earlier build turned it on): with it on, Firefox fails a
    // page request whose connection is reset instead of letting this worker answer it with the offline page.
    if (self.registration.navigationPreload) await self.registration.navigationPreload.disable().catch(() => {});
    await self.clients.claim();
    if (retire) await self.registration.unregister();
  })());
});

// The retirement worker replaces old controllers without intercepting any requests.
if (!retire) {
  // The page asks after it saved a copy: store the offline page if this version does not have it yet.
  self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'offline-shell') event.waitUntil(ensureShell());
    // "Open the full app" on the offline page: the next page request waits for the network, however slow, so a member who
    // is online is never sent back to the offline page by the timeout. A real failure still shows it.
    if (event.data && event.data.type === 'wait-for-network') {
      waitForNetworkUntil = Date.now() + 15000;
      if (event.ports && event.ports[0]) event.ports[0].postMessage('ok');
    }
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    if (url.origin !== self.location.origin) {
      // A saved poster, offline: served from the copy the page stored. Nothing is written here.
      if (request.method === 'GET' && request.destination === 'image' && /\.public\.blob\.vercel-storage\.com$/.test(url.hostname)) {
        event.respondWith(savedArtwork(request));
      }
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      // File uploads go straight to the network. When a worker sends a request with a picked file again, iOS 26.5 and
      // later deliver an empty body (WebKit bug 319985). The page reports a lost connection itself.
      if (/^(?:multipart|image)\//i.test(request.headers.get('content-type') || '')) return;
      event.respondWith(fetch(request).catch(() => Response.json(
        { error: 'You’re offline. Connect to the internet to make changes.', offline: true },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      )));
      return;
    }

    if (request.method !== 'GET') return;
    const picture = request.destination === 'image' && pictureKey(url);
    if (picture) {
      event.respondWith(keptPicture(event, picture));
      return;
    }
    if (request.mode === 'navigate') {
      event.respondWith(navigation(event));
      return;
    }
    // React Server Component payloads are never answered here: when one fails the router loads the page in full, and that
    // page request gets the offline page.
    if (url.searchParams.has('_rsc') || request.headers.get('RSC') === '1') return;

    const icon = ICONS.includes(url.pathname);
    const immutableAsset = url.pathname.startsWith('/_next/static/') &&
      ['script', 'style', 'font', 'image'].includes(request.destination);
    // Vercel may add ?dpl=<deployment> to a static file; any other query string is never cached.
    const search = [...url.searchParams.keys()];
    const plain = !url.search || (immutableAsset && search.length === 1 && search[0] === 'dpl');
    if (plain && (icon || immutableAsset)) {
      event.respondWith(immutableAsset ? staticAsset(request) : publicAsset(request, icon));
    }
  });
}

// ---- Page requests -------------------------------------------------------------------------------------------------------

let lastFailure = 0;
let waitForNetworkUntil = 0;

const OFFLINE_PAGE = '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Show Tracker is offline</title><h1>You’re offline</h1><p>Reconnect and reload to see your shows.</p></html>';

function fixedOfflinePage() {
  return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/**
 * Network first, never stored. If the network fails, or nothing arrives within the timeout, the stored offline page answers
 * at the address that was asked for; it then draws that address from the member's saved copy. A page that is late while the
 * site itself answers gets more time: that is a slow server, not a missing connection. Sign-in and callback pages
 * always need the network.
 */
async function navigation(event) {
  const { request } = event;
  const url = new URL(request.url);
  const network = fetch(request);
  // A late answer is still received (and discarded) rather than cancelled half-way.
  event.waitUntil(network.then(() => {}, () => {}));
  if (url.pathname.startsWith('/auth/')) return network.catch(fixedOfflinePage);
  // The shorter wait follows a request that really failed, never one that was only slow: a slow server must not keep an
  // online member on the offline page. A late answer clears it; a late failure sets it.
  network.then(() => { lastFailure = 0; }, () => { lastFailure = Date.now(); });
  if (Date.now() < waitForNetworkUntil) {
    waitForNetworkUntil = 0;
    return network.catch(async () => (await storedShell()) || fixedOfflinePage());
  }
  const offline = self.navigator && self.navigator.onLine === false;
  const recent = Date.now() - lastFailure < FAILURE_MEMORY_MS;
  const site = offline || recent ? null : askSite(network);
  let answer = offline ? null : await within(network, recent ? NAVIGATION_TIMEOUT_AFTER_FAILURE_MS : NAVIGATION_TIMEOUT_MS);
  if (!answer && site && site.answers) answer = await within(network, SLOW_SERVER_TIMEOUT_MS);
  if (answer) return answer;
  if (offline) lastFailure = Date.now();
  const shell = await storedShell();
  if (shell) return shell;
  // No offline page stored yet: wait for the network after all, then the fixed page.
  return network.catch(fixedOfflinePage);
}

/** Whether this site answers while a page is late: its own script from the CDN, never stored; a sign-in page of a network does not count. */
function askSite(network) {
  const site = { answers: false };
  const timer = setTimeout(() => {
    fetch(new Request('/sw.js', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', redirect: 'error' }))
      .then((response) => { site.answers = response.ok; }, () => {});
  }, ASK_SITE_AFTER_MS);
  const arrived = () => clearTimeout(timer);
  network.then(arrived, arrived);
  return site;
}

/** The response if it arrives in time, or null after the timeout or a failure. */
function within(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then((response) => { clearTimeout(timer); resolve(response); }, () => { clearTimeout(timer); resolve(null); });
  });
}

// ---- The offline page ----------------------------------------------------------------------------------------------------

/** Every /_next/static file named in the page, and the fonts and images its style sheets name. */
function staticPaths(text, base) {
  const paths = new Set();
  for (const match of text.matchAll(/\/_next\/static\/[A-Za-z0-9_\-./~%@]+/g)) paths.add(match[0].replace(/[.]+$/, ''));
  // A picture written into the style sheet itself (data:) may name a part of its own drawing, url(%23g): that is not a file.
  const files = text.replace(/"data:[^"]*"|'data:[^']*'/g, '""');
  for (const match of files.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    if (/^(?:#|%23|data:)/i.test(match[1])) continue;
    try {
      const resolved = new URL(match[1], base);
      if (resolved.origin === self.location.origin && resolved.pathname.startsWith('/_next/static/')) paths.add(resolved.pathname);
    } catch {
      // Not a URL: ignored.
    }
  }
  return [...paths];
}

/**
 * A public file of this site. Sent with this site's cookies (same-origin), as the page's own requests are: a protected Vercel
 * Preview admits a request only with its sign-in cookie, and without it every file is redirected away and nothing could be
 * stored. The files are public and static, so the answer is the same with or without a member's session; a redirect is
 * refused and only this site's own answer is kept.
 */
async function fetchPublic(path) {
  const response = await fetch(new Request(path, { credentials: 'same-origin', cache: 'no-cache', redirect: 'error' }));
  if (!response.ok || response.redirected || response.type !== 'basic') throw new Error('Not stored: ' + path);
  return response;
}

/**
 * Stores the offline page and the files it needs in this version's shell cache: the page is a static build that reads no
 * session (app/offline/page.tsx, force-static, outside the proxy), so it is never anyone's page; it is checked, and re-created without a redirect (iOS refuses a page
 * answered from a redirected response). The ready marker is written last; anything incomplete is deleted.
 */
async function storeShell() {
  const page = await fetchPublic(SHELL_PATH);
  if (!/text\/html/.test(page.headers.get('Content-Type') || '')) throw new Error('The offline page is not HTML');
  const html = await page.text();
  const cache = await caches.open(SHELL);
  try {
    const fetched = new Map();
    const files = staticPaths(html, self.location.origin + SHELL_PATH);
    for (const path of files) {
      if (!path.endsWith('.css')) continue;
      const sheet = await fetchPublic(path);
      fetched.set(path, sheet.clone());
      for (const inner of staticPaths(await sheet.text(), self.location.origin + path)) if (!files.includes(inner)) files.push(inner);
    }
    const entries = await Promise.all(files.map(async (path) => [path, fetched.get(path) || await fetchPublic(path)]));
    for (const [path, response] of entries) await cache.put(new Request(path), response);
    await cache.put(new Request(SHELL_PATH), new Response(html, {
      status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
    }));
    await cache.put(new Request(SHELL_READY), new Response(JSON.stringify({ version: VERSION, files: files.length })));
    currentShell = null;
  } catch (error) {
    await caches.delete(SHELL);
    throw error;
  }
}

async function isReady(name) {
  const cache = await caches.open(name);
  return Boolean(await cache.match(new Request(SHELL_READY)));
}

/** This version's complete shell cache, else the newest complete older one (an install that could not store its own). */
async function newestReadyShell(keys) {
  const shells = keys.filter((key) => key.startsWith('show-tracker-shell-')).sort().reverse();
  if (shells.includes(SHELL) && await isReady(SHELL)) return SHELL;
  for (const name of shells) if (await isReady(name)) return name;
  return null;
}

// The shell cache in use, remembered while this worker runs (a restarted worker looks it up again).
let currentShell = null;

async function shellName() {
  currentShell = currentShell || await newestReadyShell(await caches.keys());
  return currentShell;
}

async function storedShell() {
  const name = await shellName();
  if (!name) return null;
  const cache = await caches.open(name);
  return (await cache.match(new Request(SHELL_PATH))) || null;
}

// One store at a time (install, and the pages' requests from several tabs), so one run never deletes what another finished.
let storing = null;
function storeShellOnce() {
  storing = storing || storeShell().finally(() => { storing = null; });
  return storing;
}

async function ensureShell() {
  if (await isReady(SHELL)) return;
  await storeShellOnce().catch(() => {});
}

// ---- Files ---------------------------------------------------------------------------------------------------------------

/** A hashed /_next/static file: never changes under its name, so a stored copy is served first. Keyed without the query. */
async function staticAsset(request) {
  const url = new URL(request.url);
  const key = new Request(url.origin + url.pathname);
  for (const name of [await shellName(), ASSETS]) {
    if (!name) continue;
    const stored = await (await caches.open(name)).match(key);
    if (stored) return stored;
  }
  return publicAsset(request, false, key);
}

// Web Push (FT-0227). Isolation: these handlers never read or write the cache, never call fetch and never use any browser
// storage. A push shows exactly the text the server chose (already reduced to a generic line when the member turned off
// lock-screen details); a tap opens a path inside this application: the open window is told the path and nothing else, and opens
// it as it opens any link (components/offline/useNotificationOpens.ts); one that does not answer is loaded at that address. Nothing about the member's data is stored here.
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

/** Brings the window to the front and asks it to open the address itself; false when it does not say so in time. */
async function openedInside(client, target) {
  if (typeof client.postMessage !== 'function' || typeof MessageChannel !== 'function') return false;
  await client.focus(); // first: iOS lets a window in the background do nothing, not even answer
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => { port1.close(); resolve(false); }, 1000);
    port1.onmessage = (event) => { clearTimeout(timer); port1.close(); resolve(event.data === 'opening'); };
    client.postMessage({ type: 'open-path', path: target.slice(self.location.origin.length) }, [port2]);
  });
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
      const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .filter((client) => new URL(client.url).origin === self.location.origin);
      // The window in front, where there are several.
      windows.sort((a, b) => Number(b.focused === true) - Number(a.focused === true));
      for (const client of windows) {
        try {
          if (await openedInside(client, target)) return;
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

async function publicAsset(request, icon, key) {
  const publicRequest = new Request(request, { credentials: 'same-origin' });
  let response;
  try {
    response = await fetch(publicRequest);
  } catch {
    const cache = await caches.open(ASSETS);
    return (await cache.match(key || publicRequest)) ?? Response.error();
  }

  const directives = response.headers.get('Cache-Control') ?? '';
  if (response.ok && !response.redirected && !/\b(?:private|no-store|no-cache)\b/i.test(directives) &&
      (icon || /\bimmutable\b/i.test(directives))) {
    const copy = response.clone();
    await caches.open(ASSETS).then((cache) => cache.put(key || publicRequest, copy)).catch(() => {});
  }
  return response;
}

/** A poster the page saved for offline use; otherwise the network, untouched. */
async function savedArtwork(request) {
  try {
    const stored = await (await caches.open(ART)).match(request.url);
    if (stored) return stored;
  } catch {
    // Storage unavailable: the network decides.
  }
  return fetch(request);
}

// ---- Pictures ------------------------------------------------------------------------------------------------------------

// The host answers an optimized picture with `max-age=0, must-revalidate`, so without this every poster is asked for again each time the
// application is opened. A replaced poster is a new upload with a new address, so a stored one can never be the wrong picture.
const PICTURE_DAY = 86400000;
const PICTURE_DAYS = 30; // since it was last shown
const MAX_PICTURES = 1500;
const MAX_PICTURE_BYTES = 1500000;
const MAX_PICTURES_BYTES = 150000000; // all of them together
const KEPT_AT = 'X-Kept-At';
const KEPT_SIZE = 'X-Kept-Size';
// In the assets cache: when the pictures were last cleaned up, so that a worker started again does not do it at once.
const PICTURES_CLEANED = '/__pictures-cleaned';

// The folders of pictures everybody sees (lib/blob-paths.ts): shows, artists, venues, groups and festivals. Never merchandise or profile pictures.
const SHARED_PICTURES = /^\/(?:posters|artists|venues|groups|festivals)\//;

/** The key of a picture that may be kept: one of this site's optimized shared or Spotify pictures, whatever deployment asks. Else null. */
function pictureKey(url) {
  if (url.pathname !== '/_next/image') return null;
  const names = [...url.searchParams.keys()].filter((name) => name !== 'dpl');
  if (names.length !== 3 || !['url', 'w', 'q'].every((name) => names.includes(name))) return null;
  let source;
  try { source = new URL(url.searchParams.get('url')); } catch { return null; } // a file of this site
  if (source.protocol !== 'https:' || source.search) return null;
  const shared = /\.public\.blob\.vercel-storage\.com$/.test(source.hostname) && SHARED_PICTURES.test(source.pathname);
  if (!shared && !(source.hostname === 'i.scdn.co' && source.pathname.startsWith('/image/'))) return null;
  return url.origin + '/_next/image?' + ['url', 'w', 'q'].map((name) => name + '=' + encodeURIComponent(url.searchParams.get(name))).join('&');
}

/** The stored picture at once, else the network's, which is stored behind it. Storage that fails leaves the network alone. */
async function keptPicture(event, key) {
  // Opened before anything is downloaded: signing out deletes the cache, and a picture that arrives afterwards then goes into
  // the deleted one, which nothing can read, instead of creating it again.
  let cache = null;
  try {
    cache = await caches.open(PICTURES);
    const stored = await cache.match(key);
    if (stored) {
      // Its place in the cache is when it was last used: written again once a day, it moves to the end.
      if (Date.now() - Number(stored.headers.get(KEPT_AT)) > PICTURE_DAY) event.waitUntil(keepPicture(cache, key, stored.clone()));
      return stored;
    }
  } catch {
    // Storage unavailable.
  }
  const response = await fetch(event.request);
  const type = response.headers.get('Content-Type') || '';
  if (cache && response.status === 200 && response.type === 'basic' && !response.redirected && /^image\/(?:webp|avif|jpeg|png|gif)\b/.test(type)) {
    event.waitUntil(keepPicture(cache, key, response.clone()));
  }
  return response;
}

// One clean-up at a time: two that overlap would count pictures the other has already deleted.
let pruning = null;
function prunePicturesOnce(cache, limit) {
  pruning = pruning || prunePictures(cache, limit).finally(() => { pruning = null; });
  return pruning;
}

async function cleanedToday() {
  const noted = await (await caches.open(ASSETS)).match(new Request(PICTURES_CLEANED));
  return Boolean(noted) && Date.now() - Number(noted.headers.get(KEPT_AT)) < PICTURE_DAY;
}

// Cleaned up with every fiftieth picture stored, and with the first one after a start if that was not done today.
let sincePruned = 0;
let justStarted = true;
async function lookAfterPictures(cache) {
  const first = justStarted;
  justStarted = false;
  sincePruned += 1;
  if (sincePruned < 50 && !(first && !(await cleanedToday()))) return;
  sincePruned = 0;
  await prunePicturesOnce(cache, MAX_PICTURES);
  await (await caches.open(ASSETS)).put(new Request(PICTURES_CLEANED), new Response('', { headers: { [KEPT_AT]: String(Date.now()) } }));
}

async function keepPicture(cache, key, response) {
  try {
    if (await caches.has(PICTURES_OFF)) return;
    const body = await response.blob();
    if (body.size === 0 || body.size > MAX_PICTURE_BYTES) return;
    // Without the host's Vary: Accept, which would keep a stored picture from being found.
    await cache.put(key, new Response(body, { headers: {
      'Content-Type': response.headers.get('Content-Type'), 'X-Content-Type-Options': 'nosniff', [KEPT_AT]: String(Date.now()), [KEPT_SIZE]: String(body.size)
    } }));
    await lookAfterPictures(cache);
  } catch (error) {
    // A full device: the half used longest ago makes room; this picture is kept the next time it is shown.
    if (error && error.name === 'QuotaExceededError') await prunePicturesOnce(cache, 0.5).catch(() => {});
  }
}

/** Deletes from the front, where the pictures used longest ago are: down to `limit` (below 1: that share) and to the bytes, and every one past its days. */
async function prunePictures(cache, limit) {
  const keys = await cache.keys();
  const found = await Promise.all(keys.map(async (key) => {
    const stored = await cache.match(key);
    return stored ? { key, at: Number(stored.headers.get(KEPT_AT)), size: Number(stored.headers.get(KEPT_SIZE)) || 0 } : null;
  }));
  // A picture deleted meanwhile (sign-out, a full device) is not counted.
  const pictures = found.filter(Boolean);
  let surplus = pictures.length - (limit < 1 ? Math.floor(pictures.length * limit) : limit);
  let bytes = pictures.reduce((sum, { size }) => sum + size, 0);
  for (const { key, at, size } of pictures) {
    if (surplus <= 0 && bytes <= MAX_PICTURES_BYTES && Date.now() - at <= PICTURE_DAYS * PICTURE_DAY) return;
    await cache.delete(key);
    surplus -= 1;
    bytes -= size;
  }
}
