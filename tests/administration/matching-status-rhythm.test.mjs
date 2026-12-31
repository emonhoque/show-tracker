// How often an open administration page asks for the Apple Music matching figures (lib/hooks/use-release-matching.ts): every 15 seconds while
// they move, every two minutes once they stand still, at once on a return to the page, and never in the background. Mocked time, stubbed route.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { root } from '../helpers/ui/route-harness.mjs'

const { useReleaseMatching } = await import(new URL('lib/hooks/use-release-matching.ts', root))

test('the figures are read often only while they move', async (t) => {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  let visibility = 'visible'
  Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
  for (const [key, value] of Object.entries({ window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2027-03-01T12:00:00Z') })
  let asked = 0
  let linked = 1
  t.mock.method(globalThis, 'fetch', async () => { asked += 1; return Response.json({ counts: { linked } }) })
  const { createRoot } = await import('react-dom/client')
  const changed = () => {}
  const Card = () => { useReleaseMatching({ onChanged: changed }); return null }
  const page = createRoot(window.document.getElementById('root'))
  await act(async () => { page.render(createElement(Card)) })
  /** Requests sent in so many minutes. */
  const during = async (minutes) => {
    const before = asked
    for (let i = 0; i < minutes * 4; i += 1) await act(async () => { t.mock.timers.tick(15_000); for (let turn = 0; turn < 5; turn += 1) await new Promise((done) => setImmediate(done)) })
    return asked - before
  }
  assert.ok(await during(5) >= 19, 'just opened')
  await during(1)
  assert.equal(await during(20), 10, 'nothing moves')
  linked = 2
  await during(2)
  assert.equal(await during(3), 12, 'a batch has linked something')
  await during(5)
  visibility = 'hidden'
  assert.equal(await during(10), 0)
  visibility = 'visible'
  const before = asked
  await act(async () => { window.document.dispatchEvent(new window.Event('visibilitychange')) })
  assert.equal(asked - before, 1, 'at once on return')
  await act(async () => { page.unmount() })
})
