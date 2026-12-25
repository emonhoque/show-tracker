// The offline page opens the full application by itself when the connection is back, once per address (DR-508).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { mayReopenByItself, REOPEN_AGAIN_AFTER_MS } = await import('../../lib/offline/reopen.ts')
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
