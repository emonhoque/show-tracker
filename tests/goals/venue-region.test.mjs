// WS-J (FT-0202): venue region helpers. Nothing is guessed; only a state or province written in the city text is offered.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { normalizeCountryInput, suggestRegion, regionLabel, countryName } = await import('../../lib/venue-region.ts')
const { VENUE_FILTERS } = await import('../../lib/admin-directories.ts')

test('country input: empty clears, names and codes resolve, unknown is rejected', () => {
  assert.equal(normalizeCountryInput('  '), null)
  assert.equal(normalizeCountryInput('us'), 'US')
  assert.equal(normalizeCountryInput('United States'), 'US')
  assert.equal(normalizeCountryInput('Atlantis'), undefined)
})

test('suggestions come only from a state or province in the city text', () => {
  assert.deepEqual(suggestRegion('Austin, TX'), { region: 'TX', country: 'US' })
  assert.deepEqual(suggestRegion('Boston MA'), { region: 'MA', country: 'US' })
  assert.deepEqual(suggestRegion('Toronto, ON'), { region: 'ON', country: 'CA' })
  assert.equal(suggestRegion('Boston'), null)
  assert.equal(suggestRegion('Paris'), null)
  assert.equal(suggestRegion('Springfield'), null)
})

test('labels read naturally and are empty when nothing is set', () => {
  assert.equal(regionLabel('MA', 'US'), 'MA, ' + countryName('US'))
  assert.equal(regionLabel(null, 'GB'), countryName('GB'))
  assert.equal(regionLabel(null, null), '')
})

test('the venue directory offers the missing-region review filter', () => {
  assert.ok(VENUE_FILTERS.includes('no_region'))
})
