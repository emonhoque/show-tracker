// WS-J (FT-0202): venue region helpers. Nothing is guessed; only a state or province written in the city text is offered.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { COUNTRIES, normalizeCountryInput, countryInputProblem, suggestRegion, countryName } = await import('../../lib/venue-region.ts')

test('country input: empty clears, names and codes resolve, unknown is rejected', () => {
  assert.equal(normalizeCountryInput('  '), null)
  assert.equal(normalizeCountryInput('us'), 'US')
  assert.equal(normalizeCountryInput('United States'), 'US')
  assert.equal(normalizeCountryInput('Malaysia'), 'MY')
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

test('a country is named from its code, and an unknown or missing code has no name', () => {
  assert.equal(countryName('GB'), 'United Kingdom')
  assert.equal(countryName('XX'), null)
  assert.equal(countryName(null), null)
})

test('every ISO country and territory is there once, and each name finds its own code', () => {
  assert.equal(COUNTRIES.length, 249)
  assert.equal(new Set(COUNTRIES.map(({ code }) => code)).size, 249)
  for (const { code, name } of COUNTRIES) {
    assert.match(code, /^[A-Z]{2}$/)
    assert.equal(normalizeCountryInput(name), code, name)
    assert.equal(normalizeCountryInput(name.normalize('NFD').replace(/[\u0300-\u036f.]/g, '')), code, name)
    assert.equal(countryName(code), name)
  }
  for (const [typed, code] of [['Czech Republic', 'CZ'], ['Türkiye', 'TR'], ['U.S.A.', 'US'], ['curacao', 'CW'], ['Georgia', 'GE'], ['Macau', 'MO']]) assert.equal(normalizeCountryInput(typed), code, typed)
})

test('a code that is also a state or a province is asked for by name; everything else is taken as before', () => {
  for (const code of ['GA', 'ma', 'PA', 'CA', 'DE', 'NL']) assert.match(countryInputProblem(code), /also a state or province/, code)
  assert.match(countryInputProblem('GA'), /for example Gabon\.$/)
  assert.doesNotMatch(countryInputProblem('TX'), /for example/)
  for (const fine of ['', 'US', 'GB', 'fr', 'Gabon', 'Canada']) assert.equal(countryInputProblem(fine), null, fine)
  assert.match(countryInputProblem('Atlantis'), /Choose a country from the list/)
})
