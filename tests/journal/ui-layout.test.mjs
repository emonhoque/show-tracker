// Journal: the document of a journal card and its limits. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { cardLayoutSchema, layoutBytes, photoIdsOf, textOf, LIMITS } = await import('../../lib/journal/layout.ts')
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const photo = (n, more = {}) => ({ id: `p${n}`, kind: 'photo', x: 540, y: 675, w: 400, h: 400, rot: 0, photo: uuid(n), zoom: 1, px: 0.5, py: 0.5, ...more })
const text = (t, more = {}) => ({ id: 'words', kind: 'text', x: 540, y: 200, w: 900, h: 100, rot: 0, runs: [{ t }], font: 'clean', ...more })
const card = (pieces, more = {}) => ({ format: 1, design: 'gallery', colors: ['#ffffff', '#111111', '#e8452c', '#d9d6cd'], pieces, ...more })
const accepts = (layout) => cardLayoutSchema.safeParse(layout).success

test('a card names each of its photos once, and a place without a photo names none', () => {
  assert.deepEqual(photoIdsOf(card([photo(1), photo(2), photo(1, { id: 'again' }), photo(3, { photo: null })])), [uuid(1), uuid(2)])
})

test('a card holds twelve photos and not more', () => {
  const many = (n) => card(Array.from({ length: n }, (_, i) => photo(i)))
  assert.equal(accepts(many(LIMITS.photos)), true)
  assert.equal(accepts(many(LIMITS.photos + 1)), false)
})

test('a layout may be 64 KB as it is stored, in bytes and not in letters', () => {
  const filled = (letter) => card(Array.from({ length: 7 }, (_, i) => text(letter.repeat(5000), { id: `t${i}` })))
  assert.ok(layoutBytes(filled('a')) < LIMITS.layoutBytes)
  assert.equal(accepts(filled('a')), true)
  assert.ok(layoutBytes(filled('é')) > LIMITS.layoutBytes)
  assert.equal(accepts(filled('é')), false)
})

test('what cannot be drawn is refused, what this version does not know is left out', () => {
  assert.equal(accepts(card([photo(1, { photo: 'https://example.test/a.jpg' })])), false, 'a photo is a number, never an address')
  assert.equal(accepts(card([photo(1, { x: Infinity })])), false)
  assert.equal(accepts(card([text('a', { color: 'url(x)' })])), false)
  assert.equal(accepts(card([photo(1), photo(1)])), false, 'two pieces with one number')
  assert.equal(accepts(card([], { format: 2 })), false)
  assert.deepEqual(cardLayoutSchema.parse(card([text('a', { member: 'x' })], { extra: 1 })), card([text('a')]))
})

test('the words of a card can be read out without the hints of its empty places', () => {
  assert.deepEqual(textOf(card([photo(1), text('Dec 4\n2026'), text('', { hint: 'A few words' })])), ['Dec 4 2026'])
})
