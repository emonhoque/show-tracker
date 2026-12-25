// The answers kept on the member's device (lib/kept/store.ts): there again after the application was closed, one member's at a time,
// gone with a sign-out in any tab, an expiry, another build or another database, within limits, and never in the way when the
// browser's storage fails. The real module against a small IndexedDB (tests/helpers/app/indexed-db.mjs). All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'
import '../helpers/app/load-app-typescript.mjs'

const ANN = '10000000-0000-4000-8000-0000000000a1', BEN = '10000000-0000-4000-8000-0000000000b2'
const LIST = '/api/shows/upcoming', GOALS = '/api/goals', SHOW = '/api/shows/bass-night'
const DAY = 86_400_000

const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
define('window', new EventTarget())
define('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
// Tabs of one browser: a message reaches every other channel of that name.
const channels = new Set()
define('BroadcastChannel', class {
  constructor(name) { this.name = name; channels.add(this) }
  postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) queueMicrotask(() => other.onmessage?.({ data })) }
  close() { channels.delete(this) }
})
let clock = null
const realNow = Date.now
Date.now = () => clock ?? realNow()

let device
let opened = 0
/** A fresh page of the application on the same device. */
const page = () => import(`../../lib/kept/store.ts?page=${opened += 1}`)
const settle = async () => {
  // Until the device is idle, and has stayed so for a few turns: one write may lead to the next.
  for (let quiet = 0; quiet < 8; quiet += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    if ([...device.control.databases.values()].some((database) => database.running.length)) quiet = 0
  }
}
/** The application leaves the screen: what waits is written at once. */
const leave = async () => { document.visibilityState = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); document.visibilityState = 'visible'; await settle() }
const stored = () => [...device.rows('show-tracker-kept', 'texts').keys()].sort()
const texts = (answers) => Object.fromEntries([...answers].map(([url, { text }]) => [url, text]))
const offline = await import('../../lib/offline/store.ts')

test.beforeEach(() => { device = installIndexedDb(); clock = null; channels.clear(); define('window', new EventTarget()); define('document', Object.assign(new EventTarget(), { visibilityState: 'visible' })) })
test.after(() => { Date.now = realNow })

async function filled(member = ANN, answers = { [LIST]: '[1]', [GOALS]: '{"goals":[]}' }) {
  const first = await page()
  await first.openKept(member)
  for (const [url, text] of Object.entries(answers)) first.putKept(member, url, text)
  await leave()
  return first
}

test('what a member saw yesterday is there when the application is opened today, with when it was read', async () => {
  clock = 1_800_000_000_000
  await filled()
  clock += DAY
  const answers = await (await page()).openKept(ANN)
  assert.deepEqual(texts(answers), { [LIST]: '[1]', [GOALS]: '{"goals":[]}' })
  assert.equal(answers.get(LIST).at, clock - DAY)
})

test('answers are written together a moment later, and at once when the application leaves the screen', async () => {
  const tab = await page()
  await tab.openKept(ANN)
  const before = device.control.transactions
  tab.putKept(ANN, LIST, '[1]')
  tab.putKept(ANN, GOALS, '[2]')
  tab.putKept(ANN, LIST, '[3]')
  await settle()
  assert.deepEqual(stored(), [], 'not while the page is busy')
  await leave()
  assert.deepEqual(stored(), [GOALS, LIST])
  assert.equal(device.control.transactions - before, 1)
  assert.equal(device.rows('show-tracker-kept', 'texts').get(LIST), '[3]')
})

test('an answer that arrives while the store is still being opened is kept', async () => {
  const tab = await page()
  const opening = tab.openKept(ANN)
  tab.putKept(ANN, LIST, '[1]')
  await leave()
  await opening
  await leave()
  assert.deepEqual(stored(), [LIST])
})

test('another member finds nothing, and what was there is deleted', async () => {
  await filled(ANN)
  const tab = await page()
  assert.equal((await tab.openKept(BEN)).size, 0)
  assert.deepEqual(stored(), [])
  tab.putKept(ANN, LIST, '["Ann"]')
  tab.putKept(BEN, GOALS, '["Ben"]')
  await leave()
  assert.deepEqual(stored(), [GOALS], 'only the member it was opened for')
  assert.equal((await (await page()).openKept(ANN)).size, 0)
})

test('a tab of the member before writes nothing after another member has taken over', async () => {
  const old = await filled(ANN)
  await (await page()).openKept(BEN)
  old.putKept(ANN, LIST, '["late"]')
  await leave()
  assert.deepEqual(stored(), [])
})

test('signing out deletes everything, stops every tab and never lets a late write back in', async () => {
  const here = await filled()
  const other = await page()
  await other.openKept(ANN)
  let told = 0
  other.onKeptEnded(() => { told += 1 })
  other.putKept(ANN, SHOW, '{"late":true}')
  await here.dropKept(null)
  await settle()
  await leave()
  assert.deepEqual(stored(), [])
  assert.equal(told, 1, 'the other tab forgets what it holds in memory too')
  for (const tab of [here, other]) tab.putKept(ANN, LIST, '["after"]')
  await leave()
  assert.deepEqual(stored(), [])
})

