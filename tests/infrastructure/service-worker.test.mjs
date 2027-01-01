// The service worker's caching boundary (DR-053, SEC-012) and its offline page (FT-0275). public/sw.js runs unmodified in a
// Node vm sandbox with a fake Cache Storage, fetch, timers and event dispatch, so the behaviour (not just the text) is checked:
// no page a member requests, no RSC payload, no API answer and nothing cross-origin is ever stored; the brand icons, immutable
// /_next/static files and one member-free offline page (a static build, with exactly the files it names) are;
// a failed or slow page request is answered with that page; obsolete caches are removed and an incomplete offline page is
// never used. The hosted checks (Cache Storage on a deployment, two-account switching, an installed iPhone offline) are
// recorded separately (the V2.1.2 offline record).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

// Line endings normalised: a Windows checkout has CRLF, CI has LF, and the source checks below must mean the same on both.
const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const ORIGIN = 'https://tracker.example.test'

class FakeRequest {
  constructor(input, init = {}) {
    const from = typeof input === 'string' ? { ...init, url: new URL(input, ORIGIN).href } : input
    this.url = from.url
    this.method = init.method ?? from.method ?? 'GET'
    this.mode = init.mode ?? from.mode ?? 'cors'
    this.destination = init.destination ?? from.destination ?? ''
    this.credentials = init.credentials ?? from.credentials ?? 'same-origin'
    this.redirect = init.redirect ?? from.redirect ?? 'follow'
    this.headers = new Headers(init.headers ?? from.headers ?? {})
  }
}

function fakeResponse({ ok = true, redirected = false, cacheControl = null, status = 200, type = 'basic', contentType = null, body = '' } = {}) {
  const headers = new Headers({ ...(cacheControl ? { 'Cache-Control': cacheControl } : {}), ...(contentType ? { 'Content-Type': contentType } : {}) })
  const response = { ok, redirected, status, type, headers, body, text: async () => body, blob: async () => new Blob([body]), clone: () => ({ ...response, cloned: true }) }
  return response
}

const IMMUTABLE = 'public, max-age=31536000, immutable'
// What the built offline page names: its scripts and style sheet (one with ?dpl=), and the font that style sheet names.
const SHELL_HTML = '<!doctype html><link rel="stylesheet" href="/_next/static/chunks/app.css"><script src="/_next/static/chunks/main.js"></script>'
  + '<script>self.__next_f.push([1,"0:[\\"/_next/static/chunks/page.js\\"]"])</script>'
const SHELL_CSS = '@font-face{src:url(../media/satoshi.woff2)}body{background:url("/assets/brand/v1/favicon.svg")}'
function site(request) {
  const path = new URL(request.url).pathname
  if (path === '/offline') return fakeResponse({ contentType: 'text/html; charset=utf-8', body: SHELL_HTML, cacheControl: 's-maxage=31536000' })
  if (path === '/_next/static/chunks/app.css') return fakeResponse({ contentType: 'text/css', body: SHELL_CSS, cacheControl: IMMUTABLE })
  return fakeResponse({ cacheControl: IMMUTABLE })
}

function sandbox({ host = 'tracker.example.test', search = '', onLine = true } = {}) {
  const listeners = {}
  const store = new Map() // cache name -> Map(url -> response)
  const log = { puts: [], added: [], deleted: [], fetched: [], delays: [], claimed: false, skipped: false, unregistered: false, preload: false }
  const makeCache = (name) => {
    if (!store.has(name)) store.set(name, new Map())
    const entries = store.get(name)
    const key = (request) => (typeof request === 'string' ? new URL(request, ORIGIN).href : request.url)
    return {
      async put(request, response) { log.puts.push({ cache: name, url: key(request), credentials: request.credentials, response }); if (world.full) throw new DOMException('Full', 'QuotaExceededError'); entries.delete(key(request)); entries.set(key(request), response) },
      // Like Cache Storage, every match of a real Response is a fresh copy whose body can be read.
      async match(request) { const found = entries.get(key(request)); return found instanceof Response ? found.clone() : found },
      async keys() { return [...entries.keys()].map((url) => new FakeRequest(url)) },
      async delete(request) { return entries.delete(key(request)) },
      async addAll(requests) { for (const request of requests) { log.added.push({ cache: name, url: request.url, credentials: request.credentials }); entries.set(request.url, fakeResponse()) } },
    }
  }
  const world = {
    caches: {
      open: async (name) => makeCache(name),
      keys: async () => [...store.keys()],
      has: async (name) => store.has(name),
      delete: async (name) => { log.deleted.push(name); return store.delete(name) },
    },
    fetch: async (request) => { log.fetched.push(request); return world.next(request) },
    next: site,
    // Timers run 100 times faster: the four-second page timeout takes 40 ms here.
    // Every delay the worker asks for is noted, so tests can check the wait it chose without timing it under load.
    setTimeout: (fn, ms) => { log.delays.push(ms); return setTimeout(fn, ms / 100) },
    clearTimeout,
    Date: class extends Date { static now() { return Date.now() + world.later } },
    later: 0,
    Request: FakeRequest,
    Response, // the offline replies and the stored offline page
    URL,
    Headers,
    Promise,
    JSON,
    self: {
      location: { hostname: host, href: `https://${host}/sw.js${search}`, origin: ORIGIN },
      navigator: { onLine },
      addEventListener: (type, handler) => { listeners[type] = handler },
      skipWaiting: async () => { log.skipped = true },
      clients: { claim: async () => { log.claimed = true } },
      registration: {
        unregister: async () => { log.unregistered = true },
        navigationPreload: { disable: async () => { log.preload = 'off' } },
      },
    },
  }
  vm.runInNewContext(source, world)
  const waitFor = async (handler, event = {}) => {
    const pending = []
    handler({ ...event, waitUntil: (promise) => { pending.push(promise) } })
    await Promise.all(pending)
  }
  return {
    world, log, store, listeners,
    install: () => waitFor(listeners.install),
    activate: () => waitFor(listeners.activate),
    message: (data) => waitFor(listeners.message, { data }),
    async request(init) {
      const request = new FakeRequest(init.url, { ...init, credentials: undefined })
      let responded = null
      const kept = []
      listeners.fetch?.({ request, preloadResponse: init.preload ?? Promise.resolve(undefined), respondWith: (value) => { responded = Promise.resolve(value) }, waitUntil: (promise) => kept.push(promise) })
      return { intercepted: responded !== null, response: responded ? await responded : null, request, kept }
    },
  }
}

