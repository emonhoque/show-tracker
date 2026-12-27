// WS-J refinements (DEC-747): one city identity for Goals and the Passport. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { cityIdentity, normalizeRegion, textRegionOf } = await import('../../lib/place-identity.ts')
const { attendedFacts } = await import('../../lib/goal-facts.ts')
const { goalCount } = await import('../../lib/goals.ts')
const key = (input) => cityIdentity(input)?.key

test('a state or province written in the city text is read, and nothing else is', () => {
  assert.deepEqual(textRegionOf('Boston, MA'), { base: 'Boston', region: 'MA', country: 'US' })
  assert.deepEqual(textRegionOf('Toronto ON'), { base: 'Toronto', region: 'ON', country: 'CA' })
  assert.equal(textRegionOf('Boston'), null)
  assert.equal(textRegionOf('Paris, FR'), null)
})

test('equivalent representations are one city when the place is established', () => {
  assert.equal(key({ city: 'Boston, MA' }), key({ city: 'boston ma'.replace('ma', 'MA') }))
  assert.equal(key({ city: 'Boston, MA' }), key({ city: 'Boston', region: 'MA', country: 'US' }))
  assert.equal(key({ city: 'Boston, MA' }), key({ city: 'Boston', region: 'Massachusetts', country: 'US' }))
  assert.equal(key({ city: 'Boston, MA' }), key({ city: 'Boston, MA', region: 'ma', country: 'US' }))
})

test('same-named cities in different regions or countries stay different; a bare name stays as written', () => {
  assert.notEqual(key({ city: 'Springfield, IL' }), key({ city: 'Springfield, MA' }))
  assert.notEqual(key({ city: 'Boston', region: 'MA', country: 'US' }), key({ city: 'Boston', region: 'Lincolnshire', country: 'GB' }))
  assert.notEqual(key({ city: 'Boston' }), key({ city: 'Boston, MA' }))
  assert.equal(key({ city: 'Boston' }), key({ city: ' boston ' }))
})

test('a venue region that disagrees with the city text is not merged with it', () => {
  assert.notEqual(key({ city: 'Boston, MA', region: 'NH', country: 'US' }), key({ city: 'Boston', region: 'MA', country: 'US' }))
})

test('no city, or a placeholder, is no city; a region without a country is ignored', () => {
  assert.equal(cityIdentity({ city: '  ' }), null)
  assert.equal(key({ city: 'Boston', region: 'MA', country: null }), key({ city: 'Boston' }))
  assert.equal(normalizeRegion('massachusetts', 'US'), 'MA')
  assert.equal(normalizeRegion('Ontario', 'GB'), 'Ontario')
})

test('goals count the same cities as the Passport: Boston and Boston, MA at one venue region are one city', () => {
  const venues = new Map([
    ['11111111-1111-4111-8111-111111111111', { id: '11111111-1111-4111-8111-111111111111', name: 'A', city: 'Boston', image_url: null, region: 'MA', country: 'US' }],
    ['22222222-2222-4222-8222-222222222222', { id: '22222222-2222-4222-8222-222222222222', name: 'B', city: 'Boston, MA', image_url: null, region: null, country: null }],
  ])
  const show = (id, venue_id, date) => ({ id, title: id, date_time: date, venue: null, city: null, venue_id, rsvps: [{ user_id: 'u', name: null, status: 'going' }] })
  const facts = attendedFacts({ userId: 'u', now: new Date('2026-06-01T00:00:00Z'), shows: [show('s1', '11111111-1111-4111-8111-111111111111', '2026-02-01T20:00:00Z'), show('s2', '22222222-2222-4222-8222-222222222222', '2026-03-01T20:00:00Z')], lineup: [], venues })
  assert.equal(new Set(facts.map((fact) => fact.city)).size, 1)
  assert.equal(goalCount({ kind: 'cities', artist_id: null, period_kind: 'lifetime', period_start: null, period_end: null }, { facts, bucketList: new Set() }), 1)
})

test('the badge and Recap-style city counts use the same identity as Goals and the Passport', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../../lib/badges.ts', import.meta.url), 'utf8')
  assert.match(source, /cityIdentity\(\{ city: city\?\.trim\(\) \? city : show\.city, region: venue\?\.region, country: venue\?\.country \}\)/)
  assert.doesNotMatch(source, /cityAttendanceKey/)
  assert.match(source, /'id, city, region, country, time_zone'/)
})
