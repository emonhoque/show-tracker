// What a browser keeps of one member never reaches the next one, and a tab of the last member is not used by the next (lib/this-member.ts);
// and a refresh of the offline copy whose answer breaks off ends (lib/offline/sync.ts). Small stand-ins for the browser; synthetic data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { clearMemberMarks, watchMember } = await import('../../lib/this-member.ts')
const { liveStorageKey } = await import('../../lib/companion/live.ts')
const { settleGuestQuestion } = await import('../../lib/show-guests.ts')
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
    const tab = { reloads: 0, asleep: false }
    tab.window = Object.assign(new EventTarget(), { location: { reload() { tab.reloads += 1 } }, sessionStorage: area('session').view(tab) })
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
  tab.window.localStorage.setItem(liveStorageKey(SHOW), '{}')
  settleGuestQuestion(tab.window.localStorage, SHOW)
  tab.window.localStorage.setItem('show-tracker.density', 'compact')
})
const marks = (tab) => ['show-tracker-history-ticks', 'show-tracker-list:shows'].filter((key) => tab.window.sessionStorage.getItem(key) !== null)
  .concat([liveStorageKey(SHOW), 'show-tracker.guest-question', 'show-tracker.density'].filter((key) => tab.window.localStorage.getItem(key) !== null))

test('signing out, or another member signing in, leaves none of the last member\'s ticks, places and answers; the device\'s own choices stay', () => {
  const out = browser().open()
  out.in(() => watchMember(ANN)); leaveMarks(out)
  out.in(clearMemberMarks)
  assert.deepEqual(marks(out), ['show-tracker.density'])

  const tab = browser().open()
  tab.in(() => watchMember(ANN)); leaveMarks(tab)
  tab.in(() => watchMember(ANN))
  assert.equal(marks(tab).length, 5, 'the same member keeps everything')
  tab.in(() => watchMember(BEN))
  assert.deepEqual(marks(tab), ['show-tracker.density'])
})

test('a tab of the last member is loaded again once another member is signed in: at once, or when it is next looked at', () => {
  const { open } = browser()
  const [old, hidden, frozen, fresh] = [open(), open(), open(), open()]
  for (const tab of [old, hidden, frozen]) tab.in(() => watchMember(ANN))
  hidden.document.visibilityState = 'hidden'
  frozen.asleep = true
  fresh.in(() => watchMember(BEN))
  assert.deepEqual([old, hidden, frozen, fresh].map((tab) => tab.reloads), [1, 0, 0, 0])
  hidden.document.visibilityState = 'visible'
  hidden.in(() => hidden.document.dispatchEvent(new Event('visibilitychange')))
  frozen.in(() => frozen.window.dispatchEvent(new Event('pageshow')))
  assert.deepEqual([hidden.reloads, frozen.reloads], [1, 1])
})

test('a second tab of the same member, and a sign-out, reload nothing; blocked storage changes nothing', () => {
  const { open } = browser()
  const [one, two] = [open(), open()]
  one.in(() => watchMember(ANN)); two.in(() => watchMember(ANN))
  two.in(clearMemberMarks)
  one.in(() => one.document.dispatchEvent(new Event('visibilitychange')))
  assert.deepEqual([one.reloads, two.reloads], [0, 0])
  const blocked = open()
  Object.defineProperty(blocked.window, 'localStorage', { get() { throw new Error('blocked') } })
  blocked.in(() => { watchMember(ANN)(); clearMemberMarks() })
  assert.equal(blocked.reloads, 0)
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

test('the one way to sign out clears these marks, and only once the server confirmed it', async () => {
  const source = await (await import('node:fs/promises')).readFile(new URL('../../lib/sign-out-client.ts', import.meta.url), 'utf8')
  assert.match(source, /catch \(redirect\) \{\s*clearMemberMarks\(\)/)
})
