// Journal: what this tab keeps in memory of it and when that goes, opening a card for a change, and deleting one with Undo. Synthetic data only.
import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { installIndexedDb } from '../helpers/app/indexed-db.mjs'

installIndexedDb()
const stored = new Map()
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) }
globalThis.window ??= new EventTarget()

const shelf = await import('../../lib/journal/shelf.ts')
const drafts = await import('../../lib/journal/drafts.ts')
const { forgetCard, handOver, openCard, readCard, readUnfinished } = await import('../../lib/journal/open.ts')
const { readRemoving, removeLater, UNDO_MS } = await import('../../lib/journal/removing.ts')
const { JournalError } = await import('../../lib/journal/client.ts')

const ME = 'member-a', OTHER = 'member-b'
const facts = (day, showName = 'Night Bureau') => ({ showName, day, venue: 'Paper Hall', city: '', code: '', artists: [], stamp: null })
const answer = () => ({ view: null, storage: { usedBytes: 0, limitBytes: 1, photosAllowed: true, reason: null }, shows: [{ showId: 'show-2', facts: facts('2026-12-05'), posterUrl: null }], cards: [{ id: 'card-1', showId: 'show-1', revision: 1, facts: facts('2026-12-04'), previewUrl: 'one', updatedAt: '' }] })
const piece = (photo) => ({ id: `on-${photo}`, kind: 'photo', x: 1, y: 1, w: 1, h: 1, rot: 0, photo, zoom: 1, px: 0.5, py: 0.5 })
const layout = (...on) => ({ format: 1, design: null, colors: ['#ffffff', '#000000', '#ff0000', '#dddddd'], pieces: on.map(piece) })
const saved = (more = {}) => ({ id: 'card-1', showId: 'show-1', revision: 3, facts: facts('2026-12-04'), showFacts: facts('2026-12-04'), layout: layout(), notes: 'Rain', photos: [], previewUrl: null, ...more })
const draftOf = (cardId, more = {}) => ({ cardId, showId: 'show-1', baseRevision: 0, facts: facts('2026-12-04'), layout: layout(), notes: '', photos: [], sent: [], change: 1, updatedAt: '2026-12-05T10:00:00Z', ...more })
const counted = (more = {}) => { const log = []; return { log, api: { journal: async () => { log.push('journal'); return answer() }, card: async () => { log.push('card'); return saved() }, ...more } } }

beforeEach(async () => { shelf.forgetShelf(); forgetCard(); await drafts.claimDrafts('nobody'); await drafts.claimDrafts(ME) })

test('the Journal is asked for once and keeps its picture addresses; another member never gets it', async () => {
  const { log, api } = counted()
  await Promise.all([shelf.readShelf(ME, api), shelf.readShelf(ME, api)])
  await shelf.readShelf(ME, api)
  assert.deepEqual(log, ['journal'])
  assert.equal(shelf.shelved(OTHER), null)
  await shelf.readShelf(OTHER, api)
  assert.equal(log.length, 2)
})

test('the answer that came with the page is used once: after a change the server is asked', async () => {
  const { log, api } = counted(), given = answer()
  shelf.stockShelf(ME, given)
  assert.equal(await shelf.readShelf(ME, api), given)
  shelf.forgetShelf()
  shelf.stockShelf(ME, given)
  await shelf.readShelf(ME, api)
  assert.deepEqual(log, ['journal'])
})

test('an answer that was on its way when the shelf was emptied is not kept', async () => {
  let arrive
  const reading = shelf.readShelf(ME, { journal: () => new Promise((resolve) => { arrive = resolve }) })
  shelf.forgetShelf()
  arrive(answer())
  await reading
  assert.equal(shelf.shelved(ME), null)
})

test('a saved card takes its place among the nights, and its show waits for none any more', async () => {
  await shelf.readShelf(ME, counted().api)
  shelf.shelveCard(ME, { id: 'card-2', showId: 'show-2', revision: 1, facts: facts('2026-12-05'), previewUrl: 'two', updatedAt: '' })
  assert.deepEqual(shelf.shelved(ME).cards.map(({ id }) => id), ['card-2', 'card-1'])
  assert.deepEqual(shelf.shelved(ME).shows, [])
})

