// The offline page opens the full application by itself when the connection is back, once per address (DR-508).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { AWAY_MS, mayReopenByItself, REOPEN_AGAIN_AFTER_MS, serverAnsweredMember, watchUse } = await import('../../lib/offline/reopen.ts')
const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) } }

test('once per address: coming back to the offline page does not reload it again', () => {
  const store = memory()
  assert.equal(mayReopenByItself(() => store, '/music', 1_000), true)
  assert.equal(mayReopenByItself(() => store, '/music', 2_000), false)
  assert.equal(mayReopenByItself(() => store, '/profile', 3_000), true)
  assert.equal(mayReopenByItself(() => store, '/profile', 3_000 + REOPEN_AGAIN_AFTER_MS), true)
})

test('where the browser keeps nothing, it does not reload by itself', () => {
  assert.equal(mayReopenByItself(() => { throw new Error('blocked') }, '/music', 1_000), false)
})

test('only an answer of the server to this member opens the full application: never a failure, no connection or a sign-out', () => {
  for (const outcome of ['saved', 'unchanged', 'storage-full']) assert.equal(serverAnsweredMember(outcome), true, outcome)
  for (const outcome of ['offline', 'failed', 'signed-out', 'skipped', 'unavailable']) assert.equal(serverAnsweredMember(outcome), false, outcome)
})

test('a saved page in use is never taken away; coming back after a while opens it anew', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  let time = 0, openings = 0
  const use = watchUse(page, () => { openings += 1 }, () => time)
  const show = (state) => { page.visibilityState = state; page.dispatchEvent(new Event('visibilitychange')) }
  assert.equal(use.inUse(), false)
  page.dispatchEvent(new Event('scroll'))
  assert.equal(use.inUse(), false, 'the browser puts the scroll position back by itself')
  page.dispatchEvent(new Event('pointerdown'))
  assert.equal(use.inUse(), true)
  show('hidden'); time += AWAY_MS - 1; show('visible')
  assert.deepEqual([use.inUse(), openings], [true, 0], 'a short look elsewhere')
  show('hidden'); time += AWAY_MS; show('visible')
  assert.deepEqual([use.inUse(), openings], [false, 1])
  use.stop()
  page.dispatchEvent(new Event('keydown'))
  assert.equal(use.inUse(), false)
})
