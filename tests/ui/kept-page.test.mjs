// A page kept by the router (components/KeptPage.tsx), Home for one: at once on screen when it is opened again, read again behind it when it is
// more than a minute old, and never shown at all once the member has changed something. The real component in jsdom. Synthetic data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'next/navigation': 'const router = { refresh() { globalThis.homeRefreshes += 1 } }; export const useRouter = () => router',
  '@/lib/page-answers': 'export const changesSoFar = () => globalThis.homeChanges',
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier, context),
  load: (url, context, next) => url.startsWith(new URL('components/', root).href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context),
})
const { window, restore } = installDom({ url: 'http://localhost/' })
const { createRoot } = await import('react-dom/client')
const { KeptPage } = await import(new URL('components/KeptPage.tsx', root).href)
const reactRoot = createRoot(window.document.getElementById('root'))
test.after(async () => { await act(() => reactRoot.unmount()); restore() })

const MINUTE = 60_000
/** What stands on screen in each pass while Home drawn at `drawnAt` is opened, and how often it is read again. */
async function open(drawnAt, page = 'home') {
  globalThis.homeRefreshes = 0
  const passes = []
  const Part = ({ name }) => { passes.push(name); return null }
  await act(async () => { reactRoot.render(null) })
  await act(async () => { reactRoot.render(createElement(KeptPage, { page, drawnAt: new Date(drawnAt).toISOString(), waiting: createElement(Part, { name: 'waiting' }) }, createElement(Part, { name: 'home' }))) })
  return { first: passes[0], last: passes.at(-1), refreshes: globalThis.homeRefreshes }
}

test('Home opened again is there at once, and is read again only when it is more than a minute old', async (t) => {
  globalThis.homeChanges = 0
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const drawn = Date.now()
  assert.deepEqual(await open(drawn), { first: 'home', last: 'home', refreshes: 0 })
  t.mock.timers.tick(MINUTE - 1)
  assert.deepEqual(await open(drawn), { first: 'home', last: 'home', refreshes: 0 })
  t.mock.timers.tick(2)
  assert.deepEqual(await open(drawn), { first: 'home', last: 'home', refreshes: 1 })
})

test('after a change of the member the older Home is not shown; without an answer it comes back rather than nothing', async () => {
  const drawn = Date.now()
  assert.equal((await open(drawn)).refreshes, 0)
  globalThis.homeChanges += 1
  assert.deepEqual(await open(drawn), { first: 'waiting', last: 'home', refreshes: 1 })
  assert.deepEqual(await open(drawn + 5), { first: 'home', last: 'home', refreshes: 0 }, 'the new Home holds the change')
})

test('a Home that was fetched for a touch and never opened is read again when it is old', async () => {
  assert.deepEqual(await open(Date.now() - 2 * MINUTE), { first: 'home', last: 'home', refreshes: 1 })
})

test('one kept page never stands in for another: each has its own latest', async () => {
  const drawn = Date.now() + 100
  assert.equal((await open(drawn)).refreshes, 0)
  assert.equal((await open(drawn + 1, 'passport')).refreshes, 0)
  globalThis.homeChanges += 1
  assert.deepEqual(await open(drawn), { first: 'waiting', last: 'home', refreshes: 1 }, 'Home is still known after the other page was shown')
  assert.deepEqual(await open(drawn + 1, 'passport'), { first: 'waiting', last: 'home', refreshes: 1 })
})
