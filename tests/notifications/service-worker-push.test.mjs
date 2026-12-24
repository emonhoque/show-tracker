// Notifications: the service worker's push and click handlers (FT-0227), run unmodified in a Node vm like the caching checks in
// tests/infrastructure/service-worker.test.mjs. Verified: every push shows exactly one notification whatever arrives (an
// unreadable message still shows a generic one, as iOS and the Push API require); only the decided text and a path inside the
// application are used; the handlers never touch Cache Storage or the network, so they cannot store or fetch private data;
// a tap focuses an open window or opens one, only on this origin; and the development worker (retire mode) installs neither.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
const ORIGIN = 'https://tracker.example.test'

function worker({ host = 'tracker.example.test', clients = [] } = {}) {
  const listeners = {}
  const log = { shown: [], opened: [], focused: [], navigated: [], cacheTouched: false, fetched: false }
  const world = {
    caches: new Proxy({}, { get: () => { log.cacheTouched = true; throw new Error('cache used') } }),
    fetch: () => { log.fetched = true; throw new Error('network used') },
    Request: class {}, Response, URL, Headers,
    self: {
      location: { hostname: host, href: `${ORIGIN}/sw.js`, origin: ORIGIN },
      addEventListener: (type, handler) => { listeners[type] = handler },
      skipWaiting: async () => {},
      registration: { showNotification: async (title, options) => { log.shown.push({ title, ...options }) }, unregister: async () => {} },
      clients: {
        claim: async () => {},
        matchAll: async () => clients.map((client) => ({
          url: client.url,
          focus: async () => { log.focused.push(client.url); return this },
          ...(client.navigate === false ? {} : { navigate: async (target) => { log.navigated.push(target); return { url: target, focus: async () => { log.focused.push(target) } } } }),
        })),
        openWindow: async (target) => { log.opened.push(target) },
      },
    },
  }
  vm.runInNewContext(source, world)
  return { log, listeners }
}

const push = async ({ listeners }, data, { throws = false } = {}) => {
  let pending
  listeners.push({ data: data === undefined ? null : { json: () => { if (throws) throw new SyntaxError('not json'); return data } }, waitUntil: (promise) => { pending = promise } })
  await pending
}
const click = async ({ listeners }, url) => {
  let pending
  let closed = false
  listeners.notificationclick({ notification: { close: () => { closed = true }, data: url === undefined ? undefined : { url } }, waitUntil: (promise) => { pending = promise } })
  await pending
  return closed
}

test('a push shows the title, text and tag the server decided, and a link inside the application', async () => {
  const sw = worker()
  await push(sw, { v: 1, title: 'Fixture Fest moved', body: 'Starts later.', url: '/shows/1', tag: 'abc123' })
  assert.equal(sw.log.shown.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(sw.log.shown[0])), {
    title: 'Fixture Fest moved', body: 'Starts later.', icon: '/assets/brand/v1/icon-192.png', badge: '/assets/brand/v1/favicon-32x32.png', tag: 'abc123', data: { url: '/shows/1' },
  })
  assert.equal(sw.log.cacheTouched || sw.log.fetched, false, 'a push stores nothing and fetches nothing')
})

test('whatever arrives, exactly one notification is shown: a missing, unreadable or hostile message becomes a generic one', async () => {
  for (const arrival of [undefined, {}, [], 'text', { title: 5, body: null, url: 7 }, { title: '   ', body: '' }]) {
    const sw = worker()
    await push(sw, arrival)
    assert.equal(sw.log.shown.length, 1, JSON.stringify(arrival))
    assert.deepEqual([sw.log.shown[0].title, sw.log.shown[0].body, sw.log.shown[0].data.url], ['Show Tracker', 'You have a new notification.', '/notifications'])
  }
  // `event.data` exists but is not JSON.
  const unreadable = worker()
  let pending
  unreadable.listeners.push({ data: { json: () => { throw new SyntaxError('x') } }, waitUntil: (promise) => { pending = promise } })
  await pending
  assert.equal(unreadable.log.shown.length, 1)
  assert.equal(unreadable.log.shown[0].title, 'Show Tracker')
})

test('a link that is not a path inside the application, and an odd tag, are replaced, and long text is cut', async () => {
  for (const url of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/ok\nbad', '/' + 'a'.repeat(600), 'shows/1']) {
    const sw = worker()
    await push(sw, { title: 'T', body: 'B', url, tag: 'bad tag!' })
    assert.equal(sw.log.shown[0].data.url, '/notifications', url.slice(0, 30))
    assert.equal(sw.log.shown[0].tag, undefined)
  }
  const sw = worker()
  await push(sw, { title: 'T'.repeat(300), body: 'B'.repeat(900), url: '/shows/1?tab=lineup' })
  assert.deepEqual([sw.log.shown[0].title.length, sw.log.shown[0].body.length, sw.log.shown[0].data.url], [100, 200, '/shows/1?tab=lineup'])
})