test('without messages between tabs the counter alone refuses a write that was under way at the sign-out', async () => {
  define('BroadcastChannel', undefined)
  try {
    const here = await filled()
    const other = await page()
    await other.openKept(ANN)
    other.putKept(ANN, SHOW, '{"late":true}')
    await here.dropKept(null)
    // The same member signs in again at once: the owner is the same, only the counter tells the two sessions apart.
    await (await page()).openKept(ANN)
    await leave()
    assert.deepEqual(stored(), [])
  } finally {
    define('BroadcastChannel', class { constructor(name) { this.name = name; channels.add(this) } postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) queueMicrotask(() => other.onmessage?.({ data })) } close() {} })
  }
})

test('every way the saved shows are cleared (sign-out, a 401, Settings) clears the kept answers with them', async () => {
  await filled()
  await offline.clearOfflineCopy()
  assert.deepEqual(stored(), [])
  await filled()
  await offline.setOfflinePaused(true)
  assert.deepEqual(stored(), [])
  const tab = await page()
  assert.equal((await tab.openKept(ANN)).size, 0)
  tab.putKept(ANN, LIST, '[1]')
  await leave()
  assert.deepEqual(stored(), [], 'nothing is kept on a device where the member turned saving off')
  await offline.setOfflinePaused(false)
  await filled()
  assert.deepEqual(stored(), [GOALS, LIST])
})

test('a change by the member drops what it made old, also while the store is being opened, and keeping goes on', async () => {
  const tab = await filled(ANN, { [LIST]: '[1]', [GOALS]: '[2]', [SHOW]: '[3]' })
  tab.putKept(ANN, SHOW, '["before the change"]')
  await tab.dropKept(ANN, [LIST, SHOW])
  await leave()
  assert.deepEqual(stored(), [GOALS])
  tab.putKept(ANN, LIST, '["new"]')
  await leave()
  assert.deepEqual(stored(), [GOALS, LIST])
  const next = await page()
  const opening = next.openKept(ANN)
  const dropping = next.dropKept(ANN, [LIST])
  assert.deepEqual([...(await opening).keys()], [GOALS])
  await dropping
  await next.dropKept(ANN)
  assert.deepEqual(stored(), [])
  next.putKept(ANN, GOALS, '[4]')
  await leave()
  assert.deepEqual(stored(), [GOALS])
  assert.deepEqual(texts(await next.openKept(ANN)), { [GOALS]: '[4]' }, 'asked again, it answers with what is there now')
})

test('an answer nobody looked at for its time is gone, one in use stays, and none is shown a month after the server gave it', async () => {
  clock = 1_800_000_000_000
  await filled(ANN, { [LIST]: '[1]', [SHOW]: '[2]' })
  clock += 6 * DAY
  let tab = await page()
  assert.equal((await tab.openKept(ANN)).size, 2)
  tab.touchKept(ANN, SHOW)
  await leave()
  clock += 6 * DAY
  tab = await page()
  assert.deepEqual([...(await tab.openKept(ANN)).keys()].sort(), [SHOW, LIST].sort(), 'used six days ago')
  clock += 8 * DAY
  tab = await page()
  assert.deepEqual([...(await tab.openKept(ANN)).keys()], [LIST], 'a show page is kept for a week, the lists for a month')
  await settle()
  assert.deepEqual(stored(), [LIST], 'and what expired is deleted')
  tab.touchKept(ANN, LIST)
  await leave()
  clock += 11 * DAY
  assert.equal((await (await page()).openKept(ANN)).size, 0, 'in use, but 31 days old')
})

test('answers from a clock that was ahead are not trusted', async () => {
  clock = 1_800_000_000_000
  await filled()
  clock -= DAY
  assert.equal((await (await page()).openKept(ANN)).size, 0)
})

test('another build of the application, or another database behind it, starts with an empty store', async () => {
  await filled()
  process.env.NEXT_PUBLIC_BUILD_TAG = 'next'
  try { assert.equal((await (await page()).openKept(ANN)).size, 0) } finally { delete process.env.NEXT_PUBLIC_BUILD_TAG }
  await filled()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://another.example.test'
  try { assert.equal((await (await page()).openKept(ANN)).size, 0) } finally { if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = url }
  assert.deepEqual(stored(), [])
})

test('an unchanged answer is not written again, only when it was read', async () => {
  clock = 1_800_000_000_000
  await filled(ANN, { [LIST]: '[1]' })
  const tab = await page()
  await tab.openKept(ANN)
  // Made to differ on the device, so a second write of the text would show.
  device.rows('show-tracker-kept', 'texts').set(LIST, '[1] ')
  clock += DAY
  tab.putKept(ANN, LIST, '[1]')
  await leave()
  assert.equal(device.rows('show-tracker-kept', 'texts').get(LIST), '[1] ')
  assert.equal(device.rows('show-tracker-kept', 'entries').get(LIST).at, clock)
  // Another tab has written the address meanwhile: what this page remembers no longer says what is there.
  const other = await page()
  await other.openKept(ANN)
  clock += 1000
  other.putKept(ANN, LIST, '["other"]')
  await leave()
  clock += 1000
  tab.putKept(ANN, LIST, '[1]')
  await leave()
  assert.equal(device.rows('show-tracker-kept', 'texts').get(LIST), '[1]')
})