const boot = sandbox
const ASSETS = /^show-tracker-assets-v/
const SHELL = /^show-tracker-shell-v/
const cacheNamed = (box, pattern) => [...box.store.keys()].find((key) => pattern.test(key))
const navigate = (url, extra = {}) => ({ url, mode: 'navigate', destination: 'document', ...extra })
const offlineNetwork = (box) => { box.world.fetch = async (request) => { box.log.fetched.push(request); throw new TypeError('offline') } }

// ---- Install and the offline page -----------------------------------------------------------------------------------------

test('install precaches the brand icons and the member-free offline page with exactly the files it names, then activates at once', async () => {
  const box = boot()
  await box.install()
  assert.deepEqual(box.log.added.map((entry) => new URL(entry.url).pathname).sort(), [
    '/assets/brand/v1/apple-touch-icon.png', '/assets/brand/v1/favicon-16x16.png', '/assets/brand/v1/favicon-32x32.png',
    '/assets/brand/v1/favicon.ico', '/assets/brand/v1/favicon.svg', '/assets/brand/v1/icon-192.png', '/assets/brand/v1/icon-512.png',
    '/assets/brand/v1/icon-maskable-192.png', '/assets/brand/v1/icon-maskable-512.png',
  ])
  assert.ok(box.log.added.every((entry) => entry.credentials === 'same-origin' && ASSETS.test(entry.cache)))
  const shell = box.store.get(cacheNamed(box, SHELL))
  assert.deepEqual([...shell.keys()].map((url) => new URL(url).pathname).sort(), [
    '/__offline-shell-ready', '/_next/static/chunks/app.css', '/_next/static/chunks/main.js', '/_next/static/chunks/page.js',
    '/_next/static/media/satoshi.woff2', '/offline',
  ], 'the page, its scripts and style sheet, the font the sheet names, and the ready marker; never a file outside /_next/static')
  // Same-origin, as the page's own requests: a protected Preview admits nothing without its sign-in cookie.
  assert.ok(box.log.fetched.every((request) => request.credentials === 'same-origin'), 'the offline page\'s files are this site\'s, with its cookies')
  assert.equal(box.log.fetched.find((request) => request.url.endsWith('/offline')).redirect, 'error', 'a redirected page is never stored')
  assert.equal(box.log.puts.at(-1).url, `${ORIGIN}/__offline-shell-ready`, 'the ready marker is written last')
  const page = shell.get(`${ORIGIN}/offline`)
  assert.equal(page.status, 200)
  assert.equal(page.redirected, false)
  assert.equal(await page.text(), SHELL_HTML)
  assert.equal(box.log.skipped, true)
})

test('a picture drawn inside a style sheet names no file: the offline page is stored all the same', async () => {
  const box = boot()
  const drawn = SHELL_CSS + '.a{background:url("data:image/svg+xml,%3Csvg%3E%3Crect fill=\'url(%23g)\'/%3E%3C/svg%3E")}.b{fill:url(#h)}.c{background:url(data:image/png;base64,AAAA)}'
  box.world.next = (request) => {
    const path = new URL(request.url).pathname
    if (path.endsWith('app.css')) return fakeResponse({ contentType: 'text/css', body: drawn, cacheControl: IMMUTABLE })
    return /%23|%22|#/.test(path) ? fakeResponse({ ok: false, status: 404 }) : site(request)
  }
  await box.install()
  assert.ok(cacheNamed(box, SHELL), 'the offline page is stored')
  assert.ok([...box.store.get(cacheNamed(box, SHELL)).keys()].some((url) => url.endsWith('/media/satoshi.woff2')), 'with the font the sheet really names')
  assert.equal(box.log.fetched.some((request) => /%23|data:/.test(request.url)), false)
})