test('an answer to a show or a change of one empties the shelf; the Journal’s own requests do not', () => {
  for (const path of ['/api/rsvp', '/api/rsvp/remove', '/api/shows/x', '/api/venues/x']) assert.ok(shelf.touchesJournal(path), path)
  for (const path of ['/api/journal/save', '/api/journal/view', '/api/profile/features', '/api/notifications', '/api/showsomething']) assert.ok(!shelf.touchesJournal(path), path)
})

test('a card is read once and shown again from memory, until a show was changed', async () => {
  const { log, api } = counted()
  await readCard(ME, 'card-1', api)
  await readCard(ME, 'card-1', api)
  assert.deepEqual(log, ['card'])
  shelf.forgetShelf()
  await readCard(ME, 'card-1', api)
  assert.deepEqual(log, ['card', 'card'])
})

test('opening a saved card makes no draft; a lost photo leaves an empty place and a corrected show changes the card', async () => {
  const opened = await openCard(ME, 'card-1', counted().api)
  assert.equal(opened.changed, false)
  assert.equal(opened.draft.baseRevision, 3)
  forgetCard()
  const lost = await openCard(ME, 'card-1', { card: async () => saved({ layout: layout('photo-1'), photos: [{ id: 'photo-1', url: null, bytes: 9 }], showFacts: facts('2026-12-04', 'Night Bureau Live') }) })
  assert.equal(lost.draft.layout.pieces[0].photo, null)
  assert.deepEqual(lost.draft.photos, [])
  assert.equal(lost.draft.facts.showName, 'Night Bureau Live')
  assert.equal(lost.changed, true)
})

test('the unfinished card on this device opens before the saved one, and a card just begun before both', async () => {
  const { log, api } = counted()
  await drafts.keepDraft(ME, draftOf('card-1', { baseRevision: 3, notes: 'Mine' }), new Map())
  assert.equal((await openCard(ME, 'card-1', api)).draft.notes, 'Mine')
  handOver(ME, { draft: draftOf('card-9', { notes: 'New' }), photos: new Map(), changed: false })
  assert.equal((await openCard(ME, 'card-9', api)).draft.notes, 'New')
  assert.deepEqual(log, [])
})

test('a draft whose save had arrived after all is no longer unfinished; without a connection it stays', async () => {
  const saving = { saveId: 'save-1', previewId: 'preview-1', photoIds: [], change: 1 }
  await drafts.keepDraft(ME, draftOf('card-1', { saving }), new Map())
  assert.equal((await readUnfinished(ME, { saved: async () => { throw new JournalError('offline') } })).length, 1)
  assert.equal((await readUnfinished(ME, { saved: async () => ({ saveId: 'save-1', cardId: 'card-1', revision: 1, photoIds: [] }) })).length, 0)
  assert.equal((await drafts.readDrafts(ME)).length, 0)
})

test('a deleted card is hidden at once and deleted later; Undo keeps it, and a refusal brings it back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = () => new Promise((resolve) => setImmediate(() => setImmediate(() => setImmediate(resolve))))
  const log = [], api = { remove: async (id, revision) => { log.push([id, revision]) } }, failed = []
  const undo = removeLater({ id: 'card-1', revision: 3 }, api, (why) => failed.push(why))
  assert.ok(readRemoving().hidden.has('card-1'))
  undo()
  t.mock.timers.tick(UNDO_MS)
  await settle()
  assert.ok(!readRemoving().hidden.has('card-1'))
  assert.deepEqual(log, [])
  removeLater({ id: 'card-1', revision: 3 }, api, (why) => failed.push(why))
  window.dispatchEvent(new Event('pagehide')) // the page is closed before the time is up
  for (let i = 0; i < 20; i++) await settle()
  assert.deepEqual(log, [['card-1', 3]])
  removeLater({ id: 'card-2', revision: 1 }, { remove: async () => { throw new JournalError('revision') } }, (why) => failed.push(why))
  t.mock.timers.tick(UNDO_MS)
  await settle()
  assert.deepEqual(failed, ['revision'])
  assert.ok(!readRemoving().hidden.has('card-2'))
})
