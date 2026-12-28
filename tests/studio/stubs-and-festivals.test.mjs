// Studio: what a stub says about a visit, what a lineup does with its artists, and what hangs together on the front page. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { againWords, firstStub, ordinal, STUB_COLORS, visitsOf } = await import('../../lib/studio/stub.ts')
const { addAct, actsOn, billFromSeen, FESTIVAL_LIMITS, moveAct, newFestival, putOnDay, removeAct, shiftAct, splitDays } = await import('../../lib/studio/festival.ts')
const { seenArtists, wallOf, wholeTickets } = await import('../../lib/studio/wall.ts')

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
  assert.ok(new Set(Array.from({ length: 40 }, (_, i) => firstStub({ venue: `Venue ${i}`, showName: 'Fen', visit: 1 }, true).design)).size === 5)
})

test('ordinals', () => assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']))

const bill = (...names) => names.reduce((festival, name) => addAct(festival, { name }, 0), newFestival())
const names = (festival, tier, day = 0) => actsOn(festival, day).filter((act) => act.tier === tier).map(({ name }) => name)

test('the first artist is the headliner, the next ones join the undercard, and nobody is on the bill twice', () => {
  const festival = bill('Fen', 'Umber', ' umber ', 'Low  Tide', '')
  assert.deepEqual([names(festival, 0), names(festival, 2)], [['Fen'], ['Umber', 'Low Tide']])
  const full = Array.from({ length: FESTIVAL_LIMITS.acts + 5 }, (_, i) => `Artist ${i}`)
  assert.equal(bill(...full).acts.length, FESTIVAL_LIMITS.acts)
  assert.equal(addAct(newFestival(), { name: 'x'.repeat(200) }, 0).acts[0].name.length, FESTIVAL_LIMITS.artist)
})

test('an artist is moved before another one, to the end of a tier, and one step at a time', () => {
  let festival = bill('A', 'B', 'C', 'D')
  festival = moveAct(festival, 'D', 2, 'B')
  assert.deepEqual(names(festival, 2), ['D', 'B', 'C'])
  festival = shiftAct(festival, 'D', 1)
  assert.deepEqual(names(festival, 2), ['B', 'D', 'C'])
  assert.deepEqual(names(shiftAct(shiftAct(festival, 'C', -1), 'C', -1), 2), ['C', 'B', 'D'])
  assert.equal(shiftAct(festival, 'B', -1), festival)
  assert.deepEqual(names(moveAct(festival, 'C', 0, null), 0), ['A', 'C'])
  assert.equal(moveAct(festival, 'B', 2, 'B'), festival)
})

test('splitting gives every day a headliner, joins without losing anyone, and brings the same days back', () => {
  let festival = bill('A', 'B', 'C', 'D', 'E', 'F')
  for (const name of ['B', 'C']) festival = moveAct(festival, name, 0, null)
  const three = putOnDay(splitDays(festival, 3), 'D', 2)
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
  assert.equal(removeAct(festival, 'fen').acts.length, 2)
})

test('a card and the stub of the same show hang together; a card without its show and a festival hang alone', () => {
  const card = (id, showId, day) => ({ id, showId, revision: 1, facts: { showName: id, day }, previewUrl: null, updatedAt: '' })
  const stub = (id, showId, day) => ({ id, showId, kind: 'stub', revision: 1, createdAt: '', facts: { day, no: 1 }, posterUrl: null, document: {} })
  const festival = { id: 'f', kind: 'festival', revision: 1, createdAt: '2025-06-01T00:00:00Z', document: newFestival() }
  const wall = wallOf([card('c1', 's1', '2026-01-02'), card('c2', null, '2025-07-01')], { stubs: [stub('t1', 's1', '2026-01-02'), stub('t2', 's2', '2024-03-01'), stub('t3', null, '2025-07-01')], festivals: [festival] })
  assert.deepEqual(wall.map(([year, list]) => [year, list.map((one) => (one.kind === 'festival' ? 'f' : `${one.card?.id ?? '-'}+${one.stub?.id ?? '-'}`))]), [['2026', ['c1+t1']], ['2025', ['c2+-', '-+t3', 'f']], ['2024', ['-+t2']]])
  assert.deepEqual(wholeTickets({ shows: [{ showId: 's1' }, { showId: 's9' }], stubs: [stub('t1', 's1', '2026-01-02')] }), [{ showId: 's9' }])
})
