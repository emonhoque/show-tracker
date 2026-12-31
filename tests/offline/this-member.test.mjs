// What a browser keeps of one member never reaches the next one, and all its tabs leave a session together (lib/member-session.ts); what is
// unsaved in any tab is known before a sign-out (lib/unsaved-work.ts);
// and a refresh of the offline copy whose answer breaks off ends (lib/offline/sync.ts). Small stand-ins for the browser; synthetic data.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { checkSessionEnded, forgetMember, memberHeld, pageIsCurrent, pageMember, sessionEnded, watchMember } = await import('../../lib/member-session.ts')
const { liveStorageKey } = await import('../../lib/companion/live.ts')
const sync = await import('../../lib/offline/sync.ts')

const ANN = '10000000-0000-4000-8000-0000000000a1', BEN = '10000000-0000-4000-8000-0000000000b2', SHOW = '20000000-0000-4000-8000-000000000001'
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

/** One browser: its shared storage, and tabs that hear of the others' writes as real ones do. */
function browser() {
  const tabs = []
  const area = (owner) => {
    const items = new Map()
    return { items, view: (tab) => ({
      get length() { return items.size }, key: (i) => [...items.keys()][i] ?? null, getItem: (key) => items.get(key) ?? null,
      setItem(key, value) { items.set(key, String(value)); if (owner === 'local') tell(tab, key) }, removeItem(key) { items.delete(key); if (owner === 'local') tell(tab, key) },
    }) }
  }
  const tell = (from, key) => { for (const tab of tabs) if (tab !== from && !tab.asleep) tab.in(() => tab.window.dispatchEvent(Object.assign(new Event('storage'), { key }))) }
  const local = area('local')
  const open = () => {
    const tab = { reloads: 0, signIn: 0, told: 0, asleep: false }
    tab.window = Object.assign(new EventTarget(), { location: { pathname: '/', reload() { tab.reloads += 1 }, replace(to) { if (to === '/auth/suspended') tab.told += 1; else { assert.equal(to, '/auth/login'); tab.signIn += 1 } } }, sessionStorage: area('session').view(tab) })
    tab.window.localStorage = local.view(tab)
    tab.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    tab.in = (work) => {
      const before = [globalThis.window, globalThis.document]
      define('window', tab.window); define('document', tab.document)
      try { return work() } finally { define('window', before[0]); define('document', before[1]) }
    }
    tabs.push(tab)
    return tab
  }
  return { open }
}
const leaveMarks = (tab) => tab.in(() => {
  tab.window.sessionStorage.setItem('show-tracker-history-ticks', JSON.stringify([SHOW]))
  tab.window.sessionStorage.setItem('show-tracker-list:shows', '{"scroll":900}')
  tab.window.sessionStorage.setItem('show-tracker-return-origins', '{"/shows/x":"/member/ann"}')
  tab.window.localStorage.setItem(liveStorageKey(SHOW), '{}')
  tab.window.localStorage.setItem('show-tracker.guest-question', JSON.stringify([SHOW]))
  tab.window.localStorage.setItem('show-tracker.density', 'compact')
})
const marks = (tab) => ['show-tracker-history-ticks', 'show-tracker-list:shows', 'show-tracker-return-origins'].filter((key) => tab.window.sessionStorage.getItem(key) !== null)
  .concat([liveStorageKey(SHOW), 'show-tracker.guest-question', 'show-tracker.density'].filter((key) => tab.window.localStorage.getItem(key) !== null))

test('signing out, or another member signing in, leaves none of the last member\'s ticks, places and answers; the device\'s own choices stay', () => {
  const out = browser().open()
  out.in(() => watchMember(ANN)); leaveMarks(out)
  out.in(forgetMember)
  assert.deepEqual(marks(out), ['show-tracker.density'])

  const { open } = browser(), tab = open()
  tab.in(() => watchMember(ANN)); leaveMarks(tab)
  tab.in(() => watchMember(ANN)())
  assert.equal(marks(tab).length, 6, 'the same member keeps everything')
  open().in(() => watchMember(BEN))
  assert.deepEqual([marks(tab), tab.reloads], [['show-tracker.density'], 1])

  // The browser put a tab of Ann away with its own storage and brings it back as a new document while Ben is signed in.
  const back = open()
  leaveMarks(back)
  back.window.sessionStorage.setItem('show-tracker.member', ANN)
  back.in(() => watchMember(BEN))
  assert.deepEqual(marks(back).filter((key) => !key.includes('guest') && !key.startsWith('st-live')), ['show-tracker.density'])
})

