// Venue Management, Missing details: what counts as missing, the counts, the addresses that open the view, and the read behind it.
// The page itself is in tests/ui/route-venue-missing-details.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { MISSING_FILTERS, firstMissingField, lacks, missingDetails, missingLabel, missingPage, venueStart } = await import('../../lib/venue-details.ts')
const route = await import('../../app/api/venues/directory/route.ts')
const get = (query) => route.GET(new NextRequest(`http://localhost/api/venues/directory?${query}`))

const venue = (id, extra = {}) => ({
  id, slug: null, name: `Lantern Room ${id}`, city: 'Lakeport', address: '1 Pier Road', image_url: 'https://example.invalid/a.jpg', created_at: null,
  region: 'MA', country: 'US', time_zone: 'America/New_York', show_count: 1, upcoming_count: 0, past_count: 1, last_show: null, aliases: [], possible_duplicate: false, ...extra,
})

test('missing details: a country, and in the United States and Canada its state or province too', () => {
  const location = (region, country) => missingDetails(venue('a', { region, country })).includes('location')
  assert.equal(location('MA', 'US'), false)
  assert.equal(location(null, 'US'), true)
  assert.equal(location('  ', 'US'), true, 'spaces are not a state')
  assert.equal(location('ON', 'CA'), false)
  assert.equal(location(null, 'CA'), true)
  assert.equal(location(null, 'GB'), false, 'elsewhere the country is enough')
  assert.equal(location(null, null), true)
  assert.equal(location('MA', null), true)

  assert.deepEqual(missingDetails(venue('a')), [])
  assert.deepEqual(missingDetails(venue('a', { address: '', time_zone: null, country: null, image_url: null })), ['address', 'time_zone', 'location', 'artwork'])
  assert.deepEqual(missingDetails(venue('a', { time_zone: undefined })), [], 'a field that was not read is not reported as missing')
  for (const name of ['TBA', ' secret  location ']) assert.deepEqual(missingDetails(venue('a', { name, address: null, time_zone: null, country: null, image_url: null })), [], name)
})

test('missing details: artwork has its own filter and does not count as anything missing', () => {
  assert.equal(lacks(['artwork'], 'any'), false)
  assert.equal(lacks(['artwork'], 'artwork'), true)
  assert.equal(lacks(['time_zone', 'artwork'], 'any'), true)
  assert.equal(lacks(['time_zone'], 'location'), false)
})

test('missing details: a time zone nobody can read is a fault of its own, not a missing one, also for a placeholder', () => {
  for (const zone of ['EST', 'Eastern', 'America/Nowhere']) assert.deepEqual(missingDetails(venue('a', { time_zone: zone })), ['zone_unknown'], zone)
  assert.deepEqual(missingDetails(venue('a', { name: 'TBA', time_zone: 'EST' })), ['zone_unknown'])
  assert.equal(lacks(['zone_unknown'], 'any'), true)
  assert.equal(lacks(['zone_unknown'], 'time_zone'), false)
})

test('missing details: the label names the part of the location, and the form starts on the field to fill in', () => {
  const label = (region, country) => missingLabel({ region, country }, 'location')
  assert.deepEqual([label(null, 'US'), label(null, 'CA'), label(null, null), label('MA', null)], ['No state', 'No province', 'No location', 'No country'])
  const bare = venue('a', { address: null, time_zone: null, region: null, country: null, image_url: null })
  assert.deepEqual(MISSING_FILTERS.map((filter) => firstMissingField(bare, filter)), ['address', 'region', 'address', 'time_zone', 'address', 'address', 'artwork'])
  assert.equal(firstMissingField(venue('a', { time_zone: 'EST' }), 'zone_unknown'), 'time_zone')
  assert.equal(firstMissingField(venue('a', { country: null }), 'any'), 'country')
  assert.equal(firstMissingField(venue('a'), 'any'), undefined)
})