test('an offline page that cannot be stored whole leaves no shell cache, and the install still succeeds', async () => {
  for (const [label, next] of [
    ['a script fails', (request) => (request.url.endsWith('main.js') ? fakeResponse({ ok: false, status: 404 }) : site(request))],
    ['the page redirects', (request) => (request.url.endsWith('/offline') ? fakeResponse({ redirected: true, contentType: 'text/html' }) : site(request))],
    ['the page is not HTML', (request) => (request.url.endsWith('/offline') ? fakeResponse({ contentType: 'application/json', body: '{}' }) : site(request))],
    ['the page is opaque', (request) => (request.url.endsWith('/offline') ? fakeResponse({ type: 'opaque', contentType: 'text/html' }) : site(request))],
  ]) {
    const box = boot()
    box.world.next = next
    await box.install()
    assert.equal(cacheNamed(box, SHELL), undefined, label)
    assert.equal(box.log.skipped, true, label)
  }
})

test('a page asking after it saved a copy makes the worker store a missing offline page, and nothing when it is stored', async () => {
  const box = boot()
  box.world.next = (request) => (request.url.endsWith('/offline') ? fakeResponse({ ok: false, status: 500 }) : site(request))
  await box.install()
  assert.equal(cacheNamed(box, SHELL), undefined)
  box.world.next = site
  await box.message({ type: 'offline-shell' })
  assert.ok(cacheNamed(box, SHELL))
  const fetches = box.log.fetched.length
  await box.message({ type: 'offline-shell' })
  assert.equal(box.log.fetched.length, fetches)
  await box.message({ type: 'something-else' })
})

// ---- Page requests ----------------------------------------------------------------------------------------------------------

test('page requests go to the network and are never stored, whatever they are', async () => {
  const box = boot()
  await box.install()
  const before = box.log.puts.length
  for (const url of ['/', '/shows', '/shows/bass-night/day', '/profile/recap?year=all', '/auth/callback?code=x']) {
    box.world.next = () => fakeResponse({ contentType: 'text/html', cacheControl: 'public, max-age=600', body: 'member page' })
    const result = await box.request(navigate(url))
    assert.equal(result.intercepted, true)
    assert.equal(await result.response.text(), 'member page', url)
  }
  assert.equal(box.log.puts.length, before, 'no page is ever stored')
})

test('offline, any page gets the stored offline page at its own address; sign-in pages get the fixed offline reply', async () => {
  const box = boot()
  await box.install()
  offlineNetwork(box)
  for (const url of ['/', '/shows/bass-night/day', '/series/bass-canyon/festival', '/music']) {
    const result = await box.request(navigate(url))
    assert.equal(result.response.status, 200, url)
    assert.equal(await result.response.text(), SHELL_HTML, url)
  }
  const signIn = await box.request(navigate('/auth/login'))
  assert.equal(signIn.response.status, 503)
  assert.equal(signIn.response.headers.get('Cache-Control'), 'no-store')
  assert.match(await signIn.response.text(), /You’re offline/)
})

test('a page that does not arrive in time gets the offline page; only a real failure shortens the next wait; "wait for network" skips the timeout', async () => {
  const box = boot()
  await box.install()
  let release
  box.world.fetch = (request) => new Promise((resolve) => { if (request.method === 'GET') release = resolve }) // the question to the site stays open
  const started = Date.now()
  const slow = await box.request(navigate('/shows'))
  const waited = Date.now() - started
  assert.equal(await slow.response.text(), SHELL_HTML)
  assert.ok(waited >= 35 && waited < 400, `about 40 ms in the sandbox (4 s for real): ${waited}`)
  assert.equal(slow.kept.length, 1, 'the request is kept alive and discarded, never cancelled half-way')
  release(fakeResponse({ body: 'late' }))
  await slow.kept[0]
  // The wait each page got is read from the delay the worker asked for (4000 or 1500 ms), not timed, so load cannot flake it.
  const waitFor = async (url) => { const before = box.log.delays.length; const result = await box.request(navigate(url)); return { result, waits: box.log.delays.slice(before) } }
  // Only slow, then answered: the next page gets the full wait again (a slow server never traps an online member).
  box.world.fetch = () => new Promise(() => {})
  assert.deepEqual((await waitFor('/shows/a')).waits, [2500, 4000], 'after a slow but successful answer the wait is not shortened')
  // A request that really failed: the next wait is shorter.
  box.world.fetch = async () => { throw new TypeError('reset') }
  await box.request(navigate('/shows/b'))
  box.world.fetch = () => new Promise(() => {})
  assert.deepEqual((await waitFor('/shows/c')).waits, [1500], 'after a failure the wait is shorter')
  // "Open the full app": the next page waits for the network, however slow, and is answered by it.
  const replies = []
  box.listeners.message({ data: { type: 'wait-for-network' }, ports: [{ postMessage: (m) => replies.push(m) }], waitUntil: () => {} })
  assert.deepEqual(replies, ['ok'])
  box.world.fetch = () => new Promise((resolve) => setTimeout(() => resolve(fakeResponse({ body: 'slow but real' })), 80))
  const real = await waitFor('/shows/d')
  assert.equal(await real.result.response.text(), 'slow but real')
  assert.deepEqual(real.waits, [], 'no timeout at all for that page')
  box.world.fetch = () => new Promise(() => {})
  assert.ok((await waitFor('/shows/e')).waits.length > 0, 'only the next page: the timeout applies again after it')
})

