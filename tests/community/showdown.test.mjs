// Showdown (FT-0394): the comparison engine (Bradley-Terry strengths with a weak prior, adaptive pairs, suggestions), what is kept between
// visits, and the experiences as the Hall of Fame editor's candidates give them. Pure and synthetic; the database's
// checks are in tests/db/features/showdown-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { ROUND_DEFAULT, nextPair, pairKey, roundOf, standings, suggestions } = await import('../../lib/showdown/engine.ts')
const { ANSWER_LIMIT, freshCategory, nextRound, readCategory, readState, restarted, storedCategory, withAnswer, withoutLast } = await import('../../lib/showdown/state.ts')
const { KEY_PATTERN } = await import('../../lib/showdown/state.ts')
const { poolOf, showdownItem, yearsOf } = await import('../../lib/showdown/items.ts')
const { hallCandidates } = await import('../../lib/hall-of-fame.ts')

const id = (n) => `f3940000-0000-4000-8000-${String(n).padStart(12, '0')}`
const k = (n) => `show:${id(n)}`
const beat = (a, b) => ({ first: k(a), second: k(b), outcome: 'first' })
const tie = (a, b) => ({ first: k(a), second: k(b), outcome: 'tie' })

test('the default round is ten answers, and a round is never a hard limit: another can always follow', () => {
  assert.equal(ROUND_DEFAULT, 10)
  assert.deepEqual(roundOf(13, 10), { answered: 3, length: 10, done: false })
  assert.equal(roundOf(20, 10).done, true)
  const state = nextRound({ ...freshCategory(), answers: Array.from({ length: 10 }, (_, i) => beat(i, i + 1)) })
  assert.equal(roundOf(state.answers.length, state.roundStart, state.roundLength).answered, 0)
})

test('strengths: a consistent order is recovered, no answer gives an item infinite strength, and order of answers does not matter', () => {
  const items = [1, 2, 3, 4].map(k)
  const answers = [beat(1, 2), beat(2, 3), beat(3, 4), beat(1, 3), beat(2, 4), beat(1, 4)]
  const table = standings(items, answers)
  const order = [...table.values()].sort((a, b) => b.strength - a.strength).map((entry) => entry.key)
  assert.deepEqual(order, items)
  assert.ok([...table.values()].every((entry) => Number.isFinite(entry.strength) && entry.strength > 0))
  const shuffled = standings(items, [...answers].reverse())
  for (const key of items) assert.ok(Math.abs(shuffled.get(key).strength - table.get(key).strength) < 1e-6, 'the same answers in another order give the same strengths')
  // One single win is not certainty.
  const one = standings([k(1), k(2)], [beat(1, 2)])
  assert.ok(one.get(k(1)).strength / one.get(k(2)).strength < 4)
})

test('too close to call is half a win to each, and counts as an answer for both', () => {
  const table = standings([k(1), k(2)], [tie(1, 2)])
  assert.ok(Math.abs(table.get(k(1)).strength - table.get(k(2)).strength) < 1e-9)
  assert.deepEqual([table.get(k(1)).ties, table.get(k(1)).answers], [1, 1])
})

test('answers about an item no longer in the history are ignored, never guessed at', () => {
  const table = standings([k(1), k(2)], [beat(1, 2), beat(9, 1), { first: k(1), second: k(1), outcome: 'first' }])
  assert.equal(table.get(k(1)).answers, 1)
  assert.equal(table.has(k(9)), false)
})

test('pairs: the least answered item comes first, an unmet opponent is preferred, and the same pair never comes straight back', () => {
  const items = [1, 2, 3, 4, 5, 6].map(k)
  const answers = []
  const seen = new Set()
  for (let i = 0; i < 15; i++) {
    const pair = nextPair(items, answers, 3)
    assert.ok(pair && pair[0] !== pair[1])
    const key = pairKey(...pair)
    if (answers.length > 0) assert.notEqual(key, pairKey(answers.at(-1).first, answers.at(-1).second))
    assert.ok(!seen.has(key), `pair ${i + 1} is new while unmet pairs remain`)
    seen.add(key)
    answers.push({ first: pair[0], second: pair[1], outcome: 'first' })
  }
  assert.equal(seen.size, 15, 'all fifteen pairs of six items, each once')
  // Then a pair comes back, but never the one just answered.
  const again = nextPair(items, answers, 3)
  assert.notEqual(pairKey(...again), pairKey(answers.at(-1).first, answers.at(-1).second))
})

