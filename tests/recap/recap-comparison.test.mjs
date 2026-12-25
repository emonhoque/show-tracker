// FT-0197: the year-over-year line. Pure wording, the same-stretch date, and where the comparison may appear. Synthetic only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { describeDelta } = await import('../../lib/recap-comparison.ts')
const { sameMomentInYear } = await import('../../lib/recap-comparison.server.ts')
const prior = (over = {}) => ({ year: 2025, partial: false, shows: 8, artists: 20, venues: 5, perMonth: 0.67, ...over })

test('wording: plus, minus, same, and "so far" for a year still running; no colour or arrow', () => {
  assert.equal(describeDelta(11, prior(), 'shows'), '+3 vs 2025')
  assert.equal(describeDelta(5, prior(), 'shows'), '\u22123 vs 2025')
  assert.equal(describeDelta(8, prior(), 'shows'), 'same as 2025')
  assert.equal(describeDelta(11, prior({ partial: true }), 'shows'), '+3 vs 2025 so far')
  assert.equal(describeDelta(8, prior({ partial: true }), 'shows'), 'same as 2025 so far')
  assert.doesNotMatch(describeDelta(11, prior(), 'shows'), /[\u2191\u2193\u25B2\u25BC]/)
})

test('per month compares to one decimal, so rounding noise is "same"', () => {
  assert.equal(describeDelta(0.9, prior({ perMonth: 0.67 }), 'perMonth'), '+0.2 vs 2025')
  assert.equal(describeDelta(0.7, prior({ perMonth: 0.67 }), 'perMonth'), 'same as 2025')
  assert.equal(describeDelta(0.5, prior({ perMonth: 0.67 }), 'perMonth'), '\u22120.2 vs 2025')
})

test('missing history and zero values: nothing is invented', () => {
  assert.equal(describeDelta(5, null, 'shows'), null, 'no earlier year, no line')
  assert.equal(describeDelta(5, undefined, 'shows'), null)
  assert.equal(describeDelta(Number.NaN, prior(), 'shows'), null)
  assert.equal(describeDelta(5, prior({ venues: Number.NaN }), 'venues'), null)
  assert.equal(describeDelta(4, prior({ artists: 0 }), 'artists'), '+4 vs 2025', 'a zero earlier figure still compares')
  assert.equal(describeDelta(0, prior({ artists: 0 }), 'artists'), 'same as 2025')
})

test('Q-07: an earlier year with no recorded shows is told apart from unavailable history', () => {
  const none = prior({ shows: 0, artists: 0, venues: 0, perMonth: 0 })
  assert.equal(describeDelta(6, none, 'shows'), 'No shows recorded in 2025')
  assert.equal(describeDelta(6, prior({ ...none, partial: true }), 'shows'), 'No shows recorded in 2025 so far')
  for (const figure of ['artists', 'venues', 'perMonth']) assert.equal(describeDelta(6, none, figure), null, 'nothing is compared against nothing')
  assert.equal(describeDelta(6, null, 'shows'), null, 'unavailable stays silent')
  const read = readFileSync(new URL('../../lib/recap-comparison.server.ts', import.meta.url), 'utf8')
  assert.match(read, /if \(found\.length === 0\) return \{ year: previous, partial, shows: 0, artists: 0, venues: 0, perMonth: 0 \}/, 'no attended show, in the catalog or not, returns zero recorded, not null')
  assert.doesNotMatch(read, /created_at|account.*(creat|age)/i, 'whether the year predates the account is never used: earlier history can be imported')
})

test('the same stretch of the earlier year keeps the Eastern calendar moment, and 29 February becomes 28 February', () => {
  assert.equal(sameMomentInYear(new Date('2026-12-21T23:30:00-05:00'), 2025).toISOString(), '2025-12-22T04:30:00.000Z')
  assert.equal(sameMomentInYear(new Date('2028-02-29T12:00:00-05:00'), 2027).toISOString(), '2027-02-28T17:00:00.000Z')
  assert.equal(sameMomentInYear(new Date('2026-07-04T12:00:00-04:00'), 2025).toISOString(), '2025-07-04T16:00:00.000Z', 'daylight time')
})

test('annual Personal only: the route adds the comparison for a year, never for All time; the hero shows lines only when it has one', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  const route = read('app/api/recap/route.ts')
  assert.match(route, /year === 'all' \? Promise\.resolve\(null\) : readRecapComparison/)
  assert.match(route, /\.\.\.\(year === 'all' \? \{\} : \{ comparison: await comparison \}\)/)
  assert.match(route, /Recap comparison[\s\S]*return null/, 'a failed read leaves the comparison out and never fails the Recap')
  for (const file of ['components/recap/RecapAllTime.tsx', 'components/recap/RecapCommunity.tsx', 'components/recap/stories/buildRecapSlides.ts', 'components/recap/stories/recapCopy.ts']) {
    assert.doesNotMatch(read(file), /describeDelta|recap-comparison|RecapComparison/, `${file} has no year-over-year comparison`)
  }
  const server = read('lib/recap-comparison.server.ts')
  assert.doesNotMatch(server, /service[_-]?role|createServiceClient|SECRET_KEY/i, 'on the member\'s own session')
  assert.match(server, /\.eq\('mine\.user_id', userId\)\.eq\('mine\.status', 'going'\)/, 'only the member\'s own Going answers')
  assert.match(server, /buildRecap\(\{[^\n]*now: asOf/, 'counted by the Recap itself, at the same stretch of the year')
})
