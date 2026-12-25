// What a member opened yesterday is there when the application is opened again (lib/page-answers.tsx with lib/kept/store.ts): shown at once
// and read again, for that member alone, and gone from the device with a change, a sign-out or a refused session. The real modules in
// jsdom against a small IndexedDB, stubbed fetch. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { act, createElement } from 'react'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

const root = new URL('../../', import.meta.url)
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/') && /\.tsx?(?:\?|$)/.test(url)
registerHooks({
  resolve(specifier, context, next) {
    const own = specifier.startsWith('@/') ? new URL(specifier.slice(2), root) : specifier.startsWith('.') && inRepo(context.parentURL ?? '') ? new URL(specifier, context.parentURL) : null
    if (own) for (const end of ['.tsx', '.ts']) {
      const url = new URL(own.href + end)
      if (existsSync(url)) return { shortCircuit: true, url: url.href }
    }
    return next(specifier, context)
  },
  load: (url, context, next) => inRepo(url) ? transpileTsx(url, { es2022: true }) : next(url, context),
})
const ANN = '10000000-0000-4000-8000-0000000000a1', BEN = '10000000-0000-4000-8000-0000000000b2'
const LIST = '/api/shows/upcoming', MUSIC = '/api/releases?days=30&weeks=13', MONEY = '/api/costs/shows?year=2027&include=summary'

const { window, restore } = installDom({ url: 'http://localhost/' })
globalThis.requestIdleCallback = (work) => setTimeout(work, 0)
const device = installIndexedDb()
let status = 200
window.fetch = async () => new Response('{}', { status })
const { createRoot } = await import('react-dom/client')
const reactRoot = createRoot(window.document.getElementById('root'))
test.after(async () => { await act(() => reactRoot.unmount()); restore() })

let loads = 0
/** The application opened anew on the same device. The store is one module for both, as its state is what the device holds. */
async function open(member) {
  const memory = await import(new URL(`lib/page-answers.tsx?opening=${loads += 1}`, root).href)
  await act(async () => { reactRoot.render(null) })
  await act(async () => { reactRoot.render(createElement(memory.AnswerMemory, { account: member })) })
  await rest()
  return memory
}
const rest = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const leave = async () => { window.dispatchEvent(new window.Event('pagehide')); await rest() }
const onDevice = () => [...device.rows('show-tracker-kept', 'texts').keys()].sort()

/** The device answers when it can: the outcome is waited for, not a number of milliseconds (a busy computer needs more of them). */
async function soon(read, expected) {
  for (const until = Date.now() + 5000; Date.now() < until && !isDeepStrictEqual(read(), expected);) await rest(10)
  assert.deepEqual(read(), expected)
}

test('yesterday\'s answers are there again, without what may not stay on the device', async () => {
  const before = await open(ANN)
  for (const url of [LIST, MUSIC, MONEY]) before.answerKeeper(url)([url])
  await leave()
  await soon(() => onDevice(), [MUSIC, LIST].sort())
  const after = await open(ANN)
  await soon(() => [LIST, MUSIC, MONEY].map((url) => after.keptAnswer(url)), [[LIST], [MUSIC], null])
})

test('a finger that lands before the quiet moment has the device read at once', async () => {
  const idle = globalThis.requestIdleCallback
  let wait = 0
  globalThis.requestIdleCallback = (_, { timeout }) => { wait = timeout } // the page never gets quiet
  try {
    const app = await open(ANN)
    assert.equal(app.keptAnswer(LIST), null)
    assert.ok(wait > 0 && wait <= 300, `read after ${wait} ms at the latest`)
    window.document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    await soon(() => app.keptAnswer(LIST), [LIST])
  } finally { globalThis.requestIdleCallback = idle }
})

test('a change takes from the device what it may have touched', async () => {
  const app = await open(ANN)
  await soon(() => app.keptAnswer(LIST), [LIST])
  await window.fetch('/api/rsvp', { method: 'POST' })
  await rest()
  await soon(() => onDevice(), [MUSIC])
})

test('what the server no longer gives this member is gone from the device, a server error is not', async () => {
  const SHOW = '/api/shows/bass-night-2027'
  const app = await open(ANN)
  app.answerKeeper(SHOW)(['kept'])
  await leave()
  status = 500
  await window.fetch(SHOW)
  await rest()
  await soon(() => [app.keptAnswer(SHOW), onDevice().includes(SHOW)], [['kept'], true])
  status = 404
  await window.fetch(SHOW)
  await rest()
  await soon(() => [app.keptAnswer(SHOW), onDevice()], [null, [MUSIC]])
  status = 200
})

test('a refused session empties the device, and another member never sees anything', async () => {
  const ann = await open(ANN)
  ann.answerKeeper(LIST)(['Ann'])
  await leave()
  await soon(() => onDevice().includes(LIST), true)
  const ben = await open(BEN)
  await soon(() => [ben.keptAnswer(LIST), onDevice()], [null, []])
  ben.answerKeeper(LIST)(['Ben'])
  await leave()
  await soon(() => onDevice(), [LIST])
  status = 401
  await window.fetch('/api/profile')
  await rest()
  await soon(() => [ben.keptAnswer(LIST), onDevice()], [null, []])
})

test('what the tab already holds when the store opens is saved, the page that opened the application included', async () => {
  status = 200
  const HOME = '/api/shows/upcoming'
  const idle = globalThis.requestIdleCallback
  let ready
  globalThis.requestIdleCallback = (work) => { ready ??= work } // the store is opened when the test says
  try {
    await act(async () => { reactRoot.render(null) })
    const app = await open(BEN)
    app.answerKeeper(HOME)(['launch page'])
    globalThis.requestIdleCallback = idle
    ready()
    await rest()
    await leave()
    await soon(() => onDevice().includes(HOME), true)
  } finally { globalThis.requestIdleCallback = idle }
})

test('a change clears what another tab saved, though this one never read it', async () => {
  const other = await open(BEN)
  const SHOW = '/api/shows/another-tab-2027'
  other.answerKeeper(SHOW)(['saved by the other tab'])
  await leave()
  await soon(() => onDevice().includes(SHOW), true)
  const store = await import(new URL('lib/kept/store.ts', root).href)
  await store.dropKept(BEN, (url) => url.startsWith('/api/shows/'))
  await soon(() => onDevice().includes(SHOW), false)
})

test('after saving is turned off and on again, the next page is saved without a reload', async () => {
  const offline = await import(new URL('lib/offline/store.ts', root).href)
  const app = await open(BEN)
  const page = async () => {
    await act(async () => { reactRoot.render(null) })
    await act(async () => { reactRoot.render(createElement(app.AnswerMemory, { account: BEN })) })
    await rest()
  }
  await act(async () => { await offline.setOfflinePaused(true) })
  await page()
  app.answerKeeper(LIST)(['while off'])
  await leave()
  assert.deepEqual(onDevice(), [], 'nothing is kept while saving is off')
  await act(async () => { await offline.setOfflinePaused(false) })
  await page()
  app.answerKeeper(LIST)(['on again'])
  await leave()
  await soon(() => onDevice().includes(LIST), true)
})
