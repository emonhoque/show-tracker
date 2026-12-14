// Bundle 7B (WP-C 6.1, DR-066 / DR-067): regression protection for the service worker's caching boundary. public/sw.js is
// run unmodified in a Node vm sandbox with a fake Cache Storage, fetch and event dispatch, so the behaviour (not just the
// text) is checked: nothing authenticated, navigational, RSC or cross-origin is ever stored; only the brand icons and
// immutable same-origin /_next/static assets without a query are; requests omit credentials; obsolete Show Tracker caches
// are removed. This does NOT replace the hosted checks (Cache Storage on a deployment, two-account switching, the HTTPS
// cookie attributes); those stay outstanding (see the Bundle 7B verification record).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
const ORIGIN = 'https://tracker.example.test'

class FakeRequest {
  constructor(input, init = {}) {
    const from = typeof input === 'string' ? { ...init, url: new URL(input, ORIGIN).href } : input
    this.url = from.url
    this.method = from.method ?? 'GET'
    this.mode = from.mode ?? 'cors'
    this.destination = from.destination ?? ''
    this.credentials = init.credentials ?? from.credentials ?? 'same-origin'
  }
}

function fakeResponse({ ok = true, redirected = false, cacheControl = null, status = 200 } = {}) {
  const headers = new Headers(cacheControl ? { 'Cache-Control': cacheControl } : {})
  const response = { ok, redirected, status, headers, clone: () => ({ ...response, cloned: true }) }
  return response
}

function sandbox({ host = 'tracker.example.test', search = '' } = {}) {
  const listeners = {}
  const store = new Map() // cache name -> Map(url -> response)
  const log = { puts: [], added: [], deleted: [], fetched: [], claimed: false, skipped: false, unregistered: false }
  const makeCache = (name) => {
    if (!store.has(name)) store.set(name, new Map())
    const entries = store.get(name)
    return {
      async put(request, response) { log.puts.push({ cache: name, url: request.url, credentials: request.credentials, response }); entries.set(request.url, response) },
      async match(request) { return entries.get(request.url) },
      async addAll(requests) { for (const request of requests) { log.added.push({ cache: name, url: request.url, credentials: request.credentials }); entries.set(request.url, fakeResponse()) } },
    }
  }
  const world = {
    caches: {
      open: async (name) => makeCache(name),
      keys: async () => [...store.keys()],
      delete: async (name) => { log.deleted.push(name); return store.delete(name) },
    },
    fetch: async (request) => { log.fetched.push(request); return world.next(request) },
    next: () => fakeResponse({ cacheControl: 'public, max-age=31536000, immutable' }),
    Request: FakeRequest,
    Response, // Response.json and Response.error() for the offline fallbacks
    URL,
    Headers,
    self: {
      location: { hostname: host, href: `https://${host}/sw.js${search}`, origin: ORIGIN },
      addEventListener: (type, handler) => { listeners[type] = handler },
      skipWaiting: async () => { log.skipped = true },
      clients: { claim: async () => { log.claimed = true } },
      registration: { unregister: async () => { log.unregistered = true } },
    },
  }
  vm.runInNewContext(source, world)
  const waitFor = async (handler, event = {}) => {
    let pending
    handler({ ...event, waitUntil: (promise) => { pending = promise } })
    await pending
  }
  return {
    world, log, store, listeners,
    install: () => waitFor(listeners.install),
    activate: () => waitFor(listeners.activate),
    async request(init) {
      const request = new FakeRequest(init.url, { ...init, credentials: undefined })
      let responded = null
      listeners.fetch?.({ request, respondWith: (value) => { responded = Promise.resolve(value) } })
      return { intercepted: responded !== null, response: responded ? await responded : null, request }
    },
  }
}

const boot = sandbox

const CURRENT = /^show-tracker-assets-v/
const currentCache = (box) => [...box.store.keys()].find((key) => CURRENT.test(key))

test('install precaches only the brand icons, without credentials, and activates at once', async () => {
  const box = boot()
  await box.install()
  // The versioned Tally icons (DEC-500, lib/brand/assets.ts); never the startup images, which iOS fetches once at install.
  assert.deepEqual(box.log.added.map((entry) => new URL(entry.url).pathname).sort(), [
    '/assets/brand/v1/apple-touch-icon.png', '/assets/brand/v1/favicon-16x16.png', '/assets/brand/v1/favicon-32x32.png',
    '/assets/brand/v1/favicon.ico', '/assets/brand/v1/favicon.svg', '/assets/brand/v1/icon-192.png', '/assets/brand/v1/icon-512.png',
    '/assets/brand/v1/icon-maskable-192.png', '/assets/brand/v1/icon-maskable-512.png',
  ])
  assert.ok(box.log.added.every((entry) => entry.credentials === 'omit'))
  assert.match(box.log.added[0].cache, CURRENT)
})