test('a sign-out takes every tab of the member to the sign-in page, a hidden one too, and a frozen one when it wakes; nobody is loaded twice', () => {
  const { open } = browser()
  const [here, seen, hidden, frozen] = [open(), open(), open(), open()]
  for (const tab of [here, seen, hidden, frozen]) { tab.in(() => watchMember(ANN)); leaveMarks(tab) }
  hidden.document.visibilityState = 'hidden'
  frozen.asleep = true
  here.in(forgetMember)
  assert.deepEqual([here, seen, hidden, frozen].map((tab) => tab.signIn), [0, 1, 1, 0], 'the tab that signs out goes by itself')
  for (const tab of [seen, hidden]) assert.deepEqual(marks(tab), ['show-tracker.density'])
  assert.equal(frozen.in(pageIsCurrent), false, 'a tab that slept sends nothing before it leaves')
  frozen.in(() => frozen.window.dispatchEvent(new Event('pageshow')))
  seen.in(() => seen.document.dispatchEvent(new Event('visibilitychange')))
  assert.deepEqual([seen, hidden, frozen].map((tab) => [tab.signIn, tab.reloads]), [[1, 0], [1, 0], [1, 0]])
})

test('once another member is signed in, a tab of the last one is loaded again, and sends nothing meanwhile', () => {
  const { open } = browser()
  const [old, frozen, fresh] = [open(), open(), open()]
  for (const tab of [old, frozen]) tab.in(() => watchMember(ANN))
  frozen.asleep = true
  fresh.in(() => watchMember(BEN))
  assert.deepEqual([old, frozen, fresh].map((tab) => [tab.reloads, tab.signIn]), [[1, 0], [0, 0], [0, 0]])
  assert.deepEqual([old, frozen, fresh].map((tab) => tab.in(pageIsCurrent)), [false, false, true])
  frozen.in(() => frozen.document.dispatchEvent(new Event('visibilitychange')))
  assert.equal(frozen.reloads, 1)
  // Signed out and in again without a new document in between: what the page holds in memory is Ann's.
  const same = browser().open()
  same.in(() => watchMember(ANN)()); same.in(() => watchMember(BEN))
  assert.equal(same.reloads, 1)
})

test('a session that ended by itself is a sign-out for every tab, on the server\'s word only', async (t) => {
  const { open } = browser()
  const [one, two] = [open(), open()]
  one.in(() => watchMember(ANN)); two.in(() => watchMember(ANN)); leaveMarks(one)
  one.in(sessionEnded)
  assert.deepEqual([one.signIn, two.signIn, marks(one)], [1, 1, ['show-tracker.density']])

  // A signed-out page that finds a member's traces asks. An outage (503) or no connection ends nothing.
  const { open: another } = browser(), [member, page] = [another(), another()]
  member.in(() => watchMember(ANN)); leaveMarks(member)
  let status = 503
  t.mock.method(globalThis, 'fetch', async () => { if (!status) throw new TypeError('Failed to fetch'); return new Response(null, { status }) })
  const ask = async () => { const before = globalThis.window; define('window', page.window); try { await checkSessionEnded() } finally { define('window', before) } }
  await ask(); status = 0; await ask()
  assert.deepEqual([member.signIn, page.signIn, marks(member).length], [0, 0, 6])
  status = 401; await ask()
  assert.deepEqual([member.signIn, page.signIn, marks(member)], [1, 0, ['show-tracker.density']])
  const asked = globalThis.fetch.mock.callCount()
  await ask()
  assert.equal(globalThis.fetch.mock.callCount(), asked, 'without traces nothing is asked')
})

test('a suspended member\'s tab goes to the page that says so, their other tabs leave, and that page itself stays able to sign them out', () => {
  const { open } = browser(), [one, two] = [open(), open()]
  one.in(() => watchMember(ANN)); two.in(() => watchMember(ANN)); leaveMarks(one)
  one.in(() => memberHeld('suspended'))
  assert.deepEqual([one.told, one.signIn, two.signIn, marks(one)], [1, 0, 1, ['show-tracker.density']])
  const told = browser().open()
  told.window.location.pathname = '/auth/suspended'
  told.in(() => watchMember(ANN)); told.in(() => memberHeld('suspended'))
  assert.deepEqual([told.told, told.signIn, told.in(pageIsCurrent)], [0, 0, true])
})

test('a second tab of the same member changes nothing, and neither does blocked storage', () => {
  const { open } = browser()
  const [one, two] = [open(), open()]
  one.in(() => watchMember(ANN)); two.in(() => watchMember(ANN))
  one.in(() => one.document.dispatchEvent(new Event('visibilitychange')))
  assert.deepEqual([one.reloads, one.signIn, two.reloads, two.signIn], [0, 0, 0, 0])
  const blocked = open()
  Object.defineProperty(blocked.window, 'localStorage', { get() { throw new Error('blocked') } })
  blocked.in(() => { watchMember(ANN)(); forgetMember(); blocked.window.dispatchEvent(new Event('pageshow')); assert.equal(pageIsCurrent(), true) })
  assert.deepEqual([blocked.reloads, blocked.signIn], [0, 0])
  // It cannot compare, but its requests still say whom it was made for, and it does not take the next member's page into itself.
  assert.equal(blocked.in(pageMember), ANN)
  blocked.in(() => watchMember(BEN))
  assert.equal(blocked.reloads, 1)
})

