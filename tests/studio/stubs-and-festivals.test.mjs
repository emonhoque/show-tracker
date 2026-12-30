// Studio: what a stub says about a visit, what a lineup does with its artists, and what hangs together on the front page. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { againWords, firstStub, ordinal, STUB_COLORS, STUB_DESIGNS, visitsOf } = await import('../../lib/studio/stub.ts')
const { actName, addAct, actsOn, billFromSeen, billWords, FESTIVAL_LIMITS, isFull, joinActs, labelAct, moveAct, newFestival, placeAt, playAlone, playElsewhere, playWith, playWithout, putOnDay, removeAct, returnAct, shiftAct, splitDays, undoActs } = await import('../../lib/studio/festival.ts')
const { newestFirst, seenArtists, wholeTickets } = await import('../../lib/studio/wall.ts')

const visit = (showId, day, venue, ...names) => ({ showId, day, startsAt: `${day}T20:00:00Z`, venue, artists: names.map((name) => ({ key: name.toLowerCase(), name })) })

test('each visit is counted by the day of the show, whatever the order the shows come in', () => {
  const counted = visitsOf([visit('c', '2026-05-01', 'hall', 'Fen'), visit('a', '2024-01-01', 'hall', 'Fen', 'Umber'), visit('b', '2025-01-01', 'park', 'Umber'), visit('d', '2026-06-01', null, 'New')])
  assert.deepEqual(counted.get('a'), { no: 1, visit: 1, again: null })
  assert.deepEqual(counted.get('b'), { no: 2, visit: 1, again: { artist: 'Umber', times: 2 } })
  assert.deepEqual(counted.get('c'), { no: 3, visit: 2, again: { artist: 'Fen', times: 2 } })
  assert.deepEqual(counted.get('d'), { no: 4, visit: 0, again: null })
  assert.deepEqual(againWords(counted.get('c')), ['2nd visit', 'Fen, 2nd time'])
})

test('one artist with two sets at a show was seen once more, not twice', () => {
  assert.equal(visitsOf([visit('a', '2024-01-01', 'hall', 'Fen', 'Fen')]).get('a').again, null)
})

test('a venue prints one design and changes its colour with every visit; the poster design needs a poster', () => {
  const of = (n, poster = true) => firstStub({ venue: 'Paper Hall', showName: 'Fen', visit: n }, poster)
  assert.equal(new Set([1, 2, 3, 4, 5].map((n) => of(n).design)).size, 1)
  assert.equal(new Set([1, 2, 3, 4].map((n) => of(n).color)).size, STUB_COLORS)
  for (let i = 0; i < 40; i++) assert.notEqual(firstStub({ venue: `Venue ${i}`, showName: 'Fen', visit: 1 }, false).design, 'poster')
  // Every design is some venue's own.
  assert.equal(new Set(Array.from({ length: 200 }, (_, i) => firstStub({ venue: `Venue ${i}`, showName: 'Fen', visit: 1 }, true).design)).size, STUB_DESIGNS.length)
})

