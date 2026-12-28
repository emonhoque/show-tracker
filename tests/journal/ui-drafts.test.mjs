// Journal: unfinished cards on the device, and what a save may and may not take off it. Every way a save can fail is here with a made-up
// server; after each of them the photos that are not on the card must still be on the device. Synthetic data only.
import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'

const { control, rows } = installIndexedDb()
const stored = new Map()
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) }

const drafts = await import('../../lib/journal/drafts.ts')
const { saveDraft, settleSaving } = await import('../../lib/journal/save.ts')
const { JournalError } = await import('../../lib/journal/client.ts')
const { photoIdsOf } = await import('../../lib/journal/document.ts')

const ME = 'member-a', OTHER = 'member-b', CARD = 'card-1'
const photos = (n) => new Map(Array.from({ length: n }, (_, i) => [`photo-${i + 1}`, { bytes: new ArrayBuffer(10 + i), w: 4, h: 3 }]))
const piece = (photo) => ({ id: `on-${photo}`, kind: 'photo', x: 1, y: 1, w: 1, h: 1, rot: 0, photo, zoom: 1, px: 0.5, py: 0.5 })
const layout = (...on) => ({ format: 1, design: null, colors: ['#ffffff', '#000000', '#ff0000', '#dddddd'], pieces: on.map(piece) })
const draftWith = (held, on, more = {}) => ({
  cardId: CARD, showId: 'show-1', baseRevision: 0, facts: { showName: 'Night Bureau', day: '2026-12-04', venue: '', city: '', code: '', artists: [], stamp: null },
  layout: layout(...on), notes: '', photos: [...held.keys()], sent: [], change: 1, updatedAt: '2026-12-05T10:00:00Z', ...more,
})
const onDevice = () => ({ drafts: [...rows('show-tracker-journal', 'drafts').keys()], photos: [...rows('show-tracker-journal', 'photos').keys()].sort() })

/** The server as the contract describes it: a card, the photos that arrived, one answer for each save number. */
function server() {
  const state = { cards: new Map(), arrived: new Map(), saves: new Map(), log: [], fail: () => null }
  const reach = (what, detail) => { state.log.push(detail ? `${what} ${detail}` : what); const error = state.fail(what, detail); if (error) throw error }
  const api = {
    async sendPhoto({ photoId, kind, bytes }) { reach('send', kind === 'preview' ? 'preview' : photoId); state.arrived.set(photoId, bytes.byteLength) },
    async save(request) {
      reach('save')
      if (state.saves.has(request.saveId)) return state.saves.get(request.saveId)
      const card = state.cards.get(request.cardId), revision = card?.revision ?? 0
      if (revision !== request.baseRevision) throw new JournalError('revision', { revision })
      const missing = [...request.photoIds, request.previewId].filter((id) => !state.arrived.has(id))
      if (missing.length) throw new JournalError('missing_photos', { photoIds: missing })
      const result = { saveId: request.saveId, cardId: request.cardId, revision: revision + 1, photoIds: request.photoIds }
      state.cards.set(request.cardId, { revision: revision + 1, layout: request.layout, notes: request.notes })
      state.saves.clear(); state.saves.set(request.saveId, result) // only the last save is known
      const after = state.fail('saved'); if (after) throw after
      return result
    },
    async saved(saveId) { reach('asked'); return state.saves.get(saveId) ?? null },
  }
  return { state, api }
}
let ids = 0
const toolsFor = (api, held) => ({ api, photos: held, preview: async () => new ArrayBuffer(3), keep: (draft) => drafts.keepDraft(ME, draft, held), drop: drafts.dropDraft, newId: () => `new-${++ids}` })
const offline = () => new JournalError('offline')

beforeEach(async () => { await drafts.claimDrafts('nobody'); await drafts.claimDrafts(ME); control.limit = Infinity })

test('eight photos chosen, two on the card: two are sent, and all eight leave the device only once the save is confirmed', async () => {
  const held = photos(8), { state, api } = server(), draft = draftWith(held, ['photo-2', 'photo-5'])
  await drafts.keepDraft(ME, draft, held)
  state.fail = (what) => { if (what === 'save') assert.equal(onDevice().photos.length, 8); return null }
  const outcome = await saveDraft(draft, toolsFor(api, held))
  assert.equal(outcome.state, 'saved')
  assert.deepEqual(state.log, ['send photo-2', 'send photo-5', 'send preview', 'save'])
  assert.deepEqual(onDevice(), { drafts: [], photos: [] })
})

