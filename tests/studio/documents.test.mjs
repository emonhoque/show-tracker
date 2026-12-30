// Studio: what a server would accept as a stub or a festival, and how large such a document can become.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { readFestival, readStub } = await import('../../lib/studio/check.ts')
const { addAct, FESTIVAL_LIMITS, newFestival } = await import('../../lib/studio/festival.ts')

const stub = { format: 1, design: 'club', color: 3, note: 'Row C', printed: ['#111111', '#eeeeee', '#ff0000', '#222222'] }
test('a stub holds a design, a colour set, one line and the colors it was printed in, and nothing else', () => {
  assert.deepEqual(readStub({ ...stub, price: 20, barcode: '123' }), stub)
  for (const wrong of [null, [], 'x', {}, { ...stub, format: 2 }, { ...stub, design: 'admit' }, { ...stub, color: 4 }, { ...stub, color: 1.5 }, { ...stub, note: 'x'.repeat(61) }, { ...stub, note: 'two\nlines' }, { ...stub, note: 'a\u202eb' }, { ...stub, note: 5 },
    { ...stub, printed: undefined }, { ...stub, printed: stub.printed.slice(1) }, { ...stub, printed: ['red', ...stub.printed.slice(1)] }, { ...stub, printed: ['#FFFFFF', ...stub.printed.slice(1)] }]) assert.equal(readStub(wrong), null)
})

test('a festival holds a name, a poster and its artists, the same one as often as the member likes', () => {
  const good = { ...addAct(addAct(newFestival(), { name: 'Fen', spotify: 'a'.repeat(22) }, 0), { name: '宇多田ヒカル' }, 0), name: 'Small Hours' }
  assert.deepEqual(readFestival({ ...good, attended: true }), good)
  for (const more of [{ location: 'Testville' }, { location: '宇'.repeat(60), locationAt: 'bottom' }, { locationAt: 'top' }]) assert.deepEqual(readFestival({ ...good, ...more }), { ...good, ...more })
  const [first] = good.acts, [fen] = first.artists, put = (more) => ({ ...good, acts: [{ ...first, ...more }] }), pair = put({ artists: [fen, { name: 'Umber' }], label: 'Sunrise Set' }), often = { ...good, acts: Array.from({ length: 100 }, (_, i) => ({ ...first, id: i + 1, tier: i % 3 })) }
  assert.deepEqual(readFestival(JSON.parse(JSON.stringify(often))), often)
  assert.equal(readFestival({ ...good, acts: Array.from({ length: FESTIVAL_LIMITS.acts + 1 }, (_, i) => ({ ...first, id: i + 1 })) }), null)
  for (const wrong of [undefined, { ...good, days: 0 }, { ...good, days: 5 }, { ...good, order: 'size' }, { ...good, design: '../x' }, { ...good, name: 'x'.repeat(41) }, { ...good, acts: {} }, { ...good, acts: [first, { ...first, tier: 2 }] }, { ...good, acts: [{ ...first, id: 0 }] }, { ...good, acts: [{ ...first, id: 121 }] }, { ...good, acts: [{ ...first, id: undefined }] },
    put({ artists: [{ ...fen, name: ' ' }] }), put({ tier: 3 }), put({ artists: [{ ...fen, spotify: 'javascript:' }] }), put({ artists: [{ ...fen, artist: '1' }] }), put({ artists: [] }), put({ artists: undefined }), put({ artists: 'Fen' }), put({ artists: Array(9).fill(fen) }), put({ artists: [fen, null] }),
    put({ label: '' }), put({ label: ' ' }), put({ label: 'x'.repeat(41) }), put({ label: 'two\nlines' }), put({ label: 5 }), { ...good, acts: [null] },
    ...['', '  ', 'x'.repeat(61), 'two\nlines', 'a\u202eb', 5, null].map((location) => ({ ...good, location })), ...['middle', '', null, 1].map((locationAt) => ({ ...good, locationAt }))]) assert.equal(readFestival(wrong), null, JSON.stringify(wrong)?.slice(0, 300))
  assert.deepEqual(readFestival(JSON.parse(JSON.stringify({ ...pair, acts: [{ ...pair.acts[0], venue: 'x' }] }))), pair)
})

test('the largest festival, 120 sets with 240 long names of three-byte letters and as many labels as sets, stays below 95 KB, and a usual one below 5 KB', () => {
  const acts = Array.from({ length: FESTIVAL_LIMITS.acts }, (_, i) => ({ id: i + 1, artists: [0, 1].map((n) => ({ name: `${i}.${n}`.padEnd(FESTIVAL_LIMITS.artist, '宇'), artist: crypto.randomUUID(), spotify: 'a'.repeat(22) })), label: '宇'.repeat(FESTIVAL_LIMITS.label), tier: 2, day: 3 }))
  const size = (acts) => Buffer.byteLength(JSON.stringify(readFestival({ ...newFestival(), acts })))
  assert.ok(size(acts) < 95_000, String(size(acts)))
  assert.ok(size(acts.slice(0, 30).map(({ artists: [one], id }) => ({ id, artists: [{ ...one, name: `Example Artist ${id}` }], tier: 2, day: 0 }))) < 5000)
  assert.equal(readFestival({ ...newFestival(), acts: acts.map((act) => ({ ...act, artists: [...act.artists, act.artists[0]] })) }), null)
})