test('API requests are network-only: never cached, errors become a no-store offline reply', async () => {
  const box = boot()
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    const result = await box.request({ url: '/api/shows', method })
    assert.equal(result.intercepted, true, method)
    assert.equal(result.response.ok, true)
  }
  box.world.next = () => fakeResponse({ cacheControl: 'public, max-age=31536000, immutable' })
  await box.request({ url: '/api/me?x=1' })
  assert.deepEqual(box.log.puts, [], 'no API response is ever stored, whatever its headers')
  // Offline: a JSON 503 that must not be cached by the browser either.
  box.world.fetch = async () => { throw new TypeError('offline') }
  const offline = await box.request({ url: '/api/shows' })
  assert.equal(offline.response.status, 503)
  assert.equal(offline.response.headers.get('Cache-Control'), 'no-store')
  assert.equal((await offline.response.json()).offline, true)
  assert.deepEqual(box.log.puts, [])
})

test('navigations are network-only: never cached, with a no-store offline page', async () => {
  const box = boot()
  for (const url of ['/', '/shows', '/profile/recap?year=all', '/auth/callback?code=x']) {
    const result = await box.request({ url, mode: 'navigate', destination: 'document' })
    assert.equal(result.intercepted, true)
  }
  assert.deepEqual(box.log.puts, [])
  box.world.fetch = async () => { throw new TypeError('offline') }
  const offline = await box.request({ url: '/shows', mode: 'navigate', destination: 'document' })
  assert.equal(offline.response.status, 503)
  assert.equal(offline.response.headers.get('Cache-Control'), 'no-store')
  assert.match(await offline.response.text(), /You are offline/)
  assert.deepEqual(box.log.puts, [])
})

