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
const { POSTER_COLORS, POSTER_DESIGNS, addAct, joinActs, labelAct, moveAct, newFestival, splitDays } = await import('../../lib/studio/festival.ts')
const { drawPoster } = await import('../../lib/studio/draw/poster.ts')
const { loadStamp } = await import('../../lib/journal/draw/stamp.ts')
const { contrast } = await import('../../lib/journal/draw/color.ts')
const { colorsOf } = await import('../../lib/studio/draw/stub.ts')

const facts = { showName: 'Night Bureau', day: '2026-12-04', venue: 'The Foundry Hall', city: 'Boston', code: 'BOS', artists: ['Night Bureau', 'Paper Comet'], stamp: 81, no: 12, visit: 3, again: { artist: 'Paper Comet', times: 2 } }
const poster = { width: 600, height: 900 }
const stub = (design, more = {}) => ({ document: tornFrom({ document: { format: 1, design, color: 1, note: 'Row C, seat 12' }, facts, poster: null }), facts, poster: design === 'poster' ? poster : null, ...more })
let festival = { ...newFestival(), name: 'Small Hours' }
for (const name of ['Night Bureau', 'Paper Comet', 'Low Tide', 'Fen', 'Umber', 'Ondine', 'Glass Harbor']) festival = addAct(festival, { name }, 0)
festival = splitDays(moveAct(moveAct(festival, 2, 0, null), 3, 1, null), 2)
/** Both headliners back to back, a labeled pair below, and by itself a set with a label. */
const together = labelAct(labelAct(labelAct(joinActs(joinActs(festival, 1, 2), 4, 5), 1, 'Sunrise Set'), 4, 'Vinyl Set'), 6, 'My Very Own Set')

const STUBS = { office: 'a616c42d927d6b18', poster: '9090eff84ebb1f6f', roll: '165fba448815748c', club: 'b24dd35b418c4124', press: 'e5231b2aa2875705' }
const POSTER_MARKS = { dusk: '4d21fd610db83b50', lights: 'a133d04729e52650', meadow: 'fb1b487f5d04d851', tide: '6623bb3fea6654f2', print: '1096c338f570306c', midnight: '0c9bb8d55b3bfb77' }

const TOGETHER = { dusk: 'eeace0f814ee26de', lights: '9cafaf970df77e7c', meadow: 'd40f3d7fad6e8ab8', tide: '1ed84b5f50ece954', print: '51610e949c839d58', midnight: '7745a7d53465bb96' }

/** The Tally marks in a drawing, by their color: five round strokes one after the other, in one color. */
const marksIn = ({ log }) => [...log.join('\n').matchAll(/strokeStyle=(.+)\nlineWidth=.+\nlineCap=round\n(?:beginPath \nmoveTo .+\nlineTo .+\nstroke \n?){5}(?!beginPath \nmoveTo)/g)].map(([, color]) => color)
const same = (kept, now) => assert.deepEqual(now, kept, 'a released drawing has changed: read the note at the top of this file')

test('each stub design is drawn stroke for stroke as it was released', async () => {
  // The venue's Passport stamp, on the letterpress stub.
  await loadStamp(facts)
  same(STUBS, Object.fromEntries(STUB_DESIGNS.map((design) => [design, drawn((x) => { drawTicket(x, stub(design), 'stub') }).mark])))
})
test('each festival poster is drawn, in each of its colors, stroke for stroke as it was released', () => {
  same(POSTER_MARKS, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => { for (let color = 0; color < POSTER_COLORS; color++) drawPoster(x, { ...festival, design, color }, 600) }).mark])))
})
test('sets played back to back and set labels are drawn as they were released, by billing and from A to Z, with every word of them', () => {
  const both = POSTER_DESIGNS.map((design) => [design, drawn((x) => { for (const order of ['billing', 'az']) for (const days of [1, 2]) drawPoster(x, { ...together, design, order, days }, 600) })])
  for (const [design, { log }] of both) {
    const text = log.join('\n')
    for (const words of ['b2b', 'Sunrise Set', 'Vinyl Set', 'My Very Own Set']) assert.ok(text.includes(words), `${design}: ${words}`)
    for (const { name } of together.acts.flatMap(({ artists }) => artists)) assert.ok(text.toLowerCase().includes(name.toLowerCase()), `${design}: ${name}`)
  }
  same(TOGETHER, Object.fromEntries(both.map(([design, { mark }]) => [design, mark])))
})
test('every stub and every poster carries the Tally mark once, in a color that shows; the door part has none, and a poster says only what the member wrote', async () => {
  await loadStamp(facts)
  for (const design of STUB_DESIGNS) for (let color = 0; color < 4; color++) {
    const view = stub(design), one = { ...view, document: tornFrom({ document: { format: 1, design, color, note: '' }, facts, poster: null }) }, marks = marksIn(drawn((x) => { drawTicket(x, one, 'stub') }))
    assert.equal(marks.length, 1, `${design} ${color}`)
    assert.ok(contrast(marks[0], colorsOf(one).paper) >= 3, `${design} ${color}: ${contrast(marks[0], colorsOf(one).paper)}`)
    assert.equal(marksIn(drawn((x) => { drawTicket(x, one, 'door') })).length, 0)
  }
  for (const design of POSTER_DESIGNS) for (let color = 0; color < POSTER_COLORS; color++) {
    const one = drawn((x) => { drawPoster(x, { ...festival, design, color }, 600) })
    assert.equal(marksIn(one).length, 1, `${design} ${color}`)
    assert.doesNotMatch(one.log.join('\n'), /dream festival|show tracker/i)
  }
})
