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
const { drawPoster, facesOf, loadPoster, lookOf, planBill, posterLoaded } = await import('../../lib/studio/draw/poster.ts')
const { POSTERS } = await import('../../lib/studio/draw/posters/index.ts')
const { H, W } = await import('../../lib/studio/draw/posters/look.ts')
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
const POSTER_MARKS = { dusk: '4d21fd610db83b50', lights: 'bee2acf919ca7927', meadow: 'fb1b487f5d04d851', tide: '6623bb3fea6654f2', print: '1096c338f570306c', midnight: '0c9bb8d55b3bfb77',
  warehouse: '9e8d37385807878b', acid: 'd1335fa608f39dd5', desert: 'eed94a950cf85efd', gloss: '5ac2f2c5da982e4b', psychedelic: '4c92d07065748594', blueprint: '529b6c87c20e5299', underground: '747de910bb21e327',
  swiss: '9d5cafaf882a8ce2', retrofuture: '9db4c92ff08f0059', botanical: '45fe24ae228d06e4', brutalist: '10717f8baa5fae19', chrome: 'd264534264ca00e3', celestial: 'c01bfcdeadf726a4', riso: '1228f0dfc2a08282' }

const TOGETHER = { dusk: 'eeace0f814ee26de', lights: '9cafaf970df77e7c', meadow: 'd40f3d7fad6e8ab8', tide: '1ed84b5f50ece954', print: '51610e949c839d58', midnight: '7745a7d53465bb96',
  warehouse: '8d24a016507b6938', acid: '1cf905ab65dc3e8c', desert: '58745f42995c7b2e', gloss: 'ec4018b9f7523f96', psychedelic: '149ff6e158743af7', blueprint: '00dec4789921b7f3', underground: '1345ef90d417f55b',
  swiss: 'c6d71ea744c2e41a', retrofuture: '68b859ba69d8f625', botanical: '7d499b5f56614735', brutalist: '483c52fa0cd18ccb', chrome: '35069bb874f7cc28', celestial: 'e4bff2da88000592', riso: '82b696347dd2b744' }

/** The Tally marks in a drawing, by their color: five round strokes one after the other, in one color. */
const marksIn = ({ log }) => [...log.join('\n').matchAll(/strokeStyle=(.+)\nlineWidth=.+\nlineCap=round\n(?:beginPath \nmoveTo .+\nlineTo .+\nstroke \n?){5}(?!beginPath \nmoveTo)/g)].map(([, color]) => color)
const same = (kept, now) => assert.deepEqual(now, kept, 'a released drawing has changed: read the note at the top of this file')

/** Measuring needs a browser's canvas, as drawing does. */
const planOf = (bill) => { let plan; drawn(() => { plan = planBill(bill) }); return plan }

test('a poster design is loaded when it is needed, and says so when it is not there', async () => {
  assert.deepEqual(Object.keys(POSTERS), [...POSTER_DESIGNS])
  // Studio begins with none of them, and a page asks for those it shows.
  assert.ok(POSTER_DESIGNS.every((design) => !posterLoaded(design)))
  assert.throws(() => drawn((x) => drawPoster(x, festival, 600)), /not loaded/)
  await loadPoster('swiss')
  assert.deepEqual(POSTER_DESIGNS.filter(posterLoaded), ['swiss'])
  await Promise.all(POSTER_DESIGNS.map(loadPoster))
  assert.ok(POSTER_DESIGNS.every(posterLoaded))
  // The first six are set in the faces of the cards; nobody fetches another font for them.
  assert.ok(POSTER_DESIGNS.slice(0, 6).every((design) => facesOf(design).length === 0))
})
test('every design has its colors and its places on the page, and a name the database takes', () => {
  assert.equal(new Set(Object.values(POSTERS).map(({ name }) => name)).size, POSTER_DESIGNS.length)
  for (const design of POSTER_DESIGNS) {
    const { letters, title, bill, mark, markInk = letters } = lookOf(design)
    assert.match(design, /^[a-z]{1,20}$/)
    assert.deepEqual([letters.length, markInk.length], [POSTER_COLORS, POSTER_COLORS], design)
    for (const [left, top, w, h] of [title, bill, [mark[0] - mark[2] / 2, mark[1] - mark[2] / 2, mark[2], mark[2]]]) assert.ok(left >= 0 && top >= 0 && left + w <= W && top + h <= H, `${design} ${[left, top, w, h]}`)
    assert.ok(mark[1] > H * 0.75 && mark[1] - mark[2] / 2 >= bill[1] + bill[3], `${design}: the mark stands below the bill`)
  }
})
test('each stub design is drawn stroke for stroke as it was released', async () => {
  // The venue's Passport stamp, on the letterpress stub.
  await loadStamp(facts)
  same(STUBS, Object.fromEntries(STUB_DESIGNS.map((design) => [design, drawn((x) => { drawTicket(x, stub(design), 'stub') }).mark])))
})
test('each festival poster is drawn, in each of its colors, stroke for stroke as it was released', () => {
  same(POSTER_MARKS, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => { for (let color = 0; color < POSTER_COLORS; color++) drawPoster(x, { ...festival, design, color }, 600) }).mark])))
})
test('sets played back to back and set labels are drawn as they were released, by billing and from A to Z, with every word of them', () => {
  // The ground is painted once and kept, and has its own test: only the words are written down here.
  const both = POSTER_DESIGNS.map((design) => [design, (drawn((x) => drawPoster(x, { ...together, design }, 600)), drawn((x) => { for (const order of ['billing', 'az']) for (const days of [1, 2]) drawPoster(x, { ...together, design, order, days }, 600) }))])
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
// Stands last: what is measured here would be missing in the logs above.
test('a full bill of 120 on four days fits every design, and headliners stay above the middle and the middle above the undercard', () => {
  let full = { ...newFestival(), name: 'Everything' }
  for (let i = 0; i < 120; i++) full = addAct(full, { name: ['Night Bureau', 'Paper Comet and Friends', 'Low Tide', 'Fen', 'The Sample Orchestra'][i % 5] }, 0)
  for (const { id } of full.acts) full = moveAct(full, id, id <= 4 ? 0 : id <= 40 ? 1 : 2, null)
  for (const days of [1, 2, 3, 4]) for (const design of POSTER_DESIGNS) {
    const { rows, h } = planOf(splitDays({ ...full, design }, days)), sizes = (font, tone) => rows.filter((row) => row.tone === tone && !row.day && row.font === font).map(({ size }) => size), { body, head, bill: [, , , room] } = lookOf(design)
    assert.ok(h <= room + 1, `${design}, ${days}: ${h} of ${room}`)
    assert.equal(rows.filter(({ day }) => !day).flatMap(({ line }) => line).length, 120, `${design}, ${days}: every entry`)
    const low = sizes(body, 2), least = Math.min(...low)
    assert.ok(least >= 9, `${design}, ${days}: ${least}`)
    if (lookOf(design).sizes) assert.ok(new Set(low).size >= 2, `${design}, ${days}: middle and undercard`)
    assert.ok(Math.max(...sizes(head, 1)) > least, `${design}, ${days}`)
  }
})
