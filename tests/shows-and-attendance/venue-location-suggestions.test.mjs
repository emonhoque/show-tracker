// The Region suggestion of the venue forms (FT-0202, FT-0321): a state or province at the end of the city text, as a code or written out. The
// time zone's suggestion has its own test (venue-zone-suggestion.test.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { suggestVenueRegion, suggestRegion } = await import('../../lib/venue-region.ts')
const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('a state or province written out after a comma is read like its code', () => {
  assert.deepEqual(suggestVenueRegion('Bridgeview, Illinois'), { region: 'IL', country: 'US' })
  assert.deepEqual(suggestVenueRegion('George, washington'), { region: 'WA', country: 'US' })
  assert.deepEqual(suggestVenueRegion('Montréal, Québec'), { region: 'QC', country: 'CA' })
  assert.deepEqual(suggestVenueRegion('London, Ontario'), { region: 'ON', country: 'CA' })
  assert.deepEqual(suggestVenueRegion('Austin, TX'), { region: 'TX', country: 'US' })
  assert.deepEqual(suggestVenueRegion('Austin TX'), { region: 'TX', country: 'US' })
})

test('nothing is guessed from a city alone, from a name that is also a country, or from two small letters', () => {
  for (const city of ['', 'Washington', 'New York', 'Kansas City', 'Bridgeview Illinois', 'Paris, France', 'Springfield, Narnia', 'Springfield,']) assert.equal(suggestVenueRegion(city), null, city)
  assert.equal(suggestVenueRegion('Tbilisi, Georgia'), null, 'Georgia the country is not the state')
  assert.equal(suggestVenueRegion('Berlin, de'), null, 'not Delaware')
})

test('both venue forms use it; files and packages keep the stricter reading', () => {
  for (const form of ['components/EntityDialogs.tsx', 'components/show-editor/VenuePicker.tsx']) {
    assert.match(source(form), /suggestVenueRegion\((?:place\.)?city\)/)
    assert.doesNotMatch(source(form), /\bsuggestRegion\(/)
  }
  assert.doesNotMatch(source('lib/show-import/details.ts'), /suggestVenueRegion/)
  assert.equal(suggestRegion('Bridgeview, Illinois'), null)
})