test('what is unsaved in any tab is known to the tab that signs out, until it is saved or its tab closes', async (t) => {
  // Web Locks of one browser: shared between tabs, each of which has its own copy of the module.
  const held = new Map()
  const locks = {
    async request(name, work) { held.set(name, true); try { return await work({ name }) } finally { held.delete(name) } },
    async query() { return { held: [...held.keys()].map((name) => ({ name, mode: 'exclusive' })), pending: [] } },
  }
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  t.after(() => Object.defineProperty(globalThis, 'navigator', before))
  define('navigator', { locks })
  const here = await import('../../lib/unsaved-work.ts?tab=here'), other = await import('../../lib/unsaved-work.ts?tab=other')
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  const nothing = { here: false, elsewhere: false, asked: false }
  assert.deepEqual(await here.unsavedWork(), nothing)
  const saved = [other.markUnsaved(), other.markUnsaved(true)]
  assert.deepEqual(await here.unsavedWork(), { ...nothing, elsewhere: true })
  assert.deepEqual(await other.unsavedWork(), { here: true, elsewhere: false, asked: true }, 'its own work is not another tab\'s')
  saved[0](); await settled()
  assert.deepEqual(await other.unsavedWork(), { here: false, elsewhere: false, asked: true }, 'an editor that asks by itself is not asked about twice')
  assert.equal((await here.unsavedWork()).elsewhere, true)
  saved[1](); await settled()
  assert.deepEqual(await here.unsavedWork(), nothing)
  // Saved before the browser had handed out the lock: nothing stays held.
  other.markUnsaved()(); await settled()
  assert.equal(held.size, 0)
  define('navigator', {})
  other.markUnsaved()
  assert.deepEqual(await other.unsavedWork(), { ...nothing, here: true }, 'without Web Locks this tab still knows its own')
})

test('an unchanged copy keeps what is stored and takes the tag of the answer, which the next refresh sends', async (t) => {
  installIndexedDb()
  define('window', Object.assign(new EventTarget(), { indexedDB: globalThis.indexedDB }))
  define('document', Object.assign(new EventTarget(), { visibilityState: 'visible', getElementById: () => null, documentElement: { dataset: {} } }))
  const { offlineEnvironment } = await import('../../lib/offline/environment.ts')
  const { readOfflineCopy } = await import('../../lib/offline/store.ts')
  const copy = { schema: 1, environment: offlineEnvironment(), userId: ANN, generatedAt: new Date().toISOString(), windowDays: 30, shows: [], festivals: [], incomplete: [] }
  t.mock.timers.enable({ apis: ['setTimeout'] }) // nothing here waits; a refresh leaves its time limit running
  const answers = [[200, '"copy"'], [304, '"copy.version"'], [304, null], [304, '"copy.next"']]
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent.push(init.headers['If-None-Match'] ?? null)
    const [status, tag] = answers.shift()
    return new Response(status === 200 ? JSON.stringify(copy) : null, { status, headers: tag ? { ETag: tag } : {} })
  })
  for (const outcome of ['saved', 'unchanged', 'unchanged', 'unchanged']) assert.equal(await sync.syncOfflineCopy({ force: true }), outcome)
  assert.deepEqual(sent, [null, '"copy"', '"copy.version"', '"copy.version"'], 'an answer without a tag changes nothing')
  const stored = await readOfflineCopy()
  assert.equal(stored.record.etag, '"copy.next"')
  assert.deepEqual(stored.record.snapshot, copy)
})

test('an offline refresh whose answer breaks off half-way ends, so the next one can run', async (t) => {
  installIndexedDb()
  define('window', Object.assign(new EventTarget(), { indexedDB: globalThis.indexedDB }))
  define('document', Object.assign(new EventTarget(), { visibilityState: 'visible', getElementById: () => null }))
  const flush = async () => { for (let i = 0; i < 60; i += 1) await new Promise((resolve) => setImmediate(resolve)) }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let asked = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    asked += 1
    return new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('{"v"')); init.signal.addEventListener('abort', () => stream.error(init.signal.reason)) } }), { status: 200 })
  })
  let first = null
  void sync.syncOfflineCopy({ force: true }).then((outcome) => { first = outcome })
  await flush()
  assert.equal(asked, 1)
  t.mock.timers.tick(20_000)
  await flush()
  assert.equal(first, null, 'a slow copy is not given up after the 15 seconds the first word may take')
  t.mock.timers.tick(45_000)
  await flush()
  assert.equal(first, 'failed')
  void sync.syncOfflineCopy({ force: true })
  await flush()
  assert.equal(asked, 2)
})

test('every editor that asks before it is closed is known to a sign-out in another tab', () => {
  const files = ['components', 'app'].flatMap((folder) => readdirSync(new URL(`../../${folder}/`, import.meta.url), { recursive: true }).filter((name) => name.endsWith('.tsx')).map((name) => `${folder}/${name}`))
  const missing = files.filter((file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').match(/<DiscardConfirmDialog\b[^>]*/g)?.some((use) => !/\bunsaved=/.test(use)))
  assert.deepEqual(missing, [], 'pass `unsaved` to DiscardConfirmDialog')
})