test('React Server Component payloads, data fetches, non-GET requests and other pages are not intercepted at all', async () => {
  const box = boot()
  const untouched = [
    { url: '/shows?_rsc=abc12', destination: '' }, // a client-side navigation fetches the RSC payload like this
    { url: '/shows', destination: '' },
    { url: '/_next/data/build/shows.json', destination: '' },
    { url: '/_next/static/chunks/page.js?_rsc=1', destination: 'script' }, // query string: never
    { url: '/_next/static/chunks/page.js', destination: 'document' }, // not a script, style, font or image
    { url: '/_next/static/chunks/page.js', destination: '' },
    { url: '/_next/image?url=%2Fa.png&w=64&q=75', destination: 'image' },
    { url: '/avatars/someone.png', destination: 'image' }, // not one of the brand icons
    { url: '/assets/other.png', destination: 'image' },
    { url: '/_next/static/chunks/page.js', destination: 'script', method: 'POST' },
    { url: '/assets/brand/v1/favicon.ico?v=2', destination: 'image' },
    { url: '/assets/favicon.ico', destination: 'image' }, // a legacy icon address (DEC-500): served, not precached
    { url: '/assets/brand/v1/splash/apple-splash-light-1206x2622.png', destination: 'image' }, // startup images: never cached
    { url: 'https://other.example.test/_next/static/chunks/page.js', destination: 'script' }, // cross-origin
    { url: 'https://cdn.example.test/assets/brand/v1/favicon.ico', destination: 'image' },
    { url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2026/12/1-a.jpg', destination: 'image' },
  ]
  for (const init of untouched) {
    const result = await box.request(init)
    assert.equal(result.intercepted, false, init.url)
  }
  assert.deepEqual(box.log.fetched, [])
  assert.deepEqual(box.log.puts, [])
})

test('only the icons and immutable /_next/static assets are stored, without credentials, and only when public and cacheable', async () => {
  const box = boot()
  const immutable = 'public, max-age=31536000, immutable'
  const attempt = async (init, response) => {
    box.world.next = () => response
    const before = box.log.puts.length
    const result = await box.request(init)
    assert.equal(result.intercepted, true, init.url)
    return box.log.puts.length - before
  }
  const script = { url: '/_next/static/chunks/app.js', destination: 'script' }

  // Stored: each of the four eligible kinds, and an icon with no cache header.
  for (const destination of ['script', 'style', 'font', 'image']) assert.equal(await attempt({ url: '/_next/static/x', destination }, fakeResponse({ cacheControl: immutable })), 1, destination)
  assert.equal(await attempt({ url: '/assets/brand/v1/favicon.ico', destination: 'image' }, fakeResponse()), 1)
  assert.equal(await attempt({ url: '/assets/brand/v1/apple-touch-icon.png', destination: 'image' }, fakeResponse({ cacheControl: 'public, max-age=60' })), 1)
  assert.ok(box.log.puts.every((entry) => entry.credentials === 'omit' && entry.cache.match(CURRENT)), 'every stored request omits credentials, in the current cache')
  assert.ok(box.log.fetched.every((request) => request.credentials === 'omit'), 'the network request omitted credentials too')

  // Refused: private, no-store, no-cache, not immutable, not ok, redirected.
  for (const [label, response] of [
    ['private', fakeResponse({ cacheControl: 'private, immutable' })],
    ['no-store', fakeResponse({ cacheControl: 'no-store, immutable' })],
    ['no-cache', fakeResponse({ cacheControl: 'no-cache, immutable' })],
    ['not immutable', fakeResponse({ cacheControl: 'public, max-age=31536000' })],
    ['no cache header', fakeResponse()],
    ['404', fakeResponse({ ok: false, status: 404, cacheControl: immutable })],
    ['500', fakeResponse({ ok: false, status: 500, cacheControl: immutable })],
    ['redirected', fakeResponse({ redirected: true, cacheControl: immutable })],
  ]) assert.equal(await attempt(script, response), 0, label)
  assert.equal(await attempt({ url: '/assets/brand/v1/favicon.ico', destination: 'image' }, fakeResponse({ cacheControl: 'private' })), 0, 'a private icon')
  assert.equal(await attempt({ url: '/assets/brand/v1/favicon.ico', destination: 'image' }, fakeResponse({ ok: false, status: 404 })), 0, 'a missing icon')
})

test('offline, a stored public asset is served; otherwise the request fails, never a stored page', async () => {
  const box = boot()
  box.world.next = () => fakeResponse({ cacheControl: 'public, max-age=31536000, immutable' })
  const first = await box.request({ url: '/_next/static/chunks/app.js', destination: 'script' })
  box.world.fetch = async () => { throw new TypeError('offline') }
  const again = await box.request({ url: '/_next/static/chunks/app.js', destination: 'script' })
  assert.equal(again.response.cloned, true, 'the stored copy')
  assert.ok(first.response)
  const missing = await box.request({ url: '/_next/static/chunks/never-seen.js', destination: 'script' })
  assert.equal(missing.response.type, 'error')
})

test('activation removes every obsolete Show Tracker cache, keeps the current one and other applications\' caches, then takes control', async () => {
  const box = boot()
  await box.install()
  const current = currentCache(box)
  for (const name of ['show-tracker-assets-v-old', 'show-tracker-v1-legacy', 'show-tracker-pages-v2', 'other-app-cache', 'workbox-precache']) box.store.set(name, new Map())
  await box.activate()
  assert.deepEqual(box.log.deleted.sort(), ['show-tracker-assets-v-old', 'show-tracker-pages-v2', 'show-tracker-v1-legacy'])
  assert.deepEqual([...box.store.keys()].sort(), [current, 'other-app-cache', 'workbox-precache'].sort())
  assert.equal(box.log.claimed, true)
  assert.equal(box.log.unregistered, false)
})

test('the retirement worker (local hosts, or ?retire) stores and intercepts nothing, deletes every Show Tracker cache and unregisters', async () => {
  for (const options of [{ host: 'localhost' }, { host: '127.0.0.1' }, { host: 'app.localhost' }, { host: 'tracker.example.test', search: '?retire' }]) {
    const box = boot(options)
    box.store.set('show-tracker-assets-v1', new Map())
    box.store.set('other-app-cache', new Map())
    await box.install()
    assert.deepEqual(box.log.added, [], JSON.stringify(options))
    await box.activate()
    assert.deepEqual([...box.store.keys()], ['other-app-cache'], JSON.stringify(options))
    assert.equal(box.log.unregistered, true)
    assert.equal(box.listeners.fetch, undefined, 'no fetch handler: requests pass straight through')
  }
})

test('contract: the worker has exactly one place that writes to a cache (public assets) and precaches only the icon list', () => {
  assert.equal([...source.matchAll(/\.put\(/g)].length, 1)
  assert.equal([...source.matchAll(/\.addAll\(/g)].length, 1)
  assert.match(source, /async function publicAsset[\s\S]*cache\.put\(publicRequest, copy\)/)
  assert.match(source, /credentials: 'omit'/)
  assert.doesNotMatch(source, /cache\.add\(|localStorage|cookie/i)
})
