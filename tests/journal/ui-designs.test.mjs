// Journal: what a design does with a show, with photos and with the member's own words. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { DESIGNS, emptyCard, followFacts, markAt, redesign, startCard } = await import('../../lib/journal/draw/designs.ts')
const { MARKS } = await import('../../lib/journal/draw/marks.ts')
const { DECOS } = await import('../../lib/journal/draw/decos.ts')
const { cardLayoutSchema, layoutBytes, photoIdsOf, textOf, wordsIn } = await import('../../lib/journal/layout.ts')
const { cutRuns, joinRuns, retext } = await import('../../lib/journal/draw/type.ts')
const { dayWords } = await import('../../lib/journal/facts.ts')

const facts = { showName: 'Night Bureau', day: '2026-12-04', venue: 'The Foundry Hall', city: 'Boston', code: 'BOS', artists: ['Night Bureau', 'Paper Comet'], stamp: 81 }
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const photos = (n) => Array.from({ length: n }, (_, i) => uuid(i + 1))
const slot = (layout, name) => layout.pieces.find((piece) => piece.slot === name)
const write = (layout, name, t) => ({ ...layout, pieces: layout.pieces.map((piece) => (piece.slot === name ? { ...piece, runs: [{ t }], touched: true } : piece)) })

test('each of the 14 designs makes a card the server accepts, small, with known pieces and as many photo places as it says', () => {
  assert.equal(new Set(DESIGNS.map(({ id }) => id)).size, 14)
  for (const design of DESIGNS) {
    const { layout, spare } = startCard(facts, design.id, photos(8))
    assert.equal(cardLayoutSchema.safeParse(layout).success, true, design.id)
    assert.ok(layoutBytes(layout) < 6000, `${design.id} is ${layoutBytes(layout)} bytes`)
    assert.equal(photoIdsOf(layout).length, design.photos, design.id)
    assert.equal(spare.length, 8 - design.photos, design.id)
    for (const piece of layout.pieces) assert.ok(piece.kind !== 'mark' ? piece.kind !== 'deco' || DECOS[piece.name] : MARKS[piece.name], `${design.id} ${piece.name}`)
    assert.equal(design.palettes.length, 4)
  }
})

test('the printed words are the facts of the show, and no design writes any others', () => {
  const allowed = new Set(['Night Bureau', 'NIGHT BUREAU', 'Paper Comet', 'Boston', 'The Foundry Hall', 'December 4, 2026', 'Friday, December 4, 2026', 'Dec', 'Friday'])
  for (const design of DESIGNS) for (const words of startCard(facts, design.id).layout.pieces.filter(({ kind }) => kind === 'text')) {
    let rest = wordsIn(words)
    for (const known of [...allowed].sort((a, b) => b.length - a.length)) rest = rest.replaceAll(known, '')
    assert.match(rest, /^[\s,·/4\d]*$/, `${design.id}: ${rest}`)
  }
})

test('another design keeps photos in their order with their crop, brings spare ones in, and gives back what has no place', () => {
  let { layout, spare } = startCard(facts, 'tiles', photos(4))
  layout.pieces.find(({ photo }) => photo === uuid(2)).zoom = 2
  ;({ layout, spare } = redesign(layout, 'gallery', facts, spare))
  assert.deepEqual([photoIdsOf(layout), spare], [[uuid(1)], [uuid(2), uuid(3), uuid(4)]])
  ;({ layout, spare } = redesign(layout, 'contact', facts, spare))
  assert.deepEqual([photoIdsOf(layout), spare], [photos(4), []])
})

test('the member’s own words wait where a design has no place for them and come back; untouched lines are printed anew', () => {
  let { layout } = startCard(facts, 'story')
  layout = write(layout, 'words', 'We danced until the lights came on.')
  layout = redesign(layout, 'tiles', facts).layout
  assert.equal(textOf(layout).some((words) => words.includes('danced')), false)
  assert.equal(wordsIn({ runs: layout.words.words }), 'We danced until the lights came on.')
  layout = redesign(layout, 'postcard', facts).layout
  assert.equal(wordsIn(slot(layout, 'words')), 'We danced until the lights came on.')
  assert.equal(layout.words, undefined)
  assert.equal(slot(layout, 'name').touched, undefined)
})

test('what the member put on the card stays through every design, chosen colours too', () => {
  const start = startCard(facts, 'gallery', [], ['#101010', '#fafafa', '#ff0055', '#333333']).layout
  const own = markAt('star', 300, 300, 120)
  let layout = { ...start, pieces: [...start.pieces, own] }
  for (const { id } of DESIGNS) layout = redesign(layout, id, facts).layout
  assert.deepEqual(layout.pieces.filter(({ of }) => !of), [own])
  assert.equal(layout.colors[2], '#ff0055')
  assert.deepEqual(redesign(layout, null, facts).layout.pieces, [own])
  assert.equal(cardLayoutSchema.safeParse(emptyCard()).success, true)
})

test('after a show was corrected, only lines the member did not rewrite follow it', () => {
  const layout = write(startCard(facts, 'postcard').layout, 'venue', 'our basement')
  const followed = followFacts(layout, { ...facts, day: '2026-12-05', venue: 'Pier Nine' })
  assert.equal(wordsIn(slot(followed, 'date')), 'December 5, 2026')
  assert.equal(wordsIn(slot(followed, 'venue')), 'our basement')
  assert.deepEqual(followFacts(layout, facts), layout)
})

test('the day on a card is the day at the venue, whatever the time zone of the device', () => {
  assert.equal(dayWords('2026-01-01').full, 'Thursday, January 1, 2026')
  assert.equal(dayWords('2025-03-09').short, '03.09.25')
})

test('editing words in a field keeps the look of what was not touched', () => {
  const runs = [{ t: 'so ' }, { t: 'loud', b: true }, { t: ' tonight' }]
  assert.deepEqual(retext(runs, 'so very loud tonight'), [{ t: 'so very ' }, { t: 'loud', b: true }, { t: ' tonight' }])
  assert.deepEqual(retext(runs, 'so louder tonight'), [{ t: 'so ' }, { t: 'louder', b: true }, { t: ' tonight' }])
  assert.deepEqual(retext(runs, ''), [{ t: '' }])
  assert.deepEqual(joinRuns(cutRuns(runs, 2, 5).flat()), runs)
})