test('missing details: one page and the count of every filter over all the venues', () => {
  const all = [venue('a', { address: null }), venue('b', { time_zone: null, image_url: null }), venue('c', { image_url: null }), venue('d', { region: null, address: null })]
  const page = missingPage(all, 'any', 1, 1)
  assert.deepEqual([page.total, page.offset, page.limit, page.venues.map((v) => v.id)], [3, 1, 1, ['b']])
  assert.deepEqual(page.counts, { any: 3, location: 1, address: 2, time_zone: 1, zone_unknown: 0, coordinates: 0, artwork: 2 })
  assert.deepEqual(missingPage(all, 'artwork', 0, 25).venues.map((v) => v.id), ['b', 'c'])
})

test('missing details: the view and its filter come from the address, and the filters it replaced still lead there', () => {
  const start = (query) => venueStart(new URLSearchParams(query))
  assert.deepEqual(start(''), { view: 'directory', missing: 'any' })
  assert.deepEqual(start('filter=unused'), { view: 'directory', missing: 'any' })
  assert.deepEqual(start('view=missing'), { view: 'missing', missing: 'any' })
  assert.deepEqual(start('view=missing&missing=time_zone'), { view: 'missing', missing: 'time_zone' })
  assert.deepEqual(start('view=missing&missing=nonsense'), { view: 'missing', missing: 'any' })
  assert.deepEqual(start('filter=no_region'), { view: 'missing', missing: 'location' })
  assert.deepEqual(start('filter=no_address'), { view: 'missing', missing: 'address' })
  assert.deepEqual(start('view=duplicates'), { view: 'duplicates', missing: 'any' })
  assert.deepEqual(start('filter=duplicates'), { view: 'duplicates', missing: 'any' })
})

test('GET ?view=missing: reads the whole directory in the order asked for, adds the time zones, and answers one page with counts', async () => {
  reset()
  // 130 venues: more than one read of the directory. Every tenth lacks a time zone, which only the venues table knows, one has no coordinates and one is on another continent.
  const all = Array.from({ length: 130 }, (_, index) => venue(`v${String(index).padStart(3, '0')}`, { time_zone: index % 10 === 0 ? null : 'Europe/Paris', ...(index === 129 ? { address: null } : {}) }))
  t().tables.venues = all.map(({ id, time_zone }, index) => ({ id, time_zone, city: 'Paris', country: 'FR', latitude: index === 5 ? null : 48.8584, longitude: index === 5 ? null : index === 7 ? -122.4194 : 2.2945 }))
  t().rpc = (name, { p }) => ({ data: { total: all.length, offset: p.offset, limit: p.limit, venues: all.slice(p.offset, p.offset + p.limit).map((row) => ({ ...row, time_zone: undefined })) }, error: null })
  const response = await get('view=missing&missing=any&q=lantern&sort=shows&offset=10&limit=10')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json()
  assert.deepEqual(body.counts, { any: 14, location: 0, address: 1, time_zone: 13, zone_unknown: 0, coordinates: 2, artwork: 0 })
  assert.deepEqual([body.total, body.offset, body.limit], [14, 10, 10])
  assert.deepEqual(body.venues.map((v) => [v.id, v.time_zone]), [['v100', null], ['v110', null], ['v120', null], ['v129', 'Europe/Paris']])
  assert.deepEqual(t().rpcCalls, [0, 100].map((offset) => ['admin_venue_directory', { p: { q: 'lantern', sort: 'shows', offset, limit: 100 } }]))
})

test('GET ?view=missing: administrators only, strict, and a failed read is never a short list', async () => {
  for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    assert.equal((await get('view=missing')).status, status)
    assert.deepEqual(t().rpcCalls, [], who)
  }
  reset()
  t().tables.venues = []
  for (const query of ['view=missing&missing=everything', 'view=missing&filter=unused', 'view=missing&limit=500', 'view=missing&extra=1']) assert.equal((await get(query)).status, 400, query)
  t().rpc = () => ({ data: null, error: { code: '42501' } })
  assert.equal((await get('view=missing')).status, 403, 'the database refusal is respected')
  t().rpc = (_name, { p }) => (p.offset ? { data: null, error: { code: '57014' } } : { data: { total: 150, venues: [] }, error: null })
  assert.equal((await get('view=missing')).status, 500)
  t().tables.venues = 'denied'
  t().rpc = () => ({ data: { total: 1, venues: [venue('a', { time_zone: undefined })] }, error: null })
  assert.equal((await get('view=missing')).status, 500, 'the time zones could not be read')
})
