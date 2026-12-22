// WS-J (FT-0202): the Passport stamps. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildPassport } = await import('../../lib/passport.ts')
const { cityIdentity } = await import('../../lib/place-identity.ts')
const f = (id, day, venue, name, city, region = null, country = null) => {
  const verified = region && country
  const identity = cityIdentity({ city, region: verified ? region : null, country: verified ? country : null })
  return { id, day, venue, city: identity?.key ?? null, festival: null, artists: [], artistIds: [], place: { venueName: name, city: identity?.name ?? null, region: verified ? region : null, country: verified ? country : null } }
}

test('an empty history has no stamps', () => {
  const p = buildPassport([])
  assert.deepEqual(p.totals, { venues: 0, cities: 0, regions: 0, countries: 0 })
  assert.equal(p.groups.length, 0)
})

test('a venue without a region still gets its stamp, and is counted as unplaced', () => {
  const p = buildPassport([f('1', '2026-01-02', 'venue:a', 'The Hall', 'Boston')])
  assert.equal(p.totals.venues, 1)
  assert.equal(p.totals.cities, 1)
  assert.equal(p.totals.regions, 0)
  assert.equal(p.unplacedVenues, 1)
  assert.equal(p.groups[0].country, null)
  assert.equal(p.groups[0].regions[0].region, null)
})

test('the same city name in different regions or countries is two stamps; the same region and city is one', () => {
  const p = buildPassport([
    f('1', '2026-01-01', 'venue:a', 'A', 'Springfield', 'IL', 'US'),
    f('2', '2026-02-01', 'venue:b', 'B', 'Springfield', 'MA', 'US'),
    f('3', '2026-03-01', 'venue:c', 'C', 'springfield', 'MA', 'US'),
    f('4', '2026-04-01', 'venue:d', 'D', 'Springfield', 'Missouri', 'GB'),
  ])
  assert.equal(p.totals.cities, 3)
  assert.equal(p.totals.regions, 3)
  assert.equal(p.totals.countries, 2)
  assert.equal(p.totals.venues, 4)
  assert.equal(p.unplacedVenues, 0)
})

test('visits and first day count per venue and city; placeholder venues are skipped', () => {
  const p = buildPassport([
    f('2', '2026-05-01', 'venue:a', 'A', 'Boston', 'MA', 'US'),
    f('1', '2025-05-01', 'venue:a', 'A', 'Boston', 'MA', 'US'),
    f('3', '2026-06-01', 'venue:b', 'B', 'Boston', 'MA', 'US'),
    { ...f('4', '2026-06-02', null, null, 'Boston'), venue: null },
  ])
  const city = p.groups[0].regions[0].cities[0]
  assert.equal(city.visits, 3)
  assert.equal(city.first, '2025-05-01')
  assert.deepEqual(city.venues.map((v) => [v.name, v.visits, v.first]), [['A', 2, '2025-05-01'], ['B', 1, '2026-06-01']])
})

test('a region without a country is not placed', () => {
  const p = buildPassport([f('1', '2026-01-01', 'venue:a', 'A', 'Boston', 'MA', null)])
  assert.equal(p.totals.regions, 0)
  assert.equal(p.unplacedVenues, 1)
})

test('Boston and Boston, MA are one stamp when the place is established; a bare name with no place stays apart', () => {
  const p = buildPassport([
    f('1', '2026-01-01', 'venue:a', 'A', 'Boston', 'MA', 'US'),
    f('2', '2026-02-01', 'venue:b', 'B', 'Boston, MA'),
    f('3', '2026-03-01', 'venue:c', 'C', 'Boston'),
  ])
  assert.equal(p.totals.cities, 2)
  const placed = p.groups[0].regions[0].cities[0]
  assert.equal(placed.name, 'Boston')
  assert.deepEqual(placed.venues.map((v) => v.name), ['A', 'B'])
  assert.equal(p.unplacedVenues, 2)
})