test('a late page of a site that answers is a slow server: it is waited for, up to a limit; a site that is silent or behind a sign-in gate is not', async () => {
  const box = boot()
  await box.install()
  const isAsking = (request) => request.method === 'HEAD' && new URL(request.url).pathname === '/sw.js'
  const late = (ms, asked) => (request) => (isAsking(request) ? asked() : new Promise((resolve) => setTimeout(() => resolve(fakeResponse({ body: 'the real page' })), ms)))
  const open = async () => { const before = box.log.delays.length; const { response } = await box.request(navigate('/')); return { text: await response.text(), waits: box.log.delays.slice(before) } }

  box.world.fetch = late(60, async () => fakeResponse())
  assert.deepEqual(await open(), { text: 'the real page', waits: [2500, 4000, 6000] }, 'six seconds for real: the application opens, not the saved copy')
  box.world.fetch = late(400, async () => fakeResponse())
  assert.equal((await open()).text, SHELL_HTML, 'not for ever')
  for (const [name, asked] of [['silent', () => new Promise(() => {})], ['a failure', async () => { throw new TypeError('reset') }], ['an error page', async () => fakeResponse({ ok: false, status: 502 })]]) {
    box.world.fetch = late(400, asked)
    assert.deepEqual(await open(), { text: SHELL_HTML, waits: [2500, 4000] }, name + ': the saved copy after four seconds, as before')
  }
  // A page that arrives in time asks for nothing else.
  const requests = []
  box.world.fetch = async (request) => { requests.push(request.method + ' ' + new URL(request.url).pathname); return fakeResponse({ body: 'quick' }) }
  await open()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(requests, ['GET /'])
})

test('when the browser reports no network the offline page answers at once; without a stored page the fixed reply does', async () => {
  const box = boot({ onLine: false })
  await box.install()
  box.world.fetch = () => new Promise(() => {})
  const asked = box.log.delays.length
  const result = await box.request(navigate('/shows'))
  assert.equal(box.log.delays.length, asked, 'no wait at all, the answer is at once')
  assert.equal(await result.response.text(), SHELL_HTML)

  const bare = boot()
  bare.world.next = (request) => (request.url.endsWith('/offline') ? fakeResponse({ ok: false, status: 500 }) : site(request))
  await bare.install()
  offlineNetwork(bare)
  const fixed = await bare.request(navigate('/shows'))
  assert.equal(fixed.response.status, 503)
  assert.match(await fixed.response.text(), /Reconnect and reload/)
})

// ---- Other requests -----------------------------------------------------------------------------------------------------------

test('API requests are network-only: never cached, and offline a no-store reply saying changes need a connection', async () => {
  const box = boot()
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    const result = await box.request({ url: '/api/shows', method })
    assert.equal(result.intercepted, true, method)
    assert.equal(result.response.ok, true)
  }
  await box.request({ url: '/api/offline/snapshot' })
  assert.deepEqual(box.log.puts, [], 'no API answer is ever stored, the offline copy included')
  offlineNetwork(box)
  const offline = await box.request({ url: '/api/companion/checklist', method: 'POST' })
  assert.equal(offline.response.status, 503)
  assert.equal(offline.response.headers.get('Cache-Control'), 'no-store')
  const body = await offline.response.json()
  assert.equal(body.offline, true)
  assert.match(body.error, /Connect to the internet to make changes/)
  assert.deepEqual(box.log.puts, [])
  assert.equal(box.log.fetched.length, 6, 'one attempt each: nothing is queued or retried')
})

test('file uploads are never sent through the worker: iOS 26.5 and later would deliver them empty (WebKit bug 319985)', async () => {
  const box = boot()
  for (const [url, method, type] of [
    ['/api/upload-poster', 'POST', 'multipart/form-data; boundary=----WebKitFormBoundaryx'],
    ['/api/upload-merch-image', 'POST', 'multipart/form-data; boundary=----WebKitFormBoundaryx'],
    ['/api/profile', 'PATCH', 'multipart/form-data; boundary=x'],
    ['/api/profile/avatar', 'PUT', 'image/webp'],
  ]) {
    const result = await box.request({ url, method, headers: { 'Content-Type': type } })
    assert.equal(result.intercepted, false, url)
  }
  assert.deepEqual(box.log.fetched, [], 'the worker sends nothing again')
  assert.equal((await box.request({ url: '/api/shows', method: 'POST', headers: { 'Content-Type': 'application/json' } })).intercepted, true, 'other changes keep the offline answer')
})

