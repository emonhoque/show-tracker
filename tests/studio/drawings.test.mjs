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
const { drawPoster, facesOf, loadPoster, lookOf, placesOf, planBill, posterLoaded } = await import('../../lib/studio/draw/poster.ts')
const { POSTERS } = await import('../../lib/studio/draw/posters/index.ts')
const { H, W } = await import('../../lib/studio/draw/posters/look.ts')
const { loadStamp } = await import('../../lib/journal/draw/stamp.ts')
const { lateLettering, letteringCame, onLateLettering, widthOf } = await import('../../lib/journal/draw/type.ts')
const { contrast } = await import('../../lib/journal/draw/color.ts')
const { colorsOf } = await import('../../lib/studio/draw/stub.ts')
const { lay } = await import('../../lib/journal/draw/paper.ts')
// The structure of a paper is made once and kept. Made here, it is in nobody's log, whichever drawing comes first.
drawn((x) => { for (const grain of ['smooth', 'cotton', 'card', 'news', 'linen', 'kraft']) lay(x, grain, 1) })

const facts = { showName: 'Night Bureau', day: '2026-12-04', venue: 'The Foundry Hall', city: 'Boston', code: 'BOS', artists: ['Night Bureau', 'Paper Comet'], stamp: 81, no: 12, visit: 3, again: { artist: 'Paper Comet', times: 2 } }
const poster = { width: 600, height: 900 }
const stub = (design, more = {}) => ({ document: tornFrom({ document: { format: 1, design, color: 1, note: 'Row C, seat 12' }, facts, poster: null }), facts, poster: design === 'poster' ? poster : null, ...more })
let festival = { ...newFestival(), name: 'Small Hours' }
for (const name of ['Night Bureau', 'Paper Comet', 'Low Tide', 'Fen', 'Umber', 'Ondine', 'Glass Harbor']) festival = addAct(festival, { name }, 0)
festival = splitDays(moveAct(moveAct(festival, 2, 0, null), 3, 1, null), 2)
/** Both headliners back to back, a labeled pair below, and by itself a set with a label. */
const together = labelAct(labelAct(labelAct(joinActs(joinActs(festival, 1, 2), 4, 5), 1, 'Sunrise Set'), 4, 'Vinyl Set'), 6, 'My Very Own Set')

const STUBS = { office: 'b17d41550443a733', poster: '5b3c2ba2d27ddfea', roll: 'c8416ef5a5d14f31', club: 'b24dd35b418c4124', press: '4f44f16922932a69', thermal: 'b658391f64198556', vintage: 'ff8673ed479f8b1f',
  rave: '0be995afc60c5c6d', access: '640bc51af70e2f6b', holo: 'a8a7069b8336e63f', transit: '9aac9455f0450b86', minimal: '98adc708c0bdc970' }
const POSTER_MARKS = { dusk: '4d21fd610db83b50', lights: 'bee2acf919ca7927', meadow: '9f865aa625aab762', tide: '6623bb3fea6654f2', print: '1aa217c05bcb31fc', midnight: '0c9bb8d55b3bfb77', warehouse: '9e8d37385807878b',
  acid: 'd1335fa608f39dd5', desert: '9aa23f674ceb9b1c', gloss: '5ac2f2c5da982e4b', psychedelic: '4c92d07065748594', blueprint: 'e531b7d7dfa3ab28', underground: 'b29d998d6451f0f7', swiss: '2cffde6826885662',
  retrofuture: '078d7484e5449169', botanical: '15acdc40e44f123a', brutalist: '10717f8baa5fae19', chrome: '178b100f18cdac4c', celestial: '2a5be82cbfd792c7', riso: '8e64530eb1192d84' }

const TOGETHER = { dusk: 'eeace0f814ee26de', lights: '9cafaf970df77e7c', meadow: '1561ae6058661249', tide: '8ca28c63eeae3fdd', print: '51610e949c839d58', midnight: '93fce8545358023d', warehouse: '01d0823b3c8285cd',
  acid: '1cf905ab65dc3e8c', desert: '75558ae8926d07a6', gloss: '00bee69d295d242a', psychedelic: '71c92cadd578ae31', blueprint: 'e260e8f68d2d0f9b', underground: '6c8fb0ddd8a27637', swiss: '240f83d42a4d4eee',
  retrofuture: '68b859ba69d8f625', botanical: '6f44dc2a86ae527d', brutalist: '483c52fa0cd18ccb', chrome: '9393fdf60c138bca', celestial: '36d3aee0677f415f', riso: '6b263fa727180260' }