test('ordinals', () => assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']))

const bill = (...names) => names.reduce((festival, name) => addAct(festival, { name }, 0), newFestival())
const names = (festival, tier, day = 0) => actsOn(festival, day).filter((act) => act.tier === tier).map(actName)
const idOf = (festival, name) => festival.acts.find((act) => actName(act) === name).id

test('the first artist is the headliner, the next ones join the undercard, and nobody is refused for being there already', () => {
  const festival = bill('Fen', 'Umber', ' umber ', 'Low  Tide', '')
  assert.deepEqual([names(festival, 0), names(festival, 2)], [['Fen'], ['Umber', 'umber', 'Low Tide']])
  for (const name of [(i) => `Artist ${i}`, () => 'Fen']) {
    const { acts } = bill(...Array.from({ length: FESTIVAL_LIMITS.acts + 5 }, (_, i) => name(i)))
    assert.deepEqual([acts.length, new Set(acts.map(({ id }) => id)).size, Math.max(...acts.map(({ id }) => id))], [FESTIVAL_LIMITS.acts, FESTIVAL_LIMITS.acts, FESTIVAL_LIMITS.acts])
  }
  assert.equal(addAct(newFestival(), { name: 'x'.repeat(200) }, 0).acts[0].artists[0].name.length, FESTIVAL_LIMITS.artist)
})

test('an artist is moved before another one, to the end of a tier, and one step at a time', () => {
  let festival = bill('A', 'B', 'C', 'D')
  const [A, B, C, D] = festival.acts.map(({ id }) => id)
  assert.equal(A, 1)
  festival = moveAct(festival, D, 2, B)
  assert.deepEqual(names(festival, 2), ['D', 'B', 'C'])
  festival = shiftAct(festival, D, 1)
  assert.deepEqual(names(festival, 2), ['B', 'D', 'C'])
  assert.deepEqual(names(shiftAct(shiftAct(festival, C, -1), C, -1), 2), ['C', 'B', 'D'])
  assert.equal(shiftAct(festival, B, -1), festival)
  assert.deepEqual(names(moveAct(festival, C, 0, null), 0), ['A', 'C'])
  assert.equal(moveAct(festival, B, 2, B), festival)
})

test('one artist several times: each appearance is moved, put on a day, removed and returned by itself', () => {
  const four = bill('Fen', 'Fen', 'Umber', 'Fen'), [first, second, umber, last] = four.acts.map(({ id }) => id), numbers = (festival, tier) => festival.acts.filter((act) => act.tier === tier).map(({ id }) => id)
  assert.deepEqual([numbers(four, 0), numbers(four, 2)], [[first], [second, umber, last]])
  const moved = shiftAct(moveAct(four, second, 1, null), last, -1)
  assert.deepEqual([numbers(moved, 0), numbers(moved, 1), numbers(moved, 2)], [[first], [second], [last, umber]])
  const split = putOnDay(splitDays(four, 2), last, 0)
  assert.deepEqual([names(split, 0, 0), names(split, 2, 0), names(split, 2, 1)], [['Fen'], ['Fen', 'Fen'], ['Umber']])
  const gone = removeAct(four, second), at = four.acts.findIndex(({ id }) => id === second)
  assert.deepEqual(gone.acts.map(({ id }) => id), [first, umber, last])
  assert.deepEqual(returnAct(gone, four.acts[at], at), four)
  // Added to in between: the new entry stays, and the one that returns takes another number.
  const back = returnAct(addAct(gone, { name: 'Fen' }, 0), four.acts[at], at)
  assert.deepEqual([back.acts.map(actName), new Set(back.acts.map(({ id }) => id)).size], [['Fen', 'Fen', 'Umber', 'Fen', 'Fen'], 5])
})

test('two sets become one, which is moved, put on a day, removed and returned like any other; the same artists can also play elsewhere', () => {
  let festival = bill('Fen', 'Umber', 'Ondine', 'Fen')
  const [fen, umber, ondine, again] = festival.acts.map(({ id }) => id)
  festival = joinActs(labelAct(festival, umber, 'Vinyl Set'), umber, again)
  assert.deepEqual([names(festival, 0), names(festival, 2), festival.acts[1].label], [['Fen'], ['Umber b2b Fen', 'Ondine'], 'Vinyl Set'])
  assert.equal(billWords(festival), '3 sets')
  const three = playWith(festival, umber, { name: '  Low  Tide ', spotify: 'a'.repeat(22) })
  assert.deepEqual(three.acts[1].artists, [{ name: 'Umber' }, { name: 'Fen' }, { name: 'Low Tide', spotify: 'a'.repeat(22) }])
  assert.deepEqual(names(playWithout(three, umber, 0), 2), ['Fen b2b Low Tide', 'Ondine'])
  assert.deepEqual(names(moveAct(three, umber, 0, fen), 0), ['Umber b2b Fen b2b Low Tide', 'Fen'])
  assert.equal(putOnDay(splitDays(three, 2), umber, 1).acts.find(({ id }) => id === umber).artists.length, 3)
  assert.deepEqual(returnAct(removeAct(three, umber), three.acts[1], 1), three)
  // The label of the joining set is taken where this one has none; nobody joins themselves, and one artist always stays.
  assert.equal(joinActs(labelAct(festival, ondine, 'Live Set'), fen, ondine).acts[0].label, 'Live Set')
  assert.equal(joinActs(festival, fen, fen), festival)
  assert.deepEqual(names(playWithout(festival, fen, 0), 0), ['Fen'])
})

test('one artist of a set gets an entry of their own, or goes into another set; the set keeps its label, and nothing is lost where there is no room', () => {
  let festival = bill('Fen', 'Umber', 'Ondine', 'Low Tide')
  const [fen, umber, ondine, low] = festival.acts.map(({ id }) => id)
  festival = labelAct(joinActs(putOnDay(festival, umber, 1), umber, ondine), umber, 'Vinyl Set')
  const alone = playAlone(festival, umber, 1, 1, null), first = playAlone(festival, umber, 0, 0, fen)
  assert.deepEqual([names(alone, 1), names(alone, 2), alone.acts.at(-1).day, alone.acts.find(({ id }) => id === umber).label], [['Ondine'], ['Umber', 'Low Tide'], 1, 'Vinyl Set'])
  assert.deepEqual([names(first, 0), new Set(first.acts.map(({ id }) => id)).size], [['Umber', 'Fen'], 4])
  const other = playElsewhere(festival, umber, 0, low)
  assert.deepEqual(names(other, 2), ['Ondine', 'Low Tide b2b Umber'])
  // Somebody who plays alone is moved or joined, never taken out; a full set, the same set and a full bill change nothing.
  assert.equal(playAlone(festival, fen, 0, 1, null), festival)
  for (const [from, to] of [[fen, low], [umber, umber], [umber, 99]]) assert.equal(playElsewhere(festival, from, 0, to), festival)
  let eight = festival
  for (let i = 0; i < 9; i++) eight = playWith(eight, low, { name: `Artist ${i}` })
  assert.equal(playElsewhere(eight, umber, 0, low), eight)
  const most = { ...festival, acts: Array.from({ length: FESTIVAL_LIMITS.acts }, (_, i) => ({ id: i + 1, artists: [{ name: 'Fen' }, ...(i ? [] : [{ name: 'Umber' }])], tier: 2, day: 0 })) }
  assert.equal(playAlone(most, 1, 0, 0, null), most)
})

test('grouping, taking out and removing one artist can be undone, also after other changes, but never over a later change of the same set', () => {
  const start = labelAct(bill('Fen', 'Umber', 'Ondine', 'Low Tide'), 3, 'Live Set'), joined = joinActs(start, 2, 3), out = playAlone(joined, 2, 0, 0, 1), over = playElsewhere(joined, 2, 0, 4), less = playWithout(joined, 2, 0)
  for (const [before, after] of [[start, joined], [joined, out], [joined, over], [joined, less]]) {
    assert.deepEqual(undoActs(after, before, after), before)
    const later = { ...shiftAct(addAct(after, { name: 'New' }, 0), after.acts.at(-1).id, 1), name: 'Renamed', design: 'riso' }, back = undoActs(later, before, after)
    assert.deepEqual([back.name, back.design, back.acts.map(actName).sort()], ['Renamed', 'riso', [...before.acts.map(actName), 'New'].sort()])
    assert.equal(new Set(back.acts.map(({ id }) => id)).size, back.acts.length)
  }
  assert.equal(undoActs(labelAct(joined, 2, 'Other'), start, joined), null)
  assert.equal(undoActs(removeAct(joined, 2), start, joined), null)
  // No room any more: the bill was filled since.
  let full = joined
  while (!isFull(full)) full = addAct(full, { name: 'Fen' }, 0)
  assert.equal(undoActs(full, start, joined), null)
})

test('a location is any words, up to 60 characters; without words there is none, and the rest of the festival stays', () => {
  const festival = { ...bill('Fen'), locationAt: 'bottom' }, placed = placeAt(festival, 'An old quarry ')
  assert.equal(placed.location, 'An old quarry ')
  assert.deepEqual(placeAt(placed, '  '), festival)
  assert.equal('location' in placeAt(placed, ''), false)
  assert.equal(placeAt(festival, 'x'.repeat(99)).location.length, FESTIVAL_LIMITS.location)
})

test('a set label is any words, up to 40 characters; without words there is none', () => {
  const festival = bill('Fen', 'Fen'), [first, second] = festival.acts.map(({ id }) => id), labeled = labelAct(festival, second, 'Detox Set, but underwater')
  assert.deepEqual(labeled.acts.map(({ label }) => label), [undefined, 'Detox Set, but underwater'])
  assert.deepEqual(labelAct(labeled, second, '  '), festival)
  assert.equal(labelAct(festival, first, 'x'.repeat(60)).acts[0].label.length, FESTIVAL_LIMITS.label)
})

test('a set holds eight artists and a bill 240, however they are shared out', () => {
  let festival = bill('Fen')
  for (let i = 0; i < 12; i++) festival = playWith(festival, 1, { name: `Artist ${i}` })
  assert.equal(festival.acts[0].artists.length, FESTIVAL_LIMITS.together)
  assert.equal(joinActs(addAct(festival, { name: 'Umber' }, 0), 1, 2).acts.length, 2)
  const crowd = { ...newFestival(), acts: Array.from({ length: 30 }, (_, i) => ({ ...festival.acts[0], id: i + 1 })) }
  assert.equal(isFull(crowd), true)
  assert.equal(addAct(crowd, { name: 'Umber' }, 0), crowd)
  assert.equal(playWith(playWithout(crowd, 1, 0), 1, { name: 'Umber' }).acts[0].artists.at(-1).name, 'Umber')
})

test('splitting gives every day a headliner, joins without losing anyone, and brings the same days back', () => {
  let festival = bill('A', 'B', 'C', 'D', 'E', 'F')
  for (const name of ['B', 'C']) festival = moveAct(festival, idOf(festival, name), 0, null)
  const three = putOnDay(splitDays(festival, 3), idOf(festival, 'D'), 2)
  for (const day of [0, 1, 2]) assert.equal(names(three, 0, day).length, 1)
  const one = splitDays(three, 1)
  assert.equal(actsOn(one, 0).length, 6)
  assert.deepEqual(splitDays(one, 3).acts, three.acts)
  assert.equal(splitDays(one, 2).acts.every(({ day }) => day < 2), true)
})

test('a lineup from the member’s own shows puts the artists seen most at the top, one for each day', () => {
  const shows = [['Fen', 'Umber'], ['Fen'], ['Umber', 'Fen', 'Ondine']].map((artists, i) => ({ showId: String(i), facts: { artists }, posterUrl: null }))
  const seen = seenArtists(shows)
  assert.deepEqual(seen[0], { name: 'Fen', times: 3 })
  const festival = billFromSeen({ ...newFestival(), days: 2 }, seen)
  assert.deepEqual([names(festival, 0, 0), names(festival, 0, 1)], [['Fen'], ['Umber']])
  assert.equal(removeAct(festival, idOf(festival, 'Fen')).acts.length, 2)
})

test('each kind is shown for itself, the newest first; a show without a stub still has its whole ticket', () => {
  const card = (id, showId, day) => ({ id, showId, revision: 1, facts: { showName: id, day }, previewUrl: null, updatedAt: '' })
  const stub = (id, showId, day) => ({ id, showId, kind: 'stub', revision: 1, createdAt: '', facts: { day, no: 1 }, posterUrl: null, document: {} })
  const festival = (id, createdAt) => ({ id, kind: 'festival', revision: 1, createdAt, document: newFestival() }), ids = (all) => all.map(({ id }) => id).join()
  const all = newestFirst([card('c2', null, '2025-07-01'), card('c1', 's1', '2026-01-02')], { stubs: [stub('t2', 's2', '2024-03-01'), stub('t1', 's1', '2026-01-02'), { ...stub('t3', null, '2026-01-02'), facts: { day: '2026-01-02', no: 2 } }], festivals: [festival('f1', '2025-06-01T00:00:00Z'), festival('f2', '2025-06-02T00:00:00Z')] })
  assert.deepEqual([ids(all.cards), ids(all.stubs), ids(all.festivals)], ['c1,c2', 't3,t1,t2', 'f2,f1'])
  assert.deepEqual(wholeTickets({ shows: [{ showId: 's1' }, { showId: 's9' }], stubs: [stub('t1', 's1', '2026-01-02')] }), [{ showId: 's9' }])
})
