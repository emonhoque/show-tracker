// FT-0377: the stamp on a venue page is the Passport's own stamp of that venue, earned by a confirmed visit only. Synthetic data.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildPassport } = await import('../../lib/passport.ts')
const { buildBook } = await import('../../lib/passport-book.ts')
const { placeOfShow } = await import('../../lib/goal-facts.ts')
const { showDay } = await import('../../lib/show-calendar.ts')
const { cityWord, plannedVenuesOf, venueStampOf } = await import('../../lib/passport-venues.ts')

const NOW = new Date('2026-06-15T16:00:00Z')
const uuid = (name) => `30000000-0000-4000-8000-${Buffer.from(name).toString('hex').padStart(12, '0')}`
const HALL = uuid('hall')
const place = (name, city = 'Boston', extra = {}) => ({ id: uuid(name), name: `Hall ${name}`, city, image_url: null, region: null, country: null, ...extra })
let next = 0
const going = (day, venue, extra = {}) => ({ id: `s${String(next++).padStart(3, '0')}`, slug: null, title: 'Night', date_time: `${day}T23:00:00Z`, venue: venue?.name ?? null, city: venue?.city ?? null, venue_id: venue?.id ?? null, place: venue, ...extra })

/** The whole Passport's stamps, built as its page builds them: every attended show in order, then the plans. */
function passportStamps(rows) {
  const ordered = [...rows].sort((a, b) => a.date_time.localeCompare(b.date_time) || a.id.localeCompare(b.id))
  const facts = ordered.filter((row) => Date.parse(row.date_time) <= NOW.getTime()).map((row) => {
    const where = placeOfShow(row, new Map(row.place ? [[row.place.id, row.place]] : []))
    return { id: row.id, day: showDay(row.date_time), startsAt: row.date_time, venue: where.venue, city: where.city, festival: null, artists: [], artistIds: [], place: where.place, show: { title: row.title, slug: null } }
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
  assert.deepEqual(Object.keys(earned).sort(), ['code', 'day', 'key', 'name', 'planned', 'spec'], 'no shows and nothing else of the Passport')
})

test('the city filter keeps every spelling of a city', () => {
  for (const [city, spellings] of [['Boston', ['Boston, MA', 'BOSTON']], ['Boston, MA', ['Boston', 'boston ma']], ['St. Paul', ['St Paul', 'St. Paul, MN']], ['São Paulo', ['são paulo']], ['L.A.', ['LA']]]) {
    const word = cityWord(city).toLowerCase()
    for (const spelling of spellings) assert.ok(spelling.toLowerCase().includes(word), `${word} in ${spelling}`)
  }
  assert.equal(cityWord(' - '), null)
})
