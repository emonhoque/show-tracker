// FT-0377: the stamp on a venue page is the Passport's own stamp of that venue, earned by a confirmed visit only. Synthetic data.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildPassport } = await import('../../lib/passport.ts')
const { buildBook } = await import('../../lib/passport-book.ts')
const { placeOfShow } = await import('../../lib/goal-facts.ts')
const { showDay } = await import('../../lib/show-calendar.ts')
const { STAMP_DESIGNS, stableHash } = await import('../../lib/passport-stamps.ts')
const { cityWord, plannedVenuesOf, venueStampOf } = await import('../../lib/passport-venues.ts')

const NOW = new Date('2026-06-15T16:00:00Z')
const uuid = (name) => `30000000-0000-4000-8000-${Buffer.from(name).toString('hex').padStart(12, '0')}`
const HALL = uuid('hall')
const place = (name, city = 'Boston', extra = {}) => ({ id: uuid(name), name: `Hall ${name}`, city, image_url: null, region: null, country: null, stamp_design: STAMP_DESIGNS[stableHash(name) % STAMP_DESIGNS.length].id, ...extra })
let next = 0
const going = (day, venue, extra = {}) => ({ id: `s${String(next++).padStart(3, '0')}`, slug: null, title: 'Night', date_time: `${day}T23:00:00Z`, venue: venue?.name ?? null, city: venue?.city ?? null, venue_id: venue?.id ?? null, place: venue, ...extra })

/** The whole Passport's stamps, built as its page builds them: every attended show in order, then the plans. */
function passportStamps(rows) {
  const ordered = [...rows].sort((a, b) => a.date_time.localeCompare(b.date_time) || a.id.localeCompare(b.id))
  const facts = ordered.filter((row) => Date.parse(row.date_time) <= NOW.getTime()).map((row) => {
    const where = placeOfShow(row, new Map(row.place ? [[row.place.id, row.place]] : []))
    return { id: row.id, day: showDay(row.date_time, row.place?.time_zone), startsAt: row.date_time, venue: where.venue, city: where.city, festival: null, artists: [], artistIds: [], place: where.place, show: { title: row.title, slug: null, time_zone: row.place?.time_zone ?? null } }
  })
  return buildBook(buildPassport(facts), plannedVenuesOf(ordered.filter((row) => Date.parse(row.date_time) > NOW.getTime()))).stamps
}

test('the venue page draws the same stamp as the Passport, from the shows of its own city alone', () => {
  const boston = Array.from({ length: 9 }, (_, i) => place(`b${i}`, i % 2 ? 'Boston, MA' : 'Boston', { region: 'MA', country: 'US' }))
  const oslo = Array.from({ length: 5 }, (_, i) => place(`o${i}`, 'Oslo', { country: 'NO' }))
  const rows = [
    ...boston.map((venue, i) => going(`2025-0${i + 1}-10`, venue)), ...oslo.map((venue, i) => going(`2025-0${i + 1}-05`, venue)),
    going('2025-03-01', null, { venue: 'Old Barn', city: 'Boston, MA' }), going('2026-01-01', boston[0]), going('2026-09-01', boston[1]), going('2026-09-02', place('new', 'Boston', { region: 'MA', country: 'US' })),
  ]
  const full = passportStamps(rows)
  for (const [city, venues] of [['Boston', [...boston, { id: uuid('new') }]], ['Oslo', oslo]]) {
    const local = rows.filter((row) => row.city.includes(city))
    for (const { id } of venues) {
      const expected = full.find((stamp) => stamp.key === `venue:${id}`)
      const stamp = venueStampOf(local, id, NOW)
      assert.deepEqual([stamp.key, stamp.name, stamp.code, stamp.spec, stamp.planned], [expected.key, expected.name, expected.code, expected.spec, expected.planned], id)
      assert.deepEqual(venueStampOf(rows, id, NOW), stamp, 'shows of other cities change nothing')
    }
  }
})

