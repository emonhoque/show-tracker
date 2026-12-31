// "Last active" (FT-0416): when an open page says that somebody is here, and what the route passes on. The limit over all devices is the database's (last-active-database.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const { ActivityNote, ACTIVITY_EVERY_MS } = await import(new URL('components/ActivityNote.tsx', root).href)

async function open(t, visible, run) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2027-01-30T12:00:00Z') })
  const state = { visible, ok: true, sent: [] }
  const Page = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (state.visible ? 'visible' : 'hidden') })
    return createElement(ActivityNote)
  }
  try {
    await mount(t, async () => ({ default: Page }), { '/api/profile/activity': (init) => { state.sent.push(init); return state.ok ? new Response(null, { status: 204 }) : json({ error: 'x' }, 503) } }, async (view) => {
      const back = async (type, on = view.window) => { await act(async () => on.dispatchEvent(new view.window.Event(type))); await view.settle() }
      await run({ state, back, later: async (ms) => { await act(async () => t.mock.timers.tick(ms)); await view.settle() }, document: view.window.document })
    })
  } finally { t.mock.timers.reset() }
}

test('opening says so once; an early return says nothing, one after fifteen minutes does; a page only left open is silent', async (t) => {
  await open(t, true, async ({ state, back, later }) => {
    assert.equal(state.sent.length, 1)
    assert.deepEqual([state.sent[0].method, state.sent[0].body], ['POST', undefined], 'no member, time, page or device is sent')
    await later(ACTIVITY_EVERY_MS - 1); await back('focus')
    assert.equal(state.sent.length, 1)
    await later(ACTIVITY_EVERY_MS * 8)
    assert.equal(state.sent.length, 1, 'nothing by itself')
    await back('focus'); await back('focus'); await back('online')
    assert.equal(state.sent.length, 2)
  })
})

test('a page in the background is silent until somebody looks at it, and a failure is tried at the next return', async (t) => {
  await open(t, false, async ({ state, back, document }) => {
    await back('online'); await back('focus')
    assert.equal(state.sent.length, 0)
    state.visible = true; state.ok = false; await back('visibilitychange', document)
    assert.equal(state.sent.length, 1)
    state.ok = true; await back('focus')
    assert.equal(state.sent.length, 2)
    await back('focus')
    assert.equal(state.sent.length, 2)
  })
})
