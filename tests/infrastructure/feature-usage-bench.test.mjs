// The Feature Usage benchmark judges ways of counting by an independent count and by paired differences. Both are checked here on small invented rows;
// nothing is measured and no database is opened.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SCENARIOS, expected, surprise, wrong } from '../../scripts/perf/feature-usage/check.mjs'
import { cleanEnv } from '../../scripts/perf/feature-usage/cluster.mjs'
import { KEPT, SOURCES } from '../../scripts/perf/feature-usage/sources.mjs'
import { change, quantile } from '../../scripts/perf/feature-usage/stats.mjs'

const NOW = Date.UTC(2026, 11, 31) / 1000, DAY = 86400
const parts = SOURCES.flatMap((source) => source.parts.map(() => source.key))
const row = (key, user, at, { show = null, value = null, raw = null } = {}) => [parts.indexOf(key), user, at, show, value, raw]
const base = [['now', NOW], ['member', 'a', null, null], ['member', 'b', null, { merch: false, goals: true }], ['member', 'gone', null, null], ['member', 'locked', NOW + DAY, null], ['member', 'free again', NOW - DAY, null],
  ['out', 'gone'], ['show', 'past', NOW - DAY, false], ['show', 'coming', NOW + DAY, false], ['show', 'binned', NOW - DAY, true]]

test('the independent count leaves out who and what does not count', () => {
  const { figures, audience } = expected([...base, row('merch', 'a', NOW - DAY), row('merch', 'a', NOW - 40 * DAY), row('merch', 'b', NOW - DAY, { show: 'binned' }), row('merch', 'gone', NOW), row('merch', 'locked', NOW), row('merch', 'free again', NOW - 400 * DAY)])
  assert.deepEqual(figures.merch, { members: 2, records: 3, months: { '2026-12': 1, '2026-11': 1, '2025-11': 1 }, recent: { 30: [1, 1], 90: [1, 2], 365: [1, 2] } })
  assert.deepEqual(audience, { members: 3, hidden: { merch: 1 }, dreams: 0 })
})

test('attended is a Going answer to a show that is over; choices without a date have no course', () => {
  const answer = (show, value) => row('attended', 'a', NOW, { show, value })
  const { figures } = expected([...base, answer('past', 'going'), answer('coming', 'going'), answer('past', 'maybe'), row('top_picks', 'a', null, { raw: { concerts: [1, 2], artists: [3] } }), row('top_picks', 'b', null, { raw: {} })])
  assert.equal(figures.attended.records, 1)
  assert.deepEqual(figures.top_picks, { members: 1, records: 3, months: {}, recent: null })
})

test('a wrong figure is named, and an option is asked only what it can answer', () => {
  const want = expected([...base, row('goals', 'a', NOW)])
  const answer = (keys, change = {}) => ({ audience: { members: want.audience.members, hidden: want.audience.hidden, features: { dream_festivals: { may: 0 } } }, figures: { ...Object.fromEntries(keys.map(({ key }) => [key, want.figures[key]])), ...change } })
  assert.deepEqual(wrong('now', answer(SOURCES), want), [])
  assert.deepEqual(wrong('totals', answer(KEPT), want), [], 'kept totals are not asked for what time changes')
  assert.deepEqual(wrong('now', answer(SOURCES, { goals: { ...want.figures.goals, members: 2 } }), want), ['goals'])
})

test('a known drift is expected, a new one and a vanished one are reported', () => {
  const known = { name: 'x', drifts: ['totals'] }
  assert.deepEqual(surprise(known, { now: [], totals: ['merch'] }), [])
  assert.match(surprise(known, { now: ['merch'], totals: ['merch'] }).join(), /now is wrong in merch/)
  assert.match(surprise(known, { now: [], totals: [] }).join(), /totals was expected to drift/)
  assert.ok(SCENARIOS.every(({ drifts, why }) => !drifts || (why && !drifts.includes('now') && !drifts.includes('hybrid'))))
})

test('a difference comes with its spread, and the same results give the same report', () => {
  assert.equal(quantile([4, 1, 3, 2], 0.5), 2.5)
  const got = change([10, 10, 10, 10], [11, 11, 11, 11])
  assert.ok(Math.abs(got.percent - 10) < 1e-9 && Math.abs(got.low - 10) < 1e-9 && Math.abs(got.high - 10) < 1e-9)
  assert.deepEqual(change([10, 12, 9, 11, 10], [12, 11, 10, 13, 9]), change([10, 12, 9, 11, 10], [12, 11, 10, 13, 9]))
})

test('no address or key of a hosted project reaches the throwaway server', () => {
  const env = { PATH: '/bin', PG_BIN: '/pg', PGHOST: 'h', PGPASSWORD: 'p', DATABASE_URL: 'u', POSTGRES_URL: 'u', SUPABASE_URL: 'u', NEXT_PUBLIC_SUPABASE_URL: 'u', SUPABASE_SECRET_KEY: 'k', BLOB_READ_WRITE_TOKEN: 't', VERCEL_ENV: 'production' }
  assert.deepEqual(cleanEnv(env), { PATH: '/bin', PG_BIN: '/pg' })
})
