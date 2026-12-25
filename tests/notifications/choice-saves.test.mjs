// Settings → Notifications: a second change made before the first save has answered keeps the first one.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { createChoiceSaves } = await import('../../lib/notifications/choice-saves.ts')

/** A server that answers each save when told to, and stores the whole record it was sent, as the real one does. */
function setup(start) {
  const waiting = [], sent = [], shown = []
  const saves = createChoiceSaves({
    send: (body) => { sent.push(body); return new Promise((resolve, reject) => waiting.push({ ok: () => resolve({ value: body }), refuse: () => resolve({ error: 'No' }), drop: () => reject(new TypeError('Failed to fetch')) })) },
    show: (value) => shown.push(value),
  })
  saves.loaded(start)
  const change = (part) => saves.save((current) => ({ next: { ...current, ...part }, body: { ...current, ...part } }))
  return { saves, change, waiting, sent, now: () => shown.at(-1) }
}
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('a second change before the first answer carries both, in order', async () => {
  const t = setup({ lead: 'morning', lock: false })
  const first = t.change({ lead: 'off' }), second = t.change({ lock: true })
  assert.deepEqual(t.now(), { lead: 'off', lock: true }, 'both show at once')
  await settle()
  assert.equal(t.sent.length, 1, 'the second waits for the first')
  t.waiting[0].ok(); await first; await settle()
  assert.deepEqual(t.now(), { lead: 'off', lock: true }, 'the first answer does not take back the second change')
  assert.deepEqual(t.sent[1], { lead: 'off', lock: true })
  t.waiting[1].ok()
  assert.equal(await second, null)
  assert.deepEqual(t.now(), { lead: 'off', lock: true })
})

test('a refused change goes back to what is saved and says so', async () => {
  const t = setup({ lead: 'morning', lock: false })
  const saving = t.change({ lead: 'off' }); await settle()
  t.waiting[0].refuse()
  assert.equal(await saving, 'No')
  assert.deepEqual(t.now(), { lead: 'morning', lock: false })
})

test('without a connection it says so, and the next change still goes out', async () => {
  const t = setup({ lead: 'morning', lock: false })
  const saving = t.change({ lead: 'off' }); await settle()
  t.waiting[0].drop()
  assert.match(await saving, /connection/)
  const next = t.change({ lock: true }); await settle()
  t.waiting[1].ok()
  assert.equal(await next, null)
  assert.deepEqual(t.now(), { lead: 'morning', lock: true })
})
