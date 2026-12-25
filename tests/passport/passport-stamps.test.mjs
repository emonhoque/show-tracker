// FT-0202: a Passport stamp's look, city code and lettering come from code alone, are the same everywhere and always hold their text. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { assignStamps, stampSpec, STAMP_SHAPES, STAMP_INKS, STAMP_OUTLINES } = await import('../../lib/passport-stamps.ts')
const { cityCode, NO_CITY_CODE } = await import('../../lib/passport-codes.ts')
const { layoutName, layoutArc, plainName, SMALLEST_NAME } = await import('../../lib/passport-lettering.ts')
const { cityPrints, PRINT_FIELDS } = await import('../../lib/passport-print.ts')
const keys = (n, from = 'venue') => Array.from({ length: n }, (_, i) => `${from}:${i}`)

test('a stamp depends on the venue\'s permanent key only, and this key keeps the look it has always had', () => {
  assert.deepEqual(stampSpec('venue:1'), stampSpec('venue:1'))
  const { shape, ink, rotation } = stampSpec('venue:example')
  assert.ok(STAMP_SHAPES.includes(shape) && STAMP_INKS.includes(ink))
  assert.ok(Math.abs(rotation) >= 2.5 && Math.abs(rotation) <= 9.5)
  const shapes = new Set(keys(200).map((key) => stampSpec(key).shape))
  assert.equal(shapes.size, STAMP_SHAPES.length, 'every shape is used')
})

test('no shape repeats on a page or the one facing it, and no ink repeats on a page', () => {
  for (const set of ['a', 'b', 'c', 'd']) {
    const specs = assignStamps(keys(40, set), 4)
    for (let i = 0; i < specs.length; i += 4) {
      assert.equal(new Set(specs.slice(i, i + 4).map((spec) => spec.ink.id)).size, 4)
      assert.equal(new Set(specs.slice(i, i + 8).map((spec) => spec.shape)).size, Math.min(8, specs.length - i))
    }
  }
})

test('a new venue at the end never changes the stamps before it', () => {
  assert.deepEqual(assignStamps(keys(9), 4).slice(0, 8), assignStamps(keys(8), 4))
})

test('every outline stays inside the square a stamp is drawn in', () => {
  for (const [shape, points] of Object.entries(STAMP_OUTLINES)) for (const [x, y] of points) assert.ok(Math.abs(x) <= 96 && Math.abs(y) <= 96, `${shape} ${x} ${y}`)
})

test('city codes: known cities, one word, several words, accents, other scripts, nothing at all', () => {
  const cases = [
    ['Boston', 'US', 'BOS'], ['New York', 'US', 'NYC'], ['London', 'GB', 'LDN'], ['Montréal', 'CA', 'MTL'], ['Toronto', 'CA', 'TOR'], ['Philadelphia', 'US', 'PHL'], ['Chicago', 'US', 'CHI'], ['Los Angeles', 'US', 'LAX'],
    ['London', 'CA', 'LON'], ['San Diego', 'US', 'SDI'], ['Salt Lake City', 'US', 'SLC'], ['Łódź', 'PL', 'LOD'], ["Coeur d'Alene", 'US', 'CDA'], ['東京', 'JP', '東京'], ['Москва', null, 'МОС'],
    ['X', null, 'X'], ['', 'JP', 'JP'], [null, null, NO_CITY_CODE], ['!!!', null, NO_CITY_CODE], ['<img src=x onerror=alert(1)>', null, 'ISX'], ['constructor', null, 'CON'],
  ]
  for (const [city, country, code] of cases) assert.equal(cityCode(city, country), code, `${city} ${country}`)
})

// Every letter half as wide as it is high; Chinese and Japanese characters twice that.
const measure = (text) => Array.from(text).reduce((sum, letter) => sum + (/[\u3000-\u9fff]/.test(letter) ? 1 : 0.5), 0)
const room = { first: 110, last: 110, max: 27, maxOne: 25, height: 50 }

test('a name always fits its room, on at most three lines, and is never drawn too small to read', () => {
  const names = ['X', 'Harbor Hall', "O'BRIEN & SONS", '9:30 CLUB', 'THE EXTRAORDINARILY LONG NAMED MUNICIPAL AUDITORIUM AND CIVIC CONCERT HALL', 'LLANFAIRPWLLGWYNGYLLGOGERYCHWYRNDROBWLLLLANTYSILIOGOGOGOCH', '日本武道館', 'ブルーノート東京ライブハウスグランドホール', '"><b>', 'A'.repeat(400), 'word '.repeat(80).trim()]
  for (const name of names) {
    const { size, lines } = layoutName(plainName(name), measure, room)
    assert.ok(size >= SMALLEST_NAME && lines.length >= 1 && lines.length <= 3 && lines.every(Boolean), name)
    for (const line of lines) assert.ok(measure(line) * size <= 110.5, `${name}: ${line}`)
  }
})

test('names keep their words together: no line begins with "&", and a short Japanese name is not cut after one character', () => {
  assert.equal(layoutName("O'BRIEN & SONS", measure, room).lines.some((line) => line === '&' ), false)
  assert.notEqual(layoutName('日本武道館', measure, room).lines[0], '日')
})

test('text on a curve is shortened with an ellipsis only when it cannot fit; blank and control characters never empty a name', () => {
  assert.deepEqual(layoutArc('HALL', measure, 100, 17), { size: 17, text: 'HALL' })
  const long = layoutArc('A'.repeat(100), measure, 100, 17)
  assert.ok(long.text.endsWith('…') && measure(long.text) * long.size <= 100)
  assert.equal(plainName(' \u202e\n '), 'Unnamed venue')
})

test('a city never carries the print or tint of the city before it', () => {
  const prints = cityPrints(keys(60, 'city'))
  prints.forEach((print, i) => {
    assert.ok(PRINT_FIELDS.includes(print.field))
    if (i) assert.ok(print.field !== prints[i - 1].field && print.tint !== prints[i - 1].tint)
  })
})
