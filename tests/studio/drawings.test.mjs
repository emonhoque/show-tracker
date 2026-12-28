// Studio: a stub that was torn, and a festival that was saved, look the same for good. Only choices are stored, so the drawing code itself is what keeps
// them. Each number below stands for every stroke of one released design. If one changes, saved keepsakes would change their looks: give the new look a
// new design, or a new edition beside the old one (STUB_FORMAT, FESTIVAL_FORMAT), and leave this list as it is. Before the first release it may be
// written anew: when it fails, the test says what it should be.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { drawn } from '../helpers/ui/drawing-log.mjs'

const { STUB_DESIGNS } = await import('../../lib/studio/stub.ts')
const { drawTicket, tornFrom } = await import('../../lib/studio/draw/stub.ts')
const { POSTER_COLORS, POSTER_DESIGNS, addAct, moveAct, newFestival, splitDays } = await import('../../lib/studio/festival.ts')
const { drawPoster } = await import('../../lib/studio/draw/poster.ts')
const { loadStamp } = await import('../../lib/journal/draw/stamp.ts')

const facts = { showName: 'Night Bureau', day: '2026-12-04', venue: 'The Foundry Hall', city: 'Boston', code: 'BOS', artists: ['Night Bureau', 'Paper Comet'], stamp: 81, no: 12, visit: 3, again: { artist: 'Paper Comet', times: 2 } }
const poster = { width: 600, height: 900 }
const stub = (design, more = {}) => ({ document: tornFrom({ document: { format: 1, design, color: 1, note: 'Row C, seat 12' }, facts, poster: null }), facts, poster: design === 'poster' ? poster : null, ...more })
let festival = { ...newFestival(), name: 'Small Hours' }
for (const name of ['Night Bureau', 'Paper Comet', 'Low Tide', 'Fen', 'Umber', 'Ondine', 'Glass Harbor']) festival = addAct(festival, { name }, 0)
festival = splitDays(moveAct(moveAct(festival, 'Paper Comet', 0, null), 'Low Tide', 1, null), 2)

const STUBS = { office: '331f8a829824c7a0', poster: 'ea7b6cfd9494e4bc', roll: 'cc5916c80db7dd73', club: '8f9ad2d81fb15777', press: '9e902dc8ed0d349b' }
const POSTER_MARKS = { dusk: '15f4b82e88a610d9', lights: '8c3ebf9d5f6e347e', meadow: 'fe8776874f671c36', tide: 'a727c58d2ce35799', print: '5086e5a6f8c3f925', midnight: '14cb4e8f0d233786' }

const same = (kept, now) => assert.deepEqual(now, kept, 'a released drawing has changed: read the note at the top of this file')

test('each stub design is drawn stroke for stroke as it was released', async () => {
  // The venue's Passport stamp, on the letterpress stub.
  await loadStamp(facts)
  same(STUBS, Object.fromEntries(STUB_DESIGNS.map((design) => [design, drawn((x) => { drawTicket(x, stub(design), 'stub') }).mark])))
})
test('each festival poster is drawn, in each of its colors, stroke for stroke as it was released', () => {
  same(POSTER_MARKS, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => { for (let color = 0; color < POSTER_COLORS; color++) drawPoster(x, { ...festival, design, color }, 600) }).mark])))
})
