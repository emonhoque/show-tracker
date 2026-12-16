// DR-233: city names may carry Latin accents. The rest of the rule (length, punctuation, no digits) is unchanged.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { validateCity } = await import('../../lib/validation.ts')

test('accented and ordinary city names are accepted', () => {
  for (const city of ['Boston', 'Montréal', 'São Paulo', 'Zürich', 'Łódź', 'Ålesund', 'Coeur d\'Alene', 'St. Louis', 'Winston-Salem, NC']) {
    assert.deepEqual(validateCity(city), { isValid: true, sanitizedValue: city }, city)
  }
})

test('a name typed with combining marks is stored composed', () => {
  assert.deepEqual(validateCity('Montréal'), { isValid: true, sanitizedValue: 'Montréal' })
})

test('digits, symbols and other scripts are still refused', () => {
  for (const city of ['Area 51', 'Boston!', 'A&M', 'Boston_', '東京', 'Москва']) assert.equal(validateCity(city).isValid, false, city)
})

test('the length limits are unchanged and count composed characters', () => {
  assert.equal(validateCity('é').isValid, false)
  assert.equal(validateCity('é'.repeat(50)).isValid, true)
  assert.equal(validateCity('é'.repeat(51)).isValid, false)
})
