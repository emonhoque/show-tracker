// The time zone offered for a venue (V2.3.1): from its point or from city, region and country, and several answers where the place is not clear.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/administration-stubs.mjs'

const { suggestVenueZone } = await import('../../lib/venue-time-zone.server.ts')
const { suggestTimeZone } = await import('../../lib/venue-time-zone.ts')
const zone = (city, region = null, country = null, point = null) => suggestVenueZone({ city, region, country }, point)
const at = (latitude, longitude) => ({ latitude, longitude })

test('the state may stand in its own field, by code or by name, with or without the country', () => {
  for (const [region, country] of [['Illinois', 'US'], ['IL', 'US'], ['Illinois', null], ['il', null]]) {
    assert.equal(zone('Bridgeview', region, country).zone, 'America/Chicago', `${region} ${country}`)
    assert.equal(suggestTimeZone('Bridgeview', { region, country }), 'America/Chicago', 'the same without the server')
  }
  assert.equal(zone('Bridgeview, IL').zone, 'America/Chicago')
})

test('a state with two clocks is decided by the city, never by the state alone', () => {
  assert.equal(zone('El Paso', 'Texas', 'US').zone, 'America/Denver')
  assert.equal(zone('Austin', 'TX', 'US').zone, 'America/Chicago')
  assert.equal(zone('Pensacola', 'FL', 'US').zone, 'America/Chicago')
  assert.equal(zone('Portland', 'OR', 'US').zone, 'America/Los_Angeles')
  assert.equal(zone('Portland', 'Maine', 'US').zone, 'America/New_York')
  const unknown = zone('Nowhereville Heights', 'Texas', 'US')
  assert.deepEqual([unknown.zone, unknown.options], [null, []])
  assert.match(unknown.note, /more than one time zone/)
  assert.equal(suggestTimeZone('El Paso', { region: 'Texas' }), null)
})

test('venues abroad', () => {
  for (const [city, region, country, expected] of [['Berlin', null, 'DE', 'Europe/Berlin'], ['Small Village', null, 'DE', 'Europe/Berlin'], ['Kathmandu', null, 'NP', 'Asia/Kathmandu'],
    ['Perth', null, 'AU', 'Australia/Perth'], ['Toronto', 'Ontario', 'CA', 'America/Toronto'], ['Vancouver', 'BC', 'CA', 'America/Vancouver'], ['Las Palmas', null, 'ES', 'Atlantic/Canary'], ['Tijuana', null, 'MX', 'America/Tijuana']]) {
    assert.equal(zone(city, region, country).zone, expected, `${city}, ${country}`)
  }
  const spain = zone('Small Village', null, 'ES')
  assert.equal(spain.zone, null)
  assert.deepEqual(spain.options.map((option) => option.zone).sort(), ['Atlantic/Canary', 'Europe/Madrid'])
})

test('a name that stands for several places is asked about, not guessed', () => {
  const portland = zone('Portland')
  assert.equal(portland.zone, null)
  assert.ok(portland.options.length > 1)
  assert.ok(portland.options.some((option) => option.zone === 'America/Los_Angeles' && /Oregon/.test(option.why)) || portland.options.some((option) => /Portland/.test(option.why)))
  assert.match(portland.note, /several places called Portland/)
  assert.match(zone('London').options[0].why, /United Kingdom/, 'the best known one is listed first, and is still a choice')
  assert.match(zone('Boston, MA', 'New York', 'US').note, /different states/)
  assert.equal(zone('Vancouver', 'Washington', 'US').zone, 'America/Los_Angeles')
  assert.equal(suggestTimeZone('Vancouver', { region: 'Washington' }), 'America/Los_Angeles')
  assert.equal(suggestTimeZone('Portland'), null)
})

test('a verified point decides, unless it lies somewhere else than the city', () => {
  assert.equal(zone('Unlisted Place', 'Texas', 'US', at(31.76, -106.48)).zone, 'America/Denver')
  assert.equal(zone('Bridgeview', 'Illinois', 'US', at(41.7645, -87.8062)).zone, 'America/Chicago')
  const wrong = zone('Bridgeview', 'Illinois', 'US', at(52.52, 13.4))
  assert.equal(wrong.zone, null)
  assert.deepEqual(wrong.options.map((option) => option.zone), ['Europe/Berlin', 'America/Chicago'])
  assert.match(wrong.note, /not in the same place/)
})
