// What a member made in the Journal and in Studio stays theirs while an administrator has the feature off for them (V2.3.6): beside the export of their
// data the pictures can be downloaded and everything can be deleted. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const id = (n) => `30000000-0000-4000-8000-00000000000${n}`
const card = (n, day) => ({ id: id(n), showId: null, revision: n, facts: { day, showName: `Night ${n}` }, previewUrl: null, updatedAt: '2027-01-01T00:00:00Z' })
const kept = ({ journalOff = true, stubsOff = true, festivalsOff = true, cards = [card(1, '2026-05-01'), card(2, '2027-01-02')], creations = [{ id: id(3), kind: 'stub', revision: 4 }] } = {}) =>
  ({ journal: { off: journalOff, cards }, stubs: { off: stubsOff, creations: creations.filter(({ kind }) => kind === 'stub') }, festivals: { off: festivalsOff, creations: creations.filter(({ kind }) => kind === 'festival') } })

async function open(t, state, run, refuse = () => null) {
  globalThis.routeStatesToasts = []
  const sent = [], now = { state }
  const load = async () => {
    const { KeptThings } = await import(new URL('components/settings/KeptThings.tsx', root).href)
    return { default: () => createElement(KeptThings) }
  }
  const remove = (init, url) => { sent.push([init.method, url.pathname, JSON.parse(init.body)]); return refuse(url.pathname) ?? json({ ok: true }) }
  const routes = { '/api/profile/kept': () => (now.state ? json(now.state) : json({}, 500)), ...Object.fromEntries([[1, 'journal'], [2, 'journal'], [3, 'studio'], [4, 'studio']].map(([n, kind]) => [`/api/${kind}/${id(n)}`, remove])) }
  await mount(t, load, routes, async (view) => {
    await view.settle()
    const press = async (name) => { const node = [...view.window.document.querySelectorAll('button')].find((one) => one.textContent.trim() === name); assert.ok(node, name); await act(async () => node.click()); await view.settle() }
    await run({ view, sent, now, press, body: () => view.window.document.body.textContent })
  })
}

test('off for the member: what is kept is said, and it goes only after a confirmation, each with the revision that was seen', async (t) => {
  await open(t, kept(), async ({ view, sent, now, press, body }) => {
    assert.match(view.text(), /The Journal is currently unavailable\. Your 2 Journal cards are saved\./)
    assert.match(view.text(), /Ticket stubs are currently unavailable\. Your 1 ticket stub is saved\./)
    await press('Delete 2 Journal cards')
    assert.deepEqual(sent, [])
    assert.match(body(), /Delete your 2 Journal cards\?.*cannot be undone/)
    now.state = kept({ cards: [] })
    await press('Delete')
    assert.deepEqual(sent, [['DELETE', `/api/journal/${id(1)}`, { revision: 1 }], ['DELETE', `/api/journal/${id(2)}`, { revision: 2 }]])
    assert.doesNotMatch(view.text(), /Journal/)
    assert.equal(globalThis.routeStatesToasts[0].title, '2 Journal cards deleted')
  })
})

test('one part of Studio off: only what was made there is offered, and only that goes', async (t) => {
  const creations = [{ id: id(3), kind: 'stub', revision: 4 }, { id: id(4), kind: 'festival', revision: 2 }]
  await open(t, kept({ journalOff: false, stubsOff: false, cards: [], creations }), async ({ view, sent, now, press }) => {
    assert.match(view.text(), /^Dream festivals are currently unavailable\. Your 1 dream festival is saved\.Delete 1 dream festival$/)
    await press('Delete 1 dream festival')
    now.state = kept({ journalOff: false, stubsOff: false, cards: [], creations: creations.slice(0, 1) })
    await press('Delete')
    assert.deepEqual(sent, [['DELETE', `/api/studio/${id(4)}`, { revision: 2 }]])
    assert.equal(view.text(), '')
  })
})

test('while the member has the features nothing is offered for deletion here; the pictures are', async (t) => {
  await open(t, kept({ journalOff: false, stubsOff: false, festivalsOff: false }), async ({ view }) => {
    assert.match(view.text(), /The file includes the text of your 2 Journal cards/)
    assert.equal(view.container.querySelectorAll('button').length, 1)
  })
  await open(t, kept({ journalOff: false, stubsOff: false, festivalsOff: false, cards: [] }), async ({ view }) => assert.equal(view.text(), ''))
})

test('a deletion that breaks off is said and what is left is read again; an answer that cannot be read is not "nothing"', async (t) => {
  await open(t, kept({ creations: [] }), async ({ now, press, body }) => {
    now.state = kept({ cards: [card(2, '2027-01-02')], creations: [] })
    await press('Delete 2 Journal cards')
    await press('Delete')
    assert.match(body(), /Not everything could be deleted/)
    assert.match(body(), /Your 1 Journal card is saved\./)
  }, (path) => (path.endsWith('2') ? json({}, 500) : null))
  await open(t, null, async ({ view }) => assert.match(view.text(), /Could not check for Journal cards/))
})