test('pairs: deterministic for a seed, and fewer than two items give none', () => {
  const items = [1, 2, 3, 4, 5].map(k)
  assert.deepEqual(nextPair(items, [], 7), nextPair(items, [], 7))
  assert.equal(nextPair([k(1)], []), null)
  assert.equal(nextPair([], []), null)
  // Two items keep being offered (the pair returns once nothing else is left).
  assert.ok(nextPair([k(1), k(2)], [beat(1, 2), beat(2, 1)]))
})

test('pairs over a large history stay fast and spread over many items', () => {
  const items = Array.from({ length: 400 }, (_, i) => k(i))
  const answers = []
  const started = performance.now()
  for (let i = 0; i < 10; i++) {
    const [a, b] = nextPair(items, answers, 1)
    answers.push({ first: a, second: b, outcome: i % 3 === 0 ? 'tie' : 'first' })
  }
  assert.ok(performance.now() - started < 2000, 'ten pairs among 400 experiences in well under two seconds')
  // Not twenty: then nothing would be answered twice, and the round could suggest nothing (the next test).
  assert.ok(new Set(answers.flatMap((a) => [a.first, a.second])).size >= 10, 'a round of ten meets at least ten different experiences')
})

test('one round of ten answers gives suggestions, however long the history is and however the member answers', () => {
  const played = (size, seed, choose) => {
    const items = Array.from({ length: size }, (_, i) => `show:${String(i).padStart(4, '0')}`), answers = []
    while (answers.length < ROUND_DEFAULT) { const [first, second] = nextPair(items, answers, seed); answers.push({ first, second, outcome: choose(first, second, answers.length) }) }
    return { answers, suggested: suggestions(items, answers) }
  }
  const ways = { 'the one liked more': (a, b) => (a < b ? 'first' : 'second'), 'always the left one': () => 'first', 'left and right in turn': (a, b, n) => (n % 2 ? 'second' : 'first'), 'too close to call': () => 'tie' }
  for (const size of [6, 21, 60, 400]) for (const seed of [0, 1, 7]) for (const [way, choose] of Object.entries(ways)) {
    const { answers, suggested } = played(size, seed, choose)
    assert.equal(suggested.length, 3, `${size} items, ${way}`)
    assert.equal(new Set(answers.map(({ first, second }) => pairKey(first, second))).size, ROUND_DEFAULT, `${size} items, ${way}: no pair twice`)
  }
  // With consistent answers the first suggestion was chosen every time it was shown, more than twice.
  const { suggested: [best] } = played(60, 3, ways['the one liked more'])
  assert.ok(best.losses === 0 && best.wins > 2, JSON.stringify(best))
})

test('suggestions: at most three, only with enough answers and something in their favour, strongest first', () => {
  const items = [1, 2, 3, 4, 5].map(k)
  assert.deepEqual(suggestions(items, []), [])
  const answers = [beat(1, 2), beat(1, 3), beat(2, 3), beat(2, 4), beat(3, 4), beat(5, 4), beat(4, 5)]
  const suggested = suggestions(items, answers)
  assert.ok(suggested.length <= 3)
  assert.equal(suggested[0].key, k(1))
  assert.deepEqual(suggested.map((entry) => entry.place), suggested.map((_, i) => i + 1))
  assert.ok(suggested.every((entry) => entry.answers >= 2 && entry.wins + entry.ties > 0))
  assert.ok(!suggestions(items, [beat(1, 2)]).length, 'one answer is not enough to suggest anything')
})

test('kept between visits: compact, bounded, and an unreadable answer is dropped rather than trusted', () => {
  let state = freshCategory(5, 2025)
  for (let i = 0; i < ANSWER_LIMIT + 10; i++) state = withAnswer(state, beat(i, i + 1))
  assert.equal(state.answers.length, ANSWER_LIMIT)
  assert.equal(state.answers[0].first, k(10), 'the oldest give way')
  const stored = storedCategory(state)
  assert.deepEqual(Object.keys(stored).sort(), ['a', 'l', 'p', 'r', 's'])
  assert.deepEqual(stored.a[0], [k(10), k(11), 'f'])
  assert.deepEqual(readCategory(stored), state)
  assert.deepEqual(readCategory({ a: [[k(1), k(2), 'f'], ['artist:x', k(2), 'f'], [k(1), k(1), 't'], [k(1), k(2), 'z']], r: 0, l: 10, s: 1, p: 'all' }).answers, [beat(1, 2)])
  assert.equal(readCategory(null), null)
  assert.deepEqual(readState({ concerts: stored, songs: stored }), { concerts: state })
})

