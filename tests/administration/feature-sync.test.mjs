// V2.3.6 (DEC-1087): a page that is open follows Access Management, so that a preview turned on or off on one device is there or gone on the others without
// a reload. The question itself (GET /api/profile/features), and when an open page asks it. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const load = (path) => import(new URL(path, root).href)

/** A page with these features off, whose server says what `state.answer` returns. Time stands still until `later` moves it. */
async function open(t, administrator, off, run) {
  const { FeatureSync, ADMIN_EVERY_MS } = await load('components/features/FeatureSync.tsx')
  const { FeatureVisibilityProvider } = await load('components/features/FeatureVisibility.tsx')
  globalThis.routeStatesRefreshed = 0
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2027-01-22T12:00:00Z') })
  const state = { answer: () => json({ off }), show: null }
  const { useState } = await import('react')
  const Page = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    const [now, setNow] = useState(off)
    state.show = setNow
    return createElement(FeatureVisibilityProvider, { initial: {}, off: now }, createElement(FeatureSync, { administrator }))
  }
  try {
    await mount(t, async () => ({ default: Page }), { '/api/profile/features': () => state.answer() }, async (view) => {
      const asked = () => view.requests.filter((path) => path.startsWith('/api/profile/features')).length
      const later = async (ms) => { await act(async () => t.mock.timers.tick(ms)); await view.settle() }
      const back = async () => { await act(async () => view.window.dispatchEvent(new view.window.Event('focus'))); await view.settle() }
      const refreshed = () => globalThis.routeStatesRefreshed
      await run({ view, state, asked, later, back, refreshed, every: ADMIN_EVERY_MS })
    })
  } finally { t.mock.timers.reset() }
}

test('an administrator’s open page asks every few seconds and is read again once when something changed on another device', async (t) => {
  await open(t, true, ['studio', 'recap'], async ({ state, asked, later, refreshed, every }) => {
    assert.ok(every <= 20_000, 'soon enough to be called at once')
    await later(every)
    assert.deepEqual([asked(), refreshed()], [1, 0], 'nothing changed: nothing happens')
    state.answer = () => json({ off: ['recap'] })
    await later(every)
    assert.equal(refreshed(), 1)
    await later(every)
    assert.deepEqual([asked(), refreshed()], [3, 1], 'the same answer does not read the page over and over')
    await act(async () => state.show(['recap']))
    await later(every)
    state.answer = () => json({ off: ['studio', 'recap'] })
    await later(every)
    assert.equal(refreshed(), 2, 'and it ends the same way')
  })
})

test('a page nobody touches stops asking, and asks at once when somebody is back', async (t) => {
  await open(t, true, ['studio'], async ({ view, asked, later, every }) => {
    for (let i = 0; i < 40; i += 1) await later(every)
    const quiet = asked()
    assert.ok(quiet >= 15 && quiet <= 21, `${quiet}`)
    await later(every * 10)
    assert.equal(asked(), quiet)
    await act(async () => view.window.dispatchEvent(new view.window.Event('pointerdown')))
    await view.settle()
    assert.equal(asked(), quiet + 1)
  })
})

test('a member’s page asks only when they come back, once a minute at most, and a failed answer changes nothing', async (t) => {
  await open(t, false, ['studio'], async ({ state, asked, later, back, refreshed }) => {
    await later(10 * 60_000)
    assert.equal(asked(), 0, 'no page asks by itself')
    await back(); await back()
    assert.equal(asked(), 1)
    for (const answer of [() => json({ error: 'no' }, 503), () => json({ error: 'no' }, 401), () => json({ off: 'studio' }), () => { throw new TypeError('offline') }]) {
      state.answer = answer
      await later(61_000); await back()
    }
    assert.deepEqual([asked(), refreshed()], [5, 0])
    state.answer = () => json({ off: ['studio', 'recap'] })
    await later(61_000); await back()
    assert.equal(refreshed(), 1, 'a feature that was turned off is gone from a page that was open')
  })
})