/** One artist alone, and 36 entries on three days. */
const ALONE = { dusk: '7ba9b915a4e4fc4d', lights: 'e4edd3d0bb1b376e', meadow: '6f31c530351c37b1', tide: '53200f274cf59fc9', print: '0df0a8fdabd8ccb9', midnight: 'cc012fa490cb70a8', warehouse: '46120c5d983a917b',
  acid: '23b8cb08343878e7', desert: '2db4512d3ea302a4', gloss: 'b713f11fc41bb465', psychedelic: 'b6f6ddab0fccf038', blueprint: '57d232c3d9548521', underground: '54e2a709d05f93dc', swiss: 'b987efcdf2467e3a',
  retrofuture: '924f7a1cd065d378', botanical: '6c96068a7c83dd49', brutalist: '8bebcf17fa25a0ff', chrome: '8039519204c6d0f0', celestial: '5a2d12be2dd63e67', riso: '819ca57f2c37537a' }
const THREE = { dusk: '9f3e7578c964822c', lights: '3723d322da3d694e', meadow: '0e59aeb41ebd34d1', tide: '1538e694d57b91ce', print: '24c9d6e5bf496390', midnight: 'c09586129065bcaf', warehouse: '854df7db993a539d',
  acid: '674674044de3c198', desert: '50f1548785d71aa6', gloss: '169904038bc614ce', psychedelic: 'b564b735107f4f30', blueprint: '96f2fcb3f7190ed9', underground: '425f2a023d350832', swiss: '24e11377edb1ed6a',
  retrofuture: 'dc9a36a58288cc31', botanical: '2b4860cb3c92b248', brutalist: '97bf8a1fce1e8e34', chrome: '488aad2438357efa', celestial: 'ce5ad764e074b623', riso: 'f408ba1e43685c13' }
/** A crowded bill: 120 entries on four days. */
const FULL = { dusk: '85e06213f34a9c6f', lights: '130f253d6107235a', meadow: '4e01f3862204165b', tide: '3e39841a32600626', print: '04b6f778f88e424b', midnight: '279947da86bb5563', warehouse: 'f8f34e6d96cdb1f5',
  acid: '96cab067ff49e4d0', desert: '345c7cfe159dea73', gloss: '6ab47417ec980a21', psychedelic: 'ca07122b84fea00e', blueprint: '18b0380de0f3681a', underground: '709932bccabe8be1', swiss: '577c28babcb3314d',
  retrofuture: 'eda497a5f6bfa7ea', botanical: 'a0bca91c8f8314bf', brutalist: 'c3293482d0fb63f8', chrome: 'ac6e29927b7a33a6', celestial: 'e470455141d4ac53', riso: '25d243724875f247' }