test('Undo takes back only this round\'s last answer; starting again forgets everything and changes the seed', () => {
  const state = nextRound({ ...freshCategory(), answers: [beat(1, 2)] })
  assert.deepEqual(withoutLast(state), state, 'nothing of an earlier round')
  const answered = withAnswer(state, beat(2, 3))
  assert.deepEqual(withoutLast(answered).answers, [beat(1, 2)])
  const fresh = restarted({ ...answered, pool: 2025 })
  assert.deepEqual([fresh.answers, fresh.seed, fresh.pool], [[], answered.seed + 1, 2025])
})

// The member's history, as the reader passes it.
const FEST = id(900)
const show = (n, day, over = {}) => ({ id: id(n), slug: null, title: `Show ${n}`, date_time: `${day}T20:00:00-04:00`, venue: 'Hall', city: 'Boston', poster_url: `https://dorosdstv5ifoevu.public.blob.vercel-storage.com/p${n}.jpg`, series_id: null, lineup: [], ...over })
const entry = (n, slot, name, over = {}) => ({ id: id(n), slot, billed_name: name, artist_id: null, billing: 'Headliner', set_tag: null, b2b_group: null, ...over })
const history = [
  show(1, '2025-03-01', { lineup: [entry(11, 0, 'Alpha', { b2b_group: 1, artist_id: id(501) }), entry(12, 1, 'Beta', { b2b_group: 1 }), entry(13, 2, 'Gamma', { set_tag: 'Detox' })] }),
  show(2, '2026-05-01', { lineup: [entry(21, 0, 'Delta')] }),
  show(3, '2026-08-14', { series_id: FEST }), show(4, '2026-08-15', { series_id: FEST }),
]
const series = new Map([[FEST, { id: FEST, slug: null, name: 'Synthetic Fest', artwork_url: null, type: 'festival', days: history.slice(2).map((s) => ({ id: s.id, date_time: s.date_time })).concat({ id: id(5), date_time: '2026-08-16T20:00:00-04:00' }) }]])

const itemsOf = (shows, art) => {
  const candidates = hallCandidates(shows, series, art)
  return { concerts: candidates.concerts.map(showdownItem), sets: candidates.sets.map(showdownItem), festivals: candidates.festivals.map(showdownItem) }
}

test('experiences: each category on its own, newest first, sets as performances with their artists\' pictures, editions once', () => {
  const items = itemsOf(history, new Map([[id(501), 'https://i.scdn.co/image/alpha']]))
  assert.deepEqual(items.concerts.map((item) => item.key), [k(4), k(3), k(2), k(1)])
  assert.deepEqual(items.sets.map((item) => item.title), ['Delta', 'Alpha b2b Beta', 'Gamma (Detox)'])
  assert.deepEqual(items.sets[1].entry.faces, ['https://i.scdn.co/image/alpha', null], 'every artist of the set has a place, also one without a picture')
  assert.deepEqual(items.sets[2].entry.faces, [null])
  assert.ok(items.sets.every((item) => item.art === null), 'a set is drawn from its artists, not from one address')
  assert.equal(items.festivals.length, 1)
  assert.equal(items.festivals[0].key, `festival:${FEST}:${id(3)}`)
  assert.match(items.festivals[0].title, /Synthetic Fest 2026/)
  assert.match(items.festivals[0].detail, /2 of 3 days/)
  for (const item of Object.values(items).flat()) assert.match(item.key, KEY_PATTERN, 'a key the database accepts')
})

test('a set is named by its whole performance: with another partner it is another experience, and the answers about it are not used', () => {
  const [, b2b] = itemsOf(history).sets
  assert.equal(b2b.key, `set:${id(1)}:${id(11)}+${id(12)}`)
  const alone = itemsOf([{ ...history[0], lineup: [entry(11, 0, 'Alpha'), entry(12, 1, 'Beta')] }]).sets
  assert.ok(!alone.some((item) => item.key === b2b.key))
})

test('experiences follow the member\'s artist selection, and a round can be about one year', () => {
  assert.deepEqual(itemsOf([{ ...history[0], selected: new Set([id(13)]) }]).sets.map((item) => item.title), ['Gamma (Detox)'])
  const items = itemsOf(history)
  assert.deepEqual(yearsOf(items.concerts), [2026, 2025])
  assert.deepEqual(poolOf(items.concerts, 2025).map((item) => item.key), [k(1)])
  assert.equal(poolOf(items.concerts, 'all').length, 4)
})