test('only a confirmed visit earns the stamp: a plan is an outline and nothing else gives one', () => {
  const hall = place('hall')
  const other = going('2025-01-01', place('other'))
  assert.equal(venueStampOf([], HALL, NOW), null)
  assert.equal(venueStampOf([other], HALL, NOW), null, 'a visit elsewhere in the city is not a visit here')
  const planned = venueStampOf([other, going('2026-09-01', hall), going('2026-07-01', hall)], HALL, NOW)
  assert.deepEqual([planned.planned, planned.day], [true, '2026-07-01'], 'the nearest plan')
  const earned = venueStampOf([other, going('2025-03-01', hall), going('2025-02-01', hall), going('2026-07-01', hall)], HALL, NOW)
  assert.deepEqual([earned.planned, earned.day], [false, '2025-02-01'], 'the first visit, and a further plan does not undo it')
  // Tonight's show is a plan until it starts.
  const tonight = [going('2026-06-15', hall)]
  assert.equal(venueStampOf(tonight, HALL, new Date('2026-06-15T22:59:59Z')).planned, true)
  assert.equal(venueStampOf(tonight, HALL, new Date('2026-06-15T23:00:01Z')).planned, false)
  assert.deepEqual(Object.keys(earned).sort(), ['city', 'code', 'day', 'key', 'name', 'planned', 'spec'], 'no shows and nothing else of the Passport')
})

test('the design is the one stored with the venue, whoever looks and however the venue is called', () => {
  const hall = place('hall', 'Boston', { stamp_design: 112 })
  assert.equal(venueStampOf([going('2025-03-01', hall)], HALL, NOW).spec.design, 112)
  assert.equal(venueStampOf([going('2026-09-01', { ...hall, name: 'New Name' })], HALL, NOW).spec.design, 112, 'a renamed venue, and an outline')
})

test('a stamp is dated by the venue\'s own day, and nothing else about it changes', () => {
  // 10 PM on January 3 in Los Angeles is already January 4 in New York.
  const late = (zone) => { const venue = place('late', 'Los Angeles', { country: 'US', region: 'CA', time_zone: zone }); return [going('x', venue, { id: 'late', date_time: '2026-01-04T06:00:00Z' })] }
  const stampOf = (zone) => venueStampOf(late(zone), uuid('late'), NOW)
  assert.deepEqual([stampOf('America/Los_Angeles').day, stampOf(null).day, stampOf('Not/AZone').day], ['2026-01-03', '2026-01-04', '2026-01-04'])
  const { day: _own, ...withZone } = stampOf('America/Los_Angeles'); const { day: _count, ...without } = stampOf(null)
  assert.deepEqual(withZone, without, 'the same key, code, design and turn')
  assert.equal(venueStampOf([{ ...late('America/Los_Angeles')[0], date_time: '2026-07-04T06:00:00Z' }], uuid('late'), NOW).day, '2026-07-03', 'a plan too')
  // A New Year's Eve in another zone: printed and counted as December 31; the stamp's page, number and look follow the order of the visits.
  const book = (zone) => passportStamps([
    going('2025-12-30', place('one', 'Los Angeles', { country: 'US', region: 'CA', time_zone: zone })),
    going('x', place('two', 'Los Angeles', { country: 'US', region: 'CA', time_zone: zone }), { date_time: '2026-01-01T06:30:00Z' }),
  ])
  const [zoned, plain] = [book('America/Los_Angeles'), book(null)]
  assert.deepEqual(zoned.map((stamp) => [stamp.key, stamp.page, stamp.spec]), plain.map((stamp) => [stamp.key, stamp.page, stamp.spec]))
  assert.deepEqual(zoned.map((stamp) => stamp.shows[0].day), ['2025-12-30', '2025-12-31'])
})

test('the city filter keeps every spelling of a city', () => {
  for (const [city, spellings] of [['Boston', ['Boston, MA', 'BOSTON']], ['Boston, MA', ['Boston', 'boston ma']], ['St. Paul', ['St Paul', 'St. Paul, MN']], ['São Paulo', ['são paulo']], ['L.A.', ['LA']]]) {
    const word = cityWord(city).toLowerCase()
    for (const spelling of spellings) assert.ok(spelling.toLowerCase().includes(word), `${word} in ${spelling}`)
  }
  assert.equal(cityWord(' - '), null)
})
