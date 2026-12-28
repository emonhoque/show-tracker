// Studio: what a server would accept as a stub or a festival, and how large such a document can become.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { readFestival, readStub } = await import('../../lib/studio/check.ts')
const { addAct, FESTIVAL_LIMITS, newFestival } = await import('../../lib/studio/festival.ts')
const { cellsOf } = await import('../../lib/studio/wall.ts')

const stub = { format: 1, design: 'club', color: 3, note: 'Row C', printed: ['#111111', '#eeeeee', '#ff0000', '#222222'] }
test('a stub holds a design, a colour set, one line and the colors it was printed in, and nothing else', () => {
  assert.deepEqual(readStub({ ...stub, price: 20, barcode: '123' }), stub)
  for (const wrong of [null, [], 'x', {}, { ...stub, format: 2 }, { ...stub, design: 'admit' }, { ...stub, color: 4 }, { ...stub, color: 1.5 }, { ...stub, note: 'x'.repeat(61) }, { ...stub, note: 'two\nlines' }, { ...stub, note: 'a\u202eb' }, { ...stub, note: 5 },
    { ...stub, printed: undefined }, { ...stub, printed: stub.printed.slice(1) }, { ...stub, printed: ['red', ...stub.printed.slice(1)] }, { ...stub, printed: ['#FFFFFF', ...stub.printed.slice(1)] }]) assert.equal(readStub(wrong), null)
})

test('a festival holds a name, a poster and its artists, each once', () => {
  const good = { ...addAct(addAct(newFestival(), { name: 'Fen', spotify: 'a'.repeat(22) }, 0), { name: '宇多田ヒカル' }, 0), name: 'Small Hours' }
  assert.deepEqual(readFestival({ ...good, attended: true }), good)
  const [first] = good.acts
  for (const wrong of [undefined, { ...good, days: 0 }, { ...good, days: 5 }, { ...good, order: 'size' }, { ...good, design: '../x' }, { ...good, name: 'x'.repeat(41) }, { ...good, acts: {} }, { ...good, acts: [first, { ...first, name: ' FEN ' }] },
    { ...good, acts: [{ ...first, name: ' ' }] }, { ...good, acts: [{ ...first, tier: 3 }] }, { ...good, acts: [{ ...first, spotify: 'javascript:' }] }, { ...good, acts: [{ ...first, artist: '1' }] }, { ...good, acts: [null] }]) assert.equal(readFestival(wrong), null)
})

test('the largest festival, 120 long names of three-byte letters, stays below 38 KB, and a usual one below 5 KB', () => {
  const acts = Array.from({ length: FESTIVAL_LIMITS.acts }, (_, i) => ({ name: `${i}`.padEnd(FESTIVAL_LIMITS.artist, '宇'), tier: 2, day: 3, artist: crypto.randomUUID(), spotify: 'a'.repeat(22) }))
  const size = (acts) => Buffer.byteLength(JSON.stringify(readFestival({ ...newFestival(), acts })))
  assert.ok(size(acts) < 38_000, String(size(acts)))
  assert.ok(size(acts.slice(0, 30).map((act, i) => ({ ...act, name: `Example Artist ${i}` }))) < 5000)
})

test('on the wall, stubs without a card share a place in threes and never pass a card or a festival', () => {
  const night = (id, card) => ({ kind: 'night', key: id, day: '', card: card ? { id } : null, stub: { id } }), cells = cellsOf([night('a'), night('b'), night('c'), night('d'), night('e', true), night('f'), { kind: 'festival', key: 'g' }, night('h')])
  assert.deepEqual(cells.map((cell) => (cell.kind === 'stubs' ? cell.stubs.map(({ id }) => id).join('') : cell.key)), ['abc', 'd', 'e', 'f', 'g', 'h'])
})
