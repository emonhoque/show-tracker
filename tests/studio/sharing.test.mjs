// "Save image" of a card, a stub and a poster: the share sheet where there is one, a download where there is none, and never a download nobody asked for.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { shareMade } = await import('../../lib/artwork/share.ts')
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const refusal = (name) => Object.assign(new Error(name), { name })

/** A device whose share sheet gives these answers one after the other. */
async function on({ userAgent, maxTouchPoints = 5, answers }, work) {
  const shared = [], downloaded = [], before = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), { document } = globalThis
  const share = async ({ files, ...more }) => { shared.push({ name: files[0].name, type: files[0].type, more }); const answer = answers.shift(); if (answer) throw refusal(answer) }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent, maxTouchPoints, ...(answers && { share, canShare: () => true }) } })
  globalThis.document = { createElement: () => ({ click() { downloaded.push(this.download) }, remove() {} }), body: { append() {} } }
  try { return { answer: await work(), shared, downloaded } } finally { Object.defineProperty(globalThis, 'navigator', before); globalThis.document = document }
}
const picture = () => shareMade(new Blob(['x'], { type: 'image/jpeg' }), 'fen-stub.jpg')

test.before(() => { test.mock.timers.enable({ apis: ['setTimeout'] }) })
test.after(() => test.mock.timers.reset())

test('a phone and a tablet get the share sheet with the picture alone, and nothing is downloaded beside it', async () => {
  for (const userAgent of [IPHONE, MAC]) assert.deepEqual(await on({ userAgent, answers: [undefined] }, picture), { answer: 'shared', shared: [{ name: 'fen-stub.jpg', type: 'image/jpeg', more: {} }], downloaded: [] })
})
test('a share sheet that is closed again downloads nothing', async () => {
  assert.deepEqual((({ answer, downloaded }) => [answer, downloaded])(await on({ userAgent: IPHONE, answers: ['AbortError'] }, picture)), ['cancelled', []])
})
test('where the tap was too long ago, one more tap opens the sheet; only when that fails too it is downloaded', async () => {
  for (const [second, outcome, files] of [[undefined, 'shared', []], ['AbortError', 'cancelled', []], ['NotAllowedError', 'downloaded', ['fen-stub.jpg']]]) {
    const { answer, shared, downloaded } = await on({ userAgent: IPHONE, answers: ['NotAllowedError', second] }, async () => { const again = await picture(); assert.equal(typeof again, 'function'); return again() })
    assert.deepEqual([answer, shared.length, downloaded], [outcome, 2, files])
  }
})
test('a computer, and a phone without a share sheet for files, download as before', async () => {
  for (const device of [{ userAgent: WINDOWS, maxTouchPoints: 0, answers: [undefined] }, { userAgent: MAC, maxTouchPoints: 0, answers: [undefined] }, { userAgent: IPHONE }]) {
    const { answer, shared, downloaded } = await on(device, picture)
    assert.deepEqual([answer, shared, downloaded], ['downloaded', [], ['fen-stub.jpg']])
  }
})