test('without a connection nothing leaves the device, and Done again sends only what is missing', async () => {
  const held = photos(4), { state, api } = server(), draft = draftWith(held, ['photo-1', 'photo-2', 'photo-3'])
  state.fail = (what, id) => (id === 'photo-3' ? offline() : null)
  const first = await saveDraft(draft, toolsFor(api, held))
  assert.deepEqual([first.state, first.why, onDevice().photos.length], ['kept', 'offline', 4])
  state.fail = () => null; state.log = []
  const second = await saveDraft(first.draft, toolsFor(api, held))
  assert.equal(second.state, 'saved')
  assert.deepEqual(state.log, ['asked', 'send photo-3', 'send preview', 'save'])
  assert.equal(second.result.saveId, first.draft.saving.saveId, 'the same save number for every attempt')
})

test('a refused save keeps every photo and says why', async () => {
  for (const code of ['member_full', 'store_full', 'too_large', 'off', 'signed_out', 'not_attended', 'too_many_waiting', 'failed']) {
    const held = photos(3), { state, api } = server()
    state.fail = (what) => (what === 'save' ? new JournalError(code) : null)
    const outcome = await saveDraft(draftWith(held, ['photo-1']), toolsFor(api, held))
    assert.deepEqual([outcome.state, outcome.why, onDevice()], ['kept', code, { drafts: [CARD], photos: ['photo-1', 'photo-2', 'photo-3'] }], code)
    await drafts.dropDraft(CARD)
  }
})

test('the answer got lost: the save number tells that the card was saved, and it is not saved twice', async () => {
  const held = photos(2), { state, api } = server()
  state.fail = (what) => (what === 'saved' || what === 'asked' ? offline() : null)
  const first = await saveDraft(draftWith(held, ['photo-1']), toolsFor(api, held))
  assert.deepEqual([first.state, onDevice().photos.length, state.cards.get(CARD).revision], ['kept', 2, 1])
  // The app was closed. The next opening reads the draft and asks.
  state.fail = () => null
  const [draft] = await drafts.readDrafts(ME), { saved } = await settleSaving(draft, api)
  assert.equal(saved.revision, 1)
  const again = await saveDraft(draft, toolsFor(api, held))
  assert.deepEqual([again.state, state.cards.get(CARD).revision, onDevice().photos], ['saved', 1, []])
})

test('the answer got lost and the card was changed since: the newer version is saved on top, never thrown away', async () => {
  const held = photos(2), { state, api } = server()
  state.fail = (what) => (what === 'saved' || what === 'asked' ? offline() : null)
  const first = await saveDraft(draftWith(held, ['photo-1']), toolsFor(api, held))
  state.fail = () => null
  const newer = { ...first.draft, notes: 'later words', change: 2 }
  const outcome = await saveDraft(newer, toolsFor(api, held))
  assert.deepEqual([outcome.state, state.cards.get(CARD)], ['saved', { revision: 2, layout: layout('photo-1'), notes: 'later words' }])
})

test('an abandoned attempt that arrives late is known as our own and not taken for another window', async () => {
  const held = photos(1), { state, api } = server()
  state.fail = (what) => (what === 'save' ? offline() : null)
  const first = await saveDraft(draftWith(held, ['photo-1']), toolsFor(api, held)), { saveId, previewId } = first.draft.saving
  let late = true
  state.fail = (what) => { // the first request reaches the server just before the second
    if (what === 'save' && late) { late = false; state.cards.set(CARD, { revision: 1 }); state.saves.set(saveId, { saveId, cardId: CARD, revision: 1, photoIds: ['photo-1'] }); state.arrived.set(previewId, 1) }
    return null
  }
  const outcome = await saveDraft({ ...first.draft, notes: 'more', change: 2 }, toolsFor(api, held))
  assert.deepEqual([outcome.state, state.cards.get(CARD).notes, state.cards.get(CARD).revision], ['saved', 'more', 2])
})

test('changed in another window: nothing is discarded, and keeping this version saves it on top', async () => {
  const held = photos(3), { state, api } = server()
  state.cards.set(CARD, { revision: 5 })
  const outcome = await saveDraft(draftWith(held, ['photo-1'], { baseRevision: 4 }), toolsFor(api, held))
  assert.deepEqual([outcome.state, outcome.revision, onDevice().photos.length], ['changed', 5, 3])
  const mine = await saveDraft({ ...outcome.draft, baseRevision: outcome.revision }, toolsFor(api, held))
  assert.deepEqual([mine.state, state.cards.get(CARD).revision], ['saved', 6])
})