test('the store is bounded: the least recently used go first', async () => {
  const { beyondLimits, MAX_ENTRIES } = await page()
  const entries = new Map([['old', { at: 1, used: 1, size: 10 }], ['new', { at: 1, used: 3, size: 10 }], ['middle', { at: 1, used: 2, size: 10 }]])
  assert.deepEqual(beyondLimits(entries, 2, 100), ['old'])
  assert.deepEqual(beyondLimits(entries, 5, 20), ['old'])
  assert.deepEqual(beyondLimits(entries), [])
  clock = 1_800_000_000_000
  const tab = await page()
  await tab.openKept(ANN)
  for (let i = 0; i < MAX_ENTRIES + 5; i += 1) { tab.putKept(ANN, `/api/shows/show-${i}`, '{}'); if (i === 9) { await leave(); clock += 1000 } }
  await leave()
  assert.equal(stored().length, MAX_ENTRIES)
  const first = Array.from({ length: 10 }, (_, i) => `/api/shows/show-${i}`)
  assert.equal(first.filter((url) => stored().includes(url)).length, 5, 'only among the ones used longest ago')
})

test('a full device: older answers make room, and when nothing helps the application goes on without', async () => {
  clock = 1_800_000_000_000
  const tab = await page()
  await tab.openKept(ANN)
  for (let i = 0; i < 200; i += 1) tab.putKept(ANN, `/api/shows/show-${i}`, 'x'.repeat(100))
  await leave()
  assert.equal(stored().length, 200)
  device.control.limit = 20_050
  clock += 1000
  tab.putKept(ANN, LIST, 'y'.repeat(200))
  await leave()
  assert.ok(stored().includes(LIST))
  assert.ok(stored().length <= 126)
  device.control.limit = 0
  tab.putKept(ANN, GOALS, '[1]')
  await leave()
  assert.ok(!stored().includes(GOALS))
})

test('storage that is refused, missing or never answers: nothing kept, nothing thrown, no long wait', async () => {
  device.control.refuse = true
  let tab = await page()
  assert.equal((await tab.openKept(ANN)).size, 0)
  tab.putKept(ANN, LIST, '[1]')
  await tab.dropKept(null)
  device = installIndexedDb()
  device.control.blocked = true
  const started = performance.now()
  tab = await page()
  assert.equal((await tab.openKept(ANN)).size, 0)
  assert.ok(performance.now() - started < 1500)
  tab.putKept(ANN, LIST, '[1]')
  await leave()
  define('indexedDB', undefined)
  tab = await page()
  assert.equal((await tab.openKept(ANN)).size, 0)
  tab.putKept(ANN, LIST, '[1]')
  await tab.dropKept(null)
  await tab.dropKept(ANN, 'all')
})

test('a damaged entry is left out and deleted; the rest is shown', async () => {
  await filled()
  device.rows('show-tracker-kept', 'entries').set(LIST, 'broken')
  device.rows('show-tracker-kept', 'texts').set('/api/shows/orphan', '[]')
  assert.deepEqual([...(await (await page()).openKept(ANN)).keys()], [GOALS])
  await settle()
  assert.deepEqual(stored(), [GOALS])
})

test('pictures another member left on the device go when a different one opens it', async () => {
  const names = new Set()
  define('caches', { delete: async (name) => names.delete(name), open: async (name) => { names.add(name); return {} } })
  try {
    await filled(ANN)
    names.add('show-tracker-pictures')
    await (await page()).openKept(ANN)
    assert.ok(names.has('show-tracker-pictures'), 'the same member keeps them')
    await (await page()).openKept(BEN)
    assert.equal(names.has('show-tracker-pictures'), false)
  } finally {
    define('caches', undefined)
  }
})

test('the pictures the worker keeps go with a sign-out, and stay off while saving is turned off', async () => {
  const names = new Set(['show-tracker-pictures', 'show-tracker-offline-art', 'show-tracker-assets-v1'])
  define('caches', { delete: async (name) => names.delete(name), open: async (name) => { names.add(name); return {} } })
  try {
    await (await page()).dropKept(null)
    assert.deepEqual([...names], ['show-tracker-offline-art', 'show-tracker-assets-v1'])
    names.add('show-tracker-pictures')
    await offline.setOfflinePaused(true)
    assert.deepEqual([...names], ['show-tracker-assets-v1', 'show-tracker-pictures-off'])
    names.delete('show-tracker-pictures-off')
    await (await page()).openKept(ANN)
    await settle()
    assert.ok(names.has('show-tracker-pictures-off'), 'turned off before this version')
    await offline.setOfflinePaused(false)
    assert.deepEqual([...names], ['show-tracker-assets-v1'])
  } finally {
    define('caches', undefined)
  }
})
