// FT-0202: a Passport stamp's look, city code and lettering come from code alone, are the same everywhere and always hold their text. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { stampDesign, stampSpec, stampSpecs, STAMP_DESIGNS } = await import('../../lib/passport-stamps.ts')
const { loadStampArt, stampArt, stampOutline } = await import('../../components/passport/stamp-designs.ts')
const { cityCode, NO_CITY_CODE } = await import('../../lib/passport-codes.ts')
const { layoutName, layoutArc, plainName, SMALLEST_NAME } = await import('../../lib/passport-lettering.ts')
const { cityPrints, PRINT_FIELDS } = await import('../../lib/passport-print.ts')
const keys = (n, from = 'venue') => Array.from({ length: n }, (_, i) => `${from}:${i}`)

test('there are 102 designs, each with its own number, title and drawing', async () => {
  const ids = STAMP_DESIGNS.map(({ id }) => id)
  assert.deepEqual([STAMP_DESIGNS.length, new Set(ids).size, new Set(STAMP_DESIGNS.map(({ title }) => title)).size], [102, 102, 102])
  await loadStampArt(ids)
  for (const id of ids) {
    const art = stampArt(id)
    assert.ok(art && art.ops.length > 0, `${id} has a drawing`)
    assert.match(stampOutline(art), /^M/, `${id} has a form for its outline`)
    assert.ok(art.ops.some((op) => op.k === 'n' || ('v' in op && op.v.includes('{name}'))), `${id} prints the venue's name`)
    assert.equal(art.ops.filter((op) => op.k === '(' || op.k === '[').length, art.ops.filter((op) => op.k === ')').length, `${id} closes what it opens`)
    for (const op of art.ops) if ('v' in op) for (const [, word] of op.v.matchAll(/\{(\w+)\}/g)) assert.ok(['name', 'city', 'code', 'date', 'day', 'dom', 'mon', 'month', 'year', 'yy'].includes(word), `${id}: {${word}}`)
  }
  const files = Array.from({ length: 8 }, (_, n) => JSON.parse(readFileSync(new URL(`../../components/passport/designs/${n}.json`, import.meta.url), 'utf8')))
  assert.deepEqual(files.flatMap((file) => Object.keys(file)).map(Number).sort((a, b) => a - b), [...ids].sort((a, b) => a - b), 'no drawing without a row')
})

test('a design stays inside the square a stamp is drawn in, turns a little, and its ink is dark enough for the paper', () => {
  const channel = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  const light = (hex) => [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255)).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
  for (const { id, ink, rotation, box } of STAMP_DESIGNS) {
    assert.ok(box.every((side) => Math.abs(side) <= 96) && box[0] < box[2] && box[1] < box[3], `${id} ${box}`)
    assert.ok(Math.abs(rotation) <= 9, `${id} turns ${rotation}`)
    for (const paper of ['#f2eddf', '#cfc5b0']) assert.ok((light(paper) + 0.05) / (light(ink) + 0.05) >= 4.5, `${id} ${ink} on ${paper}`)
  }
})

test('a stored design is used as it is; its wear and place depend on the venue alone', () => {
  assert.deepEqual(stampSpec('venue:1', 112), stampSpec('venue:1', 112))
  assert.equal(stampSpec('venue:1', 112).design, 112)
  assert.notEqual(stampSpec('venue:1', 112).seed, stampSpec('venue:2', 112).seed)
  for (const unknown of [null, undefined, 0, 7, 999]) assert.ok(stampDesign(stampSpec('venue:1', unknown).design), 'a missing or unknown number still gives a stamp')
})

test('a venue that is only written on a show gets a design of its own, and never one a venue record has', () => {
  const stored = STAMP_DESIGNS.slice(0, 90).map(({ id }, n) => ({ key: `venue:${n}`, design: id }))
  const written = keys(12, 'text').map((key) => ({ key }))
  const specs = stampSpecs([...written, ...stored])
  for (const { key, design } of stored) assert.equal(specs.get(key).design, design)
  assert.equal(new Set([...specs.values()].map(({ design }) => design)).size, 102)
  assert.equal(stampSpecs(keys(130, 'text').map((key) => ({ key }))).size, 130, 'more venues than designs still all have one')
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