test('React Server Component payloads, data fetches, non-GET requests and other files are not intercepted at all', async () => {
  const box = boot()
  const untouched = [
    { url: '/shows?_rsc=abc12', destination: '' }, // a client-side navigation fetches the RSC payload like this
    { url: '/shows', destination: '', headers: { RSC: '1' } },
    { url: '/shows', destination: '' },
    { url: '/_next/data/build/shows.json', destination: '' },
    { url: '/_next/static/chunks/page.js?_rsc=1', destination: 'script' },
    { url: '/_next/static/chunks/page.js?v=2', destination: 'script' }, // any query but ?dpl=: never
    { url: '/_next/static/chunks/page.js', destination: 'document' },
    { url: '/_next/static/chunks/page.js', destination: '' },
    { url: '/_next/image?url=%2Fa.png&w=64&q=75', destination: 'image' },
    { url: '/avatars/someone.png', destination: 'image' },
    { url: '/assets/other.png', destination: 'image' },
    { url: '/_next/static/chunks/page.js', destination: 'script', method: 'POST' },
    { url: '/offline', destination: '', method: 'POST' },
    { url: '/assets/brand/v1/favicon.ico?v=2', destination: 'image' },
    { url: '/assets/favicon.ico', destination: 'image' },
    { url: '/assets/brand/v1/splash/apple-splash-light-1206x2622.png', destination: 'image' },
    { url: 'https://other.example.test/_next/static/chunks/page.js', destination: 'script' },
    { url: 'https://cdn.example.test/assets/brand/v1/favicon.ico', destination: 'image' },
    { url: 'https://i.scdn.co/image/abc', destination: 'image' },
    { url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/a.jpg', destination: 'script' },
    { url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/a.jpg', destination: 'image', method: 'POST' },
  ]
  for (const init of untouched) {
    const result = await box.request(init)
    assert.equal(result.intercepted, false, `${init.method ?? 'GET'} ${init.url}`)
  }
  assert.deepEqual(box.log.fetched, [])
  assert.deepEqual(box.log.puts, [])
})

test('immutable /_next/static files are served from storage first, keyed without ?dpl=; icons go to the network first', async () => {
  const box = boot()
  await box.install()
  offlineNetwork(box)
  const fetchedAtInstall = box.log.fetched.length
  const stored = await box.request({ url: '/_next/static/chunks/main.js?dpl=dpl_abc', destination: 'script' })
  assert.equal(stored.intercepted, true)
  assert.ok(stored.response, 'from the offline page\'s files')
  assert.equal(box.log.fetched.length, fetchedAtInstall, 'no network request for a stored hashed file')
  const missing = await box.request({ url: '/_next/static/chunks/never-seen.js', destination: 'script' })
  assert.equal(missing.response.type, 'error')
  box.world.fetch = async (request) => { box.log.fetched.push(request); return site(request) }
  await box.request({ url: '/_next/static/chunks/other.js?dpl=dpl_abc', destination: 'script' })
  assert.ok(box.log.puts.some((entry) => entry.url === `${ORIGIN}/_next/static/chunks/other.js` && ASSETS.test(entry.cache)), 'stored without the query')
})

test('only icons and immutable /_next/static files are stored at run time, and only when public and cacheable', async () => {
  const box = boot()
  const attempt = async (init, response) => {
    box.world.next = () => response
    const before = box.log.puts.length
    const result = await box.request(init)
    assert.equal(result.intercepted, true, init.url)
    return box.log.puts.length - before
  }
  let n = 0
  const script = () => ({ url: `/_next/static/chunks/app-${n += 1}.js`, destination: 'script' })
  for (const destination of ['script', 'style', 'font', 'image']) assert.equal(await attempt({ url: `/_next/static/x-${destination}`, destination }, fakeResponse({ cacheControl: IMMUTABLE })), 1, destination)
  assert.equal(await attempt({ url: '/assets/brand/v1/favicon.ico', destination: 'image' }, fakeResponse()), 1)
  assert.equal(await attempt({ url: '/assets/brand/v1/apple-touch-icon.png', destination: 'image' }, fakeResponse({ cacheControl: 'public, max-age=60' })), 1)
  assert.ok(box.log.puts.every((entry) => ASSETS.test(entry.cache)), 'run-time files go to the assets cache only')
  assert.ok(box.log.fetched.every((request) => request.credentials === 'same-origin'), 'this site\'s own request, as the page makes it')
  for (const [label, response] of [
    ['private', fakeResponse({ cacheControl: 'private, immutable' })],
    ['no-store', fakeResponse({ cacheControl: 'no-store, immutable' })],
    ['no-cache', fakeResponse({ cacheControl: 'no-cache, immutable' })],
    ['not immutable', fakeResponse({ cacheControl: 'public, max-age=31536000' })],
    ['no cache header', fakeResponse()],
    ['404', fakeResponse({ ok: false, status: 404, cacheControl: IMMUTABLE })],
    ['redirected', fakeResponse({ redirected: true, cacheControl: IMMUTABLE })],
  ]) assert.equal(await attempt(script(), response), 0, label)
  assert.equal(await attempt({ url: '/assets/brand/v1/favicon.ico', destination: 'image' }, fakeResponse({ cacheControl: 'private' })), 0, 'a private icon')
})

test('a saved poster is served from the page\'s own copy; the worker never stores artwork itself', async () => {
  const box = boot()
  const poster = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2027/a.jpg'
  const first = await box.request({ url: poster, destination: 'image', mode: 'no-cors' })
  assert.equal(first.intercepted, true)
  assert.equal(box.log.fetched.length, 1, 'not saved: the network')
  assert.deepEqual(box.log.puts, [], 'the worker never writes artwork')
  const saved = fakeResponse({ type: 'cors', contentType: 'image/jpeg' })
  box.store.set('show-tracker-offline-art', new Map([[poster, saved]]))
  offlineNetwork(box)
  const again = await box.request({ url: poster, destination: 'image', mode: 'no-cors' })
  assert.equal(again.response, saved)
})

// ---- Pictures ------------------------------------------------------------------------------------------------------------------

const POSTER = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2027/06/1-a.jpg'
const picture = (source = POSTER, more = '') => ({ url: `/_next/image?url=${encodeURIComponent(source)}&w=384&q=75${more}`, destination: 'image', mode: 'no-cors' })
// What the host answers: always to be asked for again, and different by what the browser accepts.
const optimized = (over = {}) => fakeResponse({ cacheControl: 'public, max-age=0, must-revalidate', contentType: 'image/webp', body: 'picture', ...over })
const PICTURES = 'show-tracker-pictures'
const DAY = 86_400_000
const show = async (box, init) => { const result = await box.request(init); await Promise.all(result.kept); return result }

test('a poster or a Spotify picture is asked for once, and then shown from the device, also by the next deployment and offline', async () => {
  const box = boot()
  box.world.next = () => optimized()
  for (const source of [POSTER, 'https://i.scdn.co/image/ab67616d0000b273']) {
    const first = await show(box, picture(source, '&dpl=dpl_one'))
    assert.equal(await first.response.text(), 'picture')
    const asked = box.log.fetched.length
    offlineNetwork(box)
    const again = await show(box, picture(source, '&dpl=dpl_two'))
    assert.equal(await again.response.text(), 'picture')
    assert.equal(again.response.headers.get('Content-Type'), 'image/webp')
    assert.equal(again.response.headers.get('Vary'), null)
    assert.equal(box.log.fetched.length, asked, 'no request')
    box.world.fetch = async (request) => { box.log.fetched.push(request); return box.world.next(request) }
  }
  await show(box, picture(POSTER.replace('1-a', '2-b')))
  assert.equal(box.log.fetched.length, 3, 'a replaced poster has another address and is asked for')
})

test('the pictures of artists, venues, groups and festivals are kept like posters, now that each has a folder of its own', async () => {
  const box = boot()
  box.world.next = () => optimized()
  const folders = ['posters', 'artists', 'venues', 'groups', 'festivals']
  for (const folder of folders) for (let times = 0; times < 2; times++) await show(box, picture(POSTER.replace('/posters/', `/${folder}/`)))
  assert.equal(box.log.fetched.length, folders.length)
  for (const near of ['/artists-private/', '/x/artists/', '/preview-artwork/']) await show(box, picture(POSTER.replace('/posters/', near)))
  assert.equal(box.log.puts.filter((entry) => entry.cache === PICTURES).length, folders.length)
})

test('no other picture is kept: merchandise, avatars, files of this site, other hosts, or an address with anything more in it', async () => {
  const box = boot()
  box.world.next = () => optimized()
  const store = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
  for (const init of [
    picture(`${store}/merch/2027/06/1-a.jpg`), picture(`${store}/avatars/abc/1.webp`), picture('/assets/a.png'), picture('https://evil.example/posters/a.jpg'),
    picture('http://i.scdn.co/image/a'), picture(`${POSTER}?v=1`), picture(POSTER, '&x=1'), { ...picture(), destination: '' }, { ...picture(), method: 'POST' },
    { url: `/api/image-proxy?url=${encodeURIComponent(POSTER)}`, destination: 'image' }, { url: `/_next/image?url=${encodeURIComponent(POSTER)}`, destination: 'image' },
  ]) await show(box, init)
  assert.deepEqual(box.log.puts, [])
})

test('only a whole, ordinary picture is kept: no error, redirect, page or oversized file', async () => {
  for (const [label, response] of [['404', optimized({ ok: false, status: 404 })], ['redirected', optimized({ redirected: true })], ['a page', optimized({ contentType: 'text/html' })],
    ['a drawing with code', optimized({ contentType: 'image/svg+xml' })], ['opaque', optimized({ type: 'opaque' })], ['empty', optimized({ body: '' })], ['too large', optimized({ body: 'x'.repeat(1_500_001) })]]) {
    const box = boot()
    box.world.next = () => response
    assert.equal((await show(box, picture())).response, response, label)
    assert.deepEqual(box.log.puts, [], label)
  }
})

test('a picture stays for thirty days since it was last shown, noted once a day', async () => {
  const box = boot()
  box.world.next = () => optimized()
  await show(box, picture())
  await show(box, picture())
  const written = () => box.log.puts.filter((entry) => entry.cache === PICTURES).length
  assert.equal(written(), 1, 'shown again the same day: nothing is written')
  for (const days of [20, 40]) {
    box.world.later = days * DAY
    await show(box, picture())
  }
  assert.equal(box.log.fetched.length, 1, 'in use for forty days')
  assert.equal(written(), 3)
  // A worker started again looks after the cache with its first picture.
  const next = boot()
  next.world.next = () => optimized()
  next.store.set(PICTURES, box.store.get(PICTURES))
  next.world.later = 71 * DAY
  await show(next, picture(POSTER.replace('1-a', '2-b')))
  assert.deepEqual([...next.store.get(PICTURES).keys()].map((url) => /2-b/.test(url)), [true])
})

test('pictures are bounded in number, and a full device gives up the older half without disturbing the page', async () => {
  const box = boot()
  box.world.next = () => optimized()
  const filled = new Map(Array.from({ length: 1510 }, (_, i) => [`${ORIGIN}/old-${i}`, new Response('x', { headers: { 'X-Kept-At': String(Date.now()) } })]))
  box.store.set(PICTURES, filled)
  await show(box, picture())
  assert.equal(filled.size, 1500)
  assert.ok(!filled.has(`${ORIGIN}/old-0`) && filled.has(`${ORIGIN}/old-1509`))
  box.world.full = true
  const result = await show(box, picture(POSTER.replace('1-a', '2-b')))
  assert.equal(result.response.ok, true)
  assert.equal(filled.size, 750)
})

test('all pictures together are bounded in size: the ones used longest ago make room', async () => {
  const box = boot()
  box.world.next = () => optimized()
  const old = new Map(Array.from({ length: 160 }, (_, i) => [`${ORIGIN}/old-${i}`, new Response('x', { headers: { 'X-Kept-At': String(Date.now()), 'X-Kept-Size': '1000000' } })]))
  box.store.set(PICTURES, old)
  await show(box, picture())
  assert.equal([...old.keys()].filter((url) => /old-/.test(url)).length, 149, '149 MB and the new picture are within 150 MB')
  assert.ok(!old.has(`${ORIGIN}/old-10`) && old.has(`${ORIGIN}/old-159`))
  assert.ok(Number([...old.values()].at(-1).headers.get('X-Kept-Size')) > 0, 'a new picture says how large it is')
})

test('nothing is kept while saving is turned off on this device; both survive a deployment', async () => {
  const box = boot()
  box.world.next = () => optimized()
  box.store.set('show-tracker-pictures-off', new Map())
  await show(box, picture())
  assert.deepEqual(box.log.puts, [])
  box.store.delete('show-tracker-pictures-off')
  await show(box, picture())
  box.store.set('show-tracker-pictures-off', new Map())
  await box.activate()
  assert.deepEqual([...box.store.keys()].filter((key) => !ASSETS.test(key)).sort(), [PICTURES, 'show-tracker-pictures-off'])
  const names = readFileSync(new URL('../../lib/kept/pictures.ts', import.meta.url), 'utf8')
  for (const name of ['PICTURES', 'PICTURES_OFF']) assert.equal(names.match(new RegExp(`${name} = '([^']+)'`))[1], source.match(new RegExp(`const ${name} = '([^']+)'`))[1], 'the page and the worker mean the same cache')
})

test('without Cache Storage a picture comes from the network', async () => {
  const box = boot()
  box.world.next = () => optimized()
  box.world.caches.open = async () => { throw new DOMException('Denied', 'SecurityError') }
  assert.equal((await show(box, picture())).response.ok, true)
})

// ---- Activation and retirement -----------------------------------------------------------------------------------------------

test('activation removes obsolete Show Tracker caches, keeps the current ones and the saved posters, then takes control', async () => {
  const box = boot()
  await box.install()
  const assets = cacheNamed(box, ASSETS)
  const shell = cacheNamed(box, SHELL)
  for (const name of ['show-tracker-assets-v-old', 'show-tracker-shell-v-old', 'show-tracker-v1-legacy', 'show-tracker-pages-v2', 'other-app-cache', 'workbox-precache']) box.store.set(name, new Map())
  box.store.set('show-tracker-offline-art', new Map())
  await box.activate()
  assert.deepEqual(box.log.deleted.sort(), ['show-tracker-assets-v-old', 'show-tracker-pages-v2', 'show-tracker-shell-v-old', 'show-tracker-v1-legacy'])
  assert.deepEqual([...box.store.keys()].sort(), [assets, shell, 'other-app-cache', 'show-tracker-offline-art', 'workbox-precache'].sort())
  assert.equal(box.log.claimed, true)
  assert.equal(box.log.preload, 'off', 'navigation preload switched off (Firefox fails a reset page request with it on)')
  assert.equal(box.log.unregistered, false)
})

test('an install that could not store its offline page keeps the newest complete older one; an incomplete one is never used', async () => {
  const box = boot()
  box.world.next = (request) => (request.url.endsWith('/offline') ? fakeResponse({ ok: false, status: 503 }) : site(request))
  const older = new Map([[`${ORIGIN}/offline`, new Response('older page', { headers: { 'Content-Type': 'text/html' } })], [`${ORIGIN}/__offline-shell-ready`, new Response('{}')]])
  const broken = new Map([[`${ORIGIN}/offline`, new Response('broken page')]])
  box.store.set('show-tracker-shell-v2026-01-01', older)
  box.store.set('show-tracker-shell-v2026-06-01', broken)
  await box.install()
  await box.activate()
  assert.deepEqual([...box.store.keys()].filter((key) => SHELL.test(key)), ['show-tracker-shell-v2026-01-01'])
  offlineNetwork(box)
  const result = await box.request(navigate('/shows'))
  assert.equal(await result.response.text(), 'older page')
})

test('the retirement worker (local hosts, or ?retire) stores and intercepts nothing, deletes every Show Tracker cache and unregisters', async () => {
  for (const options of [{ host: 'localhost' }, { host: '127.0.0.1' }, { host: 'app.localhost' }, { host: 'tracker.example.test', search: '?retire' }]) {
    const box = boot(options)
    box.store.set('show-tracker-assets-v1', new Map())
    box.store.set('show-tracker-shell-v1', new Map())
    box.store.set('show-tracker-offline-art', new Map())
    box.store.set('other-app-cache', new Map())
    await box.install()
    assert.deepEqual(box.log.added, [], JSON.stringify(options))
    assert.deepEqual(box.log.fetched, [], JSON.stringify(options))
    await box.activate()
    assert.deepEqual([...box.store.keys()], ['other-app-cache'], JSON.stringify(options))
    assert.equal(box.log.unregistered, true)
    assert.equal(box.listeners.fetch, undefined, 'no fetch handler: requests pass straight through')
    assert.equal(box.listeners.message, undefined)
  }
})

test('contract: no browser storage but Cache Storage, artwork only read, the offline page a static build', () => {
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie/i)
  assert.match(source, /caches\.open\(ART\)\)\.match\(/)
  assert.doesNotMatch(source, /open\(ART\)\)\.(?:put|add)/)
  assert.equal([...source.matchAll(/\.addAll\(/g)].length, 1, 'only the icons are precached by list')
  // Page requests are answered, never written: the only writes are the offline page's files and public assets.
  const start = source.indexOf('async function navigation(')
  const body = source.slice(start, source.indexOf('\n}\n', start))
  assert.ok(start > 0 && body.includes('storedShell()'), 'the page handler was found')
  assert.doesNotMatch(body, /\.(?:put|add|addAll)\(/)
  assert.doesNotMatch(source, /credentials: 'omit'/, 'a protected Preview admits only requests with its cookie')
  // What makes the stored page member-free: it is built once and reads no session, and the proxy never runs for it.
  const page = readFileSync(new URL('../../app/offline/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /export const dynamic = 'force-static'/)
  assert.match(readFileSync(new URL('../../proxy.ts', import.meta.url), 'utf8'), /\|offline\$\|/)
})

test('an icon that cannot be fetched (a sign-in gate, an outage) does not stop the worker installing or the offline page', async () => {
  const box = boot()
  box.world.caches.open = ((open) => async (name) => {
    const cache = await open(name)
    return { ...cache, addAll: async () => { throw new TypeError('redirected to a sign-in page') } }
  })(box.world.caches.open)
  await box.install()
  assert.equal(box.log.skipped, true, 'installed')
  assert.ok(box.store.get(cacheNamed(box, SHELL))?.has(`${ORIGIN}/__offline-shell-ready`), 'the offline page was still stored')
})

test('pictures saved at the same moment clean up once, and only the expired ones go', async () => {
  const box = boot()
  const DAY = 86400000
  const keptPicture = (age) => new Response('x', { headers: { 'X-Kept-At': String(Date.now() - age * DAY), 'X-Kept-Size': '1' } })
  box.store.set(PICTURES, new Map(Array.from({ length: 300 }, (_, index) => [`${ORIGIN}/${index < 20 ? 'old' : 'new'}-${index}`, keptPicture(index < 20 ? 31 : 1)])))
  box.world.next = () => optimized()
  // As on a device: a read of the cache takes a moment, so other work runs between the reads and the deletes.
  const open = box.world.caches.open
  box.world.caches.open = async (name) => {
    const cache = await open(name)
    let turn = 0
    return { ...cache, async match(request) { for (let left = turn++ % 7; left >= 0; left -= 1) await new Promise((resolve) => setImmediate(resolve)); return cache.match(request) } }
  }
  await Promise.all(Array.from({ length: 12 }, (_, index) => show(box, picture(POSTER.replace('1-a', `${index}-z`)))))
  const left = [...box.store.get(PICTURES).keys()]
  assert.equal(left.filter((url) => /\/old-/.test(url)).length, 0)
  assert.equal(left.filter((url) => /\/new-/.test(url)).length, 280)
  assert.equal(left.length, 292)
})

test('a worker started again does not clean the pictures up straight away', async () => {
  const box = boot()
  box.world.next = () => optimized()
  await show(box, picture())
  const next = boot()
  for (const [name, entries] of box.store) next.store.set(name, entries)
  // In front, where the picture used longest ago stands.
  next.store.set(PICTURES, new Map([[`${ORIGIN}/unmarked`, new Response('x', { headers: { 'X-Kept-At': '0', 'X-Kept-Size': '1' } })], ...next.store.get(PICTURES)]))
  next.world.next = () => optimized()
  await show(next, picture(POSTER.replace('1-a', '2-b')))
  assert.ok(next.store.get(PICTURES).has(`${ORIGIN}/unmarked`), 'cleaned up less than a day ago')
  const later = boot()
  for (const [name, entries] of next.store) later.store.set(name, entries)
  later.world.later = 2 * 86400000
  later.world.next = () => optimized()
  await show(later, picture(POSTER.replace('1-a', '3-c')))
  assert.equal(later.store.get(PICTURES).has(`${ORIGIN}/unmarked`), false, 'a day later it is')
})

test('a picture that arrives after sign-out is not kept', async () => {
  const box = boot()
  let arrive
  box.world.next = () => new Promise((resolve) => { arrive = () => resolve(optimized()) })
  const asked = show(box, picture())
  while (!arrive) await new Promise((resolve) => setImmediate(resolve))
  await box.world.caches.delete(PICTURES) // what signing out does (lib/kept/pictures.ts)
  arrive()
  await asked
  assert.equal(box.store.has(PICTURES), false)
})