test('a photo the server is deleting, or no longer has, is sent again under a new number', async () => {
  const held = photos(3), { state, api } = server()
  state.fail = (what, id) => (id === 'photo-1' ? new JournalError('conflict') : null)
  const outcome = await saveDraft(draftWith(held, ['photo-1', 'photo-2'], { sent: ['photo-2'] }), toolsFor(api, held)) // photo-2 was sent yesterday and is gone
  assert.equal(outcome.state, 'saved')
  const kept = photoIdsOf(state.cards.get(CARD).layout)
  assert.equal(kept.length, 2)
  assert.ok(kept.every((id) => id.startsWith('new-') && state.arrived.has(id)))
  assert.deepEqual(onDevice(), { drafts: [], photos: [] })
})

test('an answer that names another save, card or other photos lets nothing go', async () => {
  for (const wrong of [{ saveId: 'x' }, { cardId: 'x' }, { photoIds: [] }, { photoIds: ['photo-1', 'photo-1'] }, { photoIds: ['photo-2'] }]) {
    const held = photos(2), { api } = server(), save = api.save
    const outcome = await saveDraft(draftWith(held, ['photo-1']), toolsFor({ ...api, save: async (request) => ({ ...await save(request), ...wrong }) }, held))
    assert.deepEqual([outcome.state, onDevice().photos.length], ['kept', 2], JSON.stringify(wrong))
    await drafts.dropDraft(CARD)
  }
})

test('the device refuses the last step: too much is left, never too little, and the next opening tidies it', async () => {
  const held = photos(2), { api } = server(), tools = toolsFor(api, held)
  const outcome = await saveDraft(draftWith(held, ['photo-1']), { ...tools, drop: async () => { throw new Error('refused') } })
  assert.deepEqual([outcome.state, onDevice().photos.length], ['saved', 2])
  const [draft] = await drafts.readDrafts(ME)
  assert.ok((await settleSaving(draft, api)).saved)
})

test('no room on the device: the draft that was there stays whole', async () => {
  const held = photos(1)
  await drafts.keepDraft(ME, draftWith(held, []), held)
  control.limit = -1
  await assert.rejects(drafts.keepDraft(ME, { ...draftWith(photos(2), []), notes: 'x' }, photos(2)), { name: 'QuotaExceededError' })
  control.limit = Infinity
  assert.deepEqual([onDevice().photos, (await drafts.readDrafts(ME))[0].notes], [['photo-1'], ''])
})

test('a photo another window added to the same draft is not lost when this one writes', async () => {
  const mine = photos(1), theirs = new Map([['photo-9', { bytes: new ArrayBuffer(1), w: 1, h: 1 }], ...mine])
  await drafts.keepDraft(ME, draftWith(theirs, []), theirs)
  await drafts.keepDraft(ME, draftWith(mine, []), mine)
  assert.deepEqual([...(await drafts.openDraft(ME, CARD)).photos.keys()].sort(), ['photo-1', 'photo-9'])
})

test('another member on this device finds nothing, and what was there is deleted before they see anything', async () => {
  const held = photos(2)
  await drafts.keepDraft(ME, draftWith(held, []), held)
  assert.deepEqual(await drafts.readDrafts(OTHER), [])
  assert.equal(await drafts.openDraft(OTHER, CARD), null)
  await drafts.guardDrafts(true, async () => OTHER)
  assert.deepEqual(onDevice(), { drafts: [], photos: [] })
  assert.equal(await drafts.keepDraft(ME, draftWith(held, []), held), false, 'an old window of the first member writes nothing')
  assert.deepEqual(onDevice(), { drafts: [], photos: [] })
})

test('a session that ends by itself keeps the drafts for the same member; a sign-out deletes them once it is confirmed', async () => {
  const held = photos(2)
  await drafts.keepDraft(ME, draftWith(held, []), held)
  await drafts.guardDrafts(false, async () => null)
  await drafts.guardDrafts(true, async () => ME)
  assert.deepEqual(await drafts.draftsAtRisk(), { cards: 1, photos: 2 })
  await drafts.beginLeaving(); await drafts.endLeaving(false)
  assert.equal((await drafts.readDrafts(ME)).length, 1, 'the sign-out failed')
  await drafts.beginLeaving() // the page ends here, and the sign-in page finishes it
  await drafts.guardDrafts(false, async () => null)
  assert.deepEqual(onDevice(), { drafts: [], photos: [] })
  assert.equal(drafts.mayHaveDrafts(), false)
})
