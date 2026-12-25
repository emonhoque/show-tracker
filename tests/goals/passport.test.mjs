// WS-J (FT-0202): the Passport stamps. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildPassport } = await import('../../lib/passport.ts')
const { cityIdentity } = await import('../../lib/place-identity.ts')
const f = (id, day, venue, name, city, region = null, country = null) => {
  if (!country) region = null
  const identity = cityIdentity({ city, region, country })
  return { id, day, startsAt: `${day}T23:00:00Z`, venue, city: identity?.key ?? null, festival: null, artists: [], artistIds: [], place: { venueName: name, city: identity?.name ?? null, region, country } }
}
const { registerHooks } = await import('node:module')
const { transpileTsx } = await import('../helpers/app/tsx-loader.mjs')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('.css') || specifier === '@/lib/goals.server' || specifier === '@/lib/supabase/server' || specifier === '@/components/ui/skeleton') {
      return { shortCircuit: true, url: 'data:text/javascript,export const readAttendedFacts = 0, getAuthenticatedUser = 0, Skeleton = 0' }
    }
    return next(specifier, context)
  },
  load: (url, context, next) => (url.endsWith('/PassportList.tsx') ? transpileTsx(url, { es2022: true }) : next(url, context)),
})
const { PassportList } = await import('../../components/passport/PassportList.tsx')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const headings = (p) => [...renderToStaticMarkup(createElement(PassportList, { passport: p })).matchAll(/<h([34])[^>]*>([^<]*)</g)].map(([, level, text]) => `${level} ${text}`)

test('a venue with a country and no region is placed in its country, without a region heading', () => {
  const p = buildPassport([
    f('1', '2026-01-01', 'venue:a', 'A', 'Boston', 'MA', 'US'),
    f('2', '2026-02-01', 'venue:b', 'B', 'Singapore', null, 'SG'),
  ])
  assert.deepEqual(p.totals, { venues: 2, cities: 2, regions: 1, countries: 2 })
  assert.equal(p.unplacedVenues, 0)
  assert.deepEqual(p.groups.map((g) => [g.country, g.regions.map((r) => r.region)]), [['US', ['MA']], ['SG', [null]]])
  assert.deepEqual(headings(p), ['3 United States', '4 MA', '3 Singapore'])
})

test('one city name in two countries, each known only by country, is two stamps in two countries', () => {
  const p = buildPassport([
    f('1', '2026-01-01', 'venue:a', 'A', 'Victoria', null, 'HK'),
    f('2', '2026-02-01', 'venue:b', 'B', 'Victoria', null, 'CA'),
    f('3', '2026-03-01', 'venue:c', 'C', 'Victoria'),
  ])
  assert.deepEqual([p.totals.cities, p.totals.countries, p.unplacedVenues], [3, 2, 1])
  assert.deepEqual(headings(p), ['3 Hong Kong', '3 Canada', '3 Country not set'])
})

test('in one country, places with and without a region both show, and a region completes a city known by its text', () => {
  const p = buildPassport([
    f('1', '2026-01-01', 'venue:a', 'A', 'London', null, 'GB'),
    f('2', '2026-02-01', 'venue:b', 'B', 'Leeds', 'England', 'GB'),
    f('3', '2026-03-01', 'venue:c', 'C', 'Toronto, ON', null, 'CA'),
    f('4', '2026-04-01', 'venue:d', 'D', 'Toronto', 'Ontario', 'CA'),
  ])
  assert.deepEqual([p.totals.cities, p.totals.regions, p.totals.countries], [3, 2, 2])
  assert.deepEqual(headings(p), ['3 United Kingdom', '4 England', '4 Region not set', '3 Canada', '4 Ontario'])
})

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