/** With a location, above the names and below them. */
const LOCATED = { dusk: 'e1a825c06d7f45bd', lights: '92f0d0802c4cb9cc', meadow: 'd2e2bac0c1188e61', tide: 'bc5c2cb470a20d23', print: '019c7b6b7e39d159', midnight: '91dfe5422091cd97', warehouse: '8218d931e4d48213',
  acid: '4cfd899c2a2867b4', desert: 'fdffe758ba21636a', gloss: 'ee40673b0e345dc2', psychedelic: '1e1cd46c3722c75e', blueprint: '7bd733af633de06b', underground: 'd4951a6cb692a4a9', swiss: 'f06e703c0867169f',
  retrofuture: '6b78420b983c3725', botanical: '62deb6bd12d7ce6a', brutalist: '14c54681b4dc8a31', chrome: '1619422dc02852c4', celestial: '75d69ec0d16e728f', riso: '789b66351caf9027' }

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
    const { letters, markInk = letters } = lookOf(design)
    assert.match(design, /^[a-z]{1,20}$/)
    assert.deepEqual([letters.length, markInk.length], [POSTER_COLORS, POSTER_COLORS], design)
    for (const tight of [false, true]) {
      const { title, bill, mark } = placesOf(lookOf(design), { tight })
      for (const [left, top, w, h] of [title, bill, [mark[0] - mark[2] / 2, mark[1] - mark[2] / 2, mark[2], mark[2]]]) assert.ok(left >= 0 && top >= 0 && left + w <= W && top + h <= H, `${design} ${[left, top, w, h]}`)
      assert.ok(mark[1] > H * 0.75 && mark[1] - mark[2] / 2 >= bill[1] + bill[3], `${design}: the mark stands below the bill`)
    }
    assert.ok(lookOf(design).tight.bill[3] > lookOf(design).bill[3] * 1.1, `${design}: more room for the names`)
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
test('a location stands at the top or the bottom of every poster, inside its place and clear of the names; without one, or without words in it, nothing changes', () => {
  const both = POSTER_DESIGNS.map((design) => {
    for (const none of [{ locationAt: 'bottom' }, { location: ' ', locationAt: 'bottom' }]) assert.equal(drawn((x) => drawPoster(x, { ...festival, design, ...none }, 600)).mark, drawn((x) => drawPoster(x, { ...festival, design }, 600)).mark, design)
    for (const locationAt of ['top', 'bottom']) for (const n of [1, 30, 120]) {
      const plan = planOf({ ...billOf(n, n === 120 ? 4 : 1), design, location: 'Testville', locationAt }), { place, bill, mark, title } = placesOf(lookOf(design), plan), [, top, , h] = place
      assert.ok(locationAt === 'top' ? top + h <= bill[1] : bill[1] + bill[3] <= top, `${design} ${locationAt} ${n}: clear of the names`)
      assert.ok(plan.h <= bill[3] + 1 && top + h <= mark[1] - mark[2] / 2 && (design === 'warehouse' || top >= title[1] + title[3] - 1), `${design} ${locationAt} ${n}`)
    }
    const { mark, log } = drawn((x) => { for (const more of [{}, { locationAt: 'bottom' }]) drawPoster(x, { ...festival, design, location: 'Old Quarry', ...more }, 600) })
    assert.equal(log.join('\n').match(/Old Quarry/gi)?.length, 2, design)
    assert.equal(drawn((x) => drawPoster(x, { ...festival, design, location: 'Old Quarry' }, 600, false)).log.join('\n').match(/Old Quarry/gi), null, design)
    return [design, mark]
  })
  same(LOCATED, Object.fromEntries(both))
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
/** An invented bill: `n` entries over `days`, a headliner for every day, and a good quarter of the rest in the middle. */
const billOf = (n, days, names = ['Night Bureau', 'Paper Comet and Friends', 'Low Tide', 'Fen', 'The Sample Orchestra']) => {
  let bill = { ...newFestival(), name: 'Everything' }
  for (let i = 0; i < n; i++) bill = addAct(bill, { name: names[i % names.length] }, 0)
  for (const { id } of bill.acts) bill = moveAct(bill, id, id <= days ? 0 : id <= days + n * 0.3 ? 1 : 2, null)
  return splitDays(bill, days)
}
const LONG = ['The Extraordinarily Long Orchestra of Northern Testville Band', 'Donaudampfschifffahrtsgesellschaftskapitaenspatent', 'Fen', 'Low Tide', 'Glass Harbor']
const undercard = (rows) => rows.filter(({ tone, day }) => tone === 2 && !day).map(({ size }) => size)
test('one artist alone is drawn as it was released', () => {
  same(ALONE, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => { drawPoster(x, { ...billOf(1, 1), design, color: 1 }, 600) }).mark])))
})
test('three days are drawn as they were released', () => {
  same(THREE, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => { drawPoster(x, { ...billOf(36, 3), design, color: 2 }, 600) }).mark])))
})
test('a crowded poster is drawn as it was released, with the painting out of the way', () => {
  same(FULL, Object.fromEntries(POSTER_DESIGNS.map((design) => [design, drawn((x) => drawPoster(x, { ...billOf(120, 4), design }, 600)).mark])))
})
// These stand last: what is measured here would be missing in the logs above.
test('a full bill of 120 on four days fits every design, and nobody is left out', () => {
  for (const days of [1, 2, 3, 4]) for (const design of POSTER_DESIGNS) {
    const plan = planOf({ ...billOf(120, days), design }), { bill } = placesOf(lookOf(design), plan)
    assert.ok(plan.h <= bill[3] + 1, `${design}, ${days}: ${plan.h} of ${bill[3]}`)
    assert.equal(plan.rows.filter(({ day }) => !day).flatMap(({ line }) => line).filter(({ more }) => !more).length, 120, `${design}, ${days}: every entry`)
    assert.ok(Math.min(...undercard(plan.rows)) >= 14, `${design}, ${days}: ${Math.min(...undercard(plan.rows))}`)
  }
})
test('headliners are clearly larger than the middle, and the middle than the undercard, however full the bill is', () => {
  for (const [n, days] of [[10, 1], [30, 1], [30, 3], [60, 2], [120, 1], [120, 4]]) for (const design of POSTER_DESIGNS) {
    const { rows } = planOf({ ...billOf(n, days), design }), top = Math.min(...rows.filter(({ tone, day }) => tone === 1 && !day).map(({ size }) => size)), low = undercard(rows), where = `${design}, ${n} on ${days}`
    assert.ok(top >= Math.max(...low) * 1.3, `${where}: ${top} and ${Math.max(...low)}`)
    assert.ok(Math.max(...low) >= Math.min(...low) * 1.15, `${where}: ${Math.max(...low)} and ${Math.min(...low)}`)
  }
})
test('the longest names stay inside their place, whole and in order, and only words longer than a line are divided', () => {
  for (const [n, days, order] of [[1, 1], [3, 1], [30, 1], [30, 3], [120, 1], [40, 2, 'az']]) for (const design of POSTER_DESIGNS) {
    const bill = { ...billOf(n, days, LONG), design, ...(order && { order }) }, look = lookOf(design), where = `${design}, ${n} on ${days}`
    drawn(() => {
      const plan = planBill(bill), { bill: [, , room, high] } = placesOf(look, plan), all = [...plan.rows.filter(({ day }) => !day).map((row) => ({ ...row, w: row.w ?? room })), ...(plan.columns ?? []).flatMap(({ lines, w }) => lines.map((piece) => ({ line: [piece], size: plan.size, font: look.body, w })))]
      assert.ok(plan.h <= high + 1, `${where}: ${plan.h} of ${high}`)
      for (const { line, size, font, w, italic } of all) for (const { names } of line) assert.ok(names.reduce((sum, name) => sum + widthOf(name, font, true, italic) * size, 0) <= w + 1, `${where}: ${names} in ${w}`)
      const said = all.flatMap(({ line }) => line.flatMap(({ names }) => names)).join('').replace(/[-\s]/g, '').toLowerCase()
      for (const { artists } of bill.acts) assert.ok(said.includes(artists[0].name.replace(/\s/g, '').toLowerCase()), `${where}: ${artists[0].name}`)
      if (n > 3) for (const { line } of all) for (const { names } of line) for (const name of names) if (name.endsWith('-')) assert.match(name.toLowerCase(), /[a-z]{8,}-$/, `${where}: ${name}`)
    })
  }
})
test('one artist alone fills the poster, and is not divided', () => {
  for (const design of POSTER_DESIGNS) {
    const plan = planOf({ ...billOf(1, 1), design }), look = lookOf(design), { bill } = placesOf(look, plan)
    assert.ok(!plan.tight && plan.rows.every(({ line }) => line.every(({ names }) => names.every((name) => !name.endsWith('-')))), design)
    assert.ok(plan.h >= bill[3] * 0.3, `${design}: ${plan.h} of ${bill[3]}`)
  }
})
test('a font that comes late has everything measured and drawn again', () => {
  let told = 0
  const before = lateLettering(), leave = onLateLettering(() => told++)
  letteringCame()
  leave()
  letteringCame()
  assert.deepEqual([told, lateLettering() - before], [1, 2])
})