test('a tap closes the notification and brings an open window of this app to the link, or opens one', async () => {
  const open = worker({ clients: [{ url: 'https://other.example/' }, { url: `${ORIGIN}/shows` }] })
  assert.equal(await click(open, '/shows/1'), true)
  assert.deepEqual([open.log.navigated, open.log.focused, open.log.opened], [[`${ORIGIN}/shows/1`], [`${ORIGIN}/shows/1`], []])

  const none = worker()
  await click(none, '/shows/1')
  assert.deepEqual(none.log.opened, [`${ORIGIN}/shows/1`])

  const foreign = worker({ clients: [{ url: 'https://other.example/' }] })
  await click(foreign, '/shows/1')
  assert.deepEqual([foreign.log.navigated, foreign.log.opened], [[], [`${ORIGIN}/shows/1`]])
})

test('a tap on a notification with a tampered or missing link goes to the Notification Center, never elsewhere', async () => {
  for (const url of [undefined, 'https://evil.example/', '//evil.example']) {
    const sw = worker()
    await click(sw, url)
    assert.deepEqual(sw.log.opened, [`${ORIGIN}/notifications`], String(url))
  }
  const sw = worker({ clients: [{ url: `${ORIGIN}/`, navigate: false }] })
  await click(sw, '/notifications')
  assert.deepEqual([sw.log.focused, sw.log.opened], [[`${ORIGIN}/`], []], 'a window that cannot navigate is still focused or replaced, never ignored')
})

test('the development worker (retire mode) installs neither handler, so a local run never shows or handles a push', () => {
  for (const sw of [worker({ host: 'localhost' }), worker({ host: '127.0.0.1' })]) assert.deepEqual([typeof sw.listeners.push, typeof sw.listeners.notificationclick], ['undefined', 'undefined'])
  const production = worker()
  assert.deepEqual([typeof production.listeners.push, typeof production.listeners.notificationclick], ['function', 'function'])
})

// A window that answers opens the address itself; `answers: false` is one that is still starting, signed out or on the offline page.
const talking = (url, { answers = true, focused = false } = {}) => ({ url, focused, answers })
function talkingWorker(windows) {
  const listeners = {}
  const log = { messages: [], navigated: [], focused: [], opened: [] }
  class Channel { constructor() { this.port1 = { close() {} }; this.port2 = { postMessage: (data) => queueMicrotask(() => this.port1.onmessage?.({ data })) } } }
  vm.runInNewContext(source, { caches: {}, fetch: () => { throw new Error('network used') }, Request: class {}, Response, URL, Headers, Promise, MessageChannel: Channel,
    setTimeout: (fn, ms) => setTimeout(fn, ms / 100), clearTimeout,
    self: { location: { hostname: 'tracker.example.test', href: `${ORIGIN}/sw.js`, origin: ORIGIN }, addEventListener: (type, handler) => { listeners[type] = handler }, registration: {},
      clients: { openWindow: async (target) => { log.opened.push(target) }, matchAll: async () => windows.map((window) => ({ ...window,
        focus: async () => { log.focused.push(window.url) },
        postMessage: (data, [port]) => { log.messages.push(JSON.parse(JSON.stringify(data))); if (window.answers) port.postMessage('opening') },
        navigate: async (target) => { log.navigated.push(target); return { focus: async () => { log.focused.push(target) } } } })) } } })
  return { log, listeners }
}

test('an open window is brought to the front and opens the link itself; it is told the path and nothing else', async () => {
  const sw = talkingWorker([talking(`${ORIGIN}/profile`), talking(`${ORIGIN}/shows`, { focused: true })])
  await click(sw, '/shows/1?tab=lineup')
  assert.deepEqual(sw.log, { messages: [{ type: 'open-path', path: '/shows/1?tab=lineup' }], navigated: [], focused: [`${ORIGIN}/shows`], opened: [] })
})

test('a window that does not answer is loaded at the link, as before', async () => {
  const sw = talkingWorker([talking(`${ORIGIN}/auth/login`, { answers: false })])
  await click(sw, 'https://evil.example/')
  assert.deepEqual([sw.log.messages[0].path, sw.log.navigated, sw.log.opened], ['/notifications', [`${ORIGIN}/notifications`], []])
})

test('the push handlers add no cache, network or storage access to the worker, and pass one message: the path to open', () => {
  const start = source.indexOf('// Web Push (FT-0227)')
  const end = source.indexOf('async function publicAsset')
  const section = source.slice(start, end)
  assert.ok(start > 0 && end > start)
  assert.doesNotMatch(section, /\bcaches\b|\bfetch\s*\(|indexedDB|localStorage|sessionStorage|XMLHttpRequest|importScripts|BroadcastChannel/)
  assert.deepEqual(section.match(/postMessage\((?!.*'function')[^\r\n]*/g), ["postMessage({ type: 'open-path', path: target.slice(self.location.origin.length) }, [port2]);"])
})
