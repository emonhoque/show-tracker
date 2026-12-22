// FT-0356: month headings on the Shows lists. The helper is pure; the page wiring is checked against the source so the
// rest of the list behaviour (sort, filters, search, paging, restoration) is shown to be untouched.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import '../helpers/app/load-app-typescript.mjs'

const { showMonthKey, monthLabel, monthHeadings } = await import('../../lib/show-months.ts')
const at = (date_time, venue_time_zone) => ({ date_time, venue_time_zone })
const label = (s) => { const month = showMonthKey(s); return month && monthLabel(month) }

test('a heading reads "Month Year" and uses the day the card shows', () => {
  assert.equal(label(at('2027-01-15T01:00:00Z')), 'January 2027', '01:00Z on the 15th is the evening of the 14th in Boston, still January')
  assert.equal(label(at('2027-02-01T02:00:00Z')), 'January 2027', 'the evening of 31 January in Boston belongs to January, as its card says')
  assert.equal(label(at('2027-02-01T06:00:00Z')), 'February 2027')
  assert.equal(label(at('2026-12-31T23:30:00Z')), 'December 2026')
  assert.equal(label(at('2027-01-01T03:00:00Z')), 'December 2026', 'the year changes with the local day, not the UTC day')
  assert.equal(label(at('2027-01-01T03:00:00Z', 'Europe/London')), 'January 2027', 'a venue zone decides, as on its card')
  assert.equal(label(at('not a date')), null)
})

test('a heading is printed where the month changes, in the order given, ascending or descending', () => {
  const items = ['2027-01-10T20:00:00Z', '2027-01-20T20:00:00Z', '2027-02-03T20:00:00Z', '2027-02-04T20:00:00Z', '2027-04-01T20:00:00Z'].map(d => at(d))
  assert.deepEqual(monthHeadings(items, label), ['January 2027', null, 'February 2027', null, 'April 2027'])
  assert.deepEqual(monthHeadings([...items].reverse(), label), ['April 2027', 'February 2027', null, 'January 2027', null], 'descending order is respected, nothing re-sorted')
  assert.deepEqual(monthHeadings([], label), [])
  assert.deepEqual(monthHeadings([items[0]], label), ['January 2027'])
  assert.deepEqual(monthHeadings(items.slice(0, 2), label), ['January 2027', null], 'two shows on a month: one heading')
})

test('a month stays continuous when more results are loaded: no duplicate heading', () => {
  const first = ['2026-11-30T20:00:00Z', '2026-11-20T20:00:00Z', '2026-10-30T20:00:00Z'].map(d => at(d))
  const second = ['2026-10-20T20:00:00Z', '2026-10-02T20:00:00Z', '2026-09-30T20:00:00Z'].map(d => at(d))
  const before = monthHeadings(first, label)
  const after = monthHeadings([...first, ...second], label)
  assert.deepEqual(after.slice(0, 3), before, 'the loaded part keeps its headings')
  assert.deepEqual(after, ['November 2026', null, 'October 2026', null, null, 'September 2026'], 'October continues; it is not repeated')
  assert.equal(after.filter(h => h === 'October 2026').length, 1)
})

test('an undated item has no heading and does not break a month', () => {
  const items = [at('2027-03-05T20:00:00Z'), at('bad'), at('2027-03-09T20:00:00Z')]
  assert.deepEqual(monthHeadings(items, label), ['March 2027', null, null])
})

test('the page adds headings only: same list, same keys, no new request, no new state', () => {
  const page = readFileSync(new URL('../../app/shows/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /monthHeadings\(shownItems,/, 'headings are read from the items the page already renders')
  assert.match(page, /className="show-month"/)
  for (const untouched of ['useShowsFilters', 'useShowLists', 'useShowsView', 'useShowsReturn', 'loadMorePastShows', 'useProgressiveReveal']) {
    assert.ok(page.includes(untouched), `${untouched} is still used as before`)
  }
  const mod = readFileSync(new URL('../../lib/show-months.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(mod, /fetch\(|supabase|localStorage|useState/, 'a pure presentation helper: no request, storage or state')
})

// ---- What each month holds (V2.2) ----------------------------------------------------------------------------------
const { countMonths, monthsAfterAnswers, monthSummary, showsBeforeMonth } = await import('../../lib/show-months.ts')
const answered = (id, date_time, myStatus = null, extra = {}) => ({ id, date_time, myStatus, ...extra })
const HISTORY = [
  answered('a', '2026-12-02T01:00:00Z', 'going'), // still 1 December in Boston
  answered('b', '2026-12-01T03:00:00Z', 'going'), // 30 November in Boston
  answered('c', '2026-11-10T01:00:00Z', 'maybe'),
  answered('d', '2026-11-09T01:00:00Z', 'not_going'),
  answered('e', '2025-06-15T01:00:00Z'),
]

test('each month counts its shows, one per date, and the ones the member is Going to', () => {
  assert.deepEqual(countMonths(HISTORY, true), [
    { month: '2026-12', shows: 1, mine: 1 }, { month: '2026-11', shows: 3, mine: 1 }, { month: '2025-06', shows: 1, mine: 0 },
  ], 'Maybe and Not going are not attended')
  assert.deepEqual(countMonths(HISTORY).map(({ month }) => month), ['2025-06', '2026-11', '2026-12'], 'soonest first')
  assert.deepEqual(countMonths([]), [])
  assert.deepEqual(countMonths([answered('x', 'not a date')]), [], 'an unreadable date is in no month')
  assert.equal(showMonthKey({ date_time: '2026-12-01T03:00:00Z', venue_time_zone: 'Europe/London' }), '2026-12', 'the month is the one the card shows')
  assert.equal(monthLabel('2025-06'), 'June 2025')
})

test('an answer given after the counts were read moves only that month, also when it leaves the filter', () => {
  const counts = countMonths(HISTORY, true)
  const then = new Map(HISTORY.map(({ id, myStatus }) => [id, myStatus]))
  const everything = () => true
  assert.deepEqual(monthsAfterAnswers(counts, HISTORY, then, everything, true), counts, 'nothing changed')
  const now = HISTORY.map((show) => (show.id === 'e' ? { ...show, myStatus: 'going' } : show.id === 'a' ? { ...show, myStatus: null } : show))
  assert.deepEqual(monthsAfterAnswers(counts, now, then, everything, true), [
    { month: '2026-12', shows: 1, mine: 0 }, { month: '2026-11', shows: 3, mine: 1 }, { month: '2025-06', shows: 1, mine: 1 },
  ])
  // Filtered to Going, a show no longer Going leaves the list, and an emptied month leaves the index.
  const going = (show) => show.myStatus === 'going'
  assert.deepEqual(monthsAfterAnswers(countMonths(HISTORY.filter(going), true), now.filter((show) => show.id !== 'e'), then, going, true), [{ month: '2026-11', shows: 1, mine: 1 }])
  assert.deepEqual(monthsAfterAnswers(counts, [answered('new', '2026-11-20T01:00:00Z', 'going')], then, everything, true), counts, 'a show the server did not count changes nothing')
})

test('the count beside a heading: singular and plural, both tabs, and no empty claim', () => {
  assert.equal(monthSummary({ shows: 1, mine: 1 }, true), '1 show, you went to 1')
  assert.equal(monthSummary({ shows: 3, mine: 2 }, true), '3 shows, you went to 2')
  assert.equal(monthSummary({ shows: 5, mine: 3 }, false), '5 shows, you’re going to 3')
  assert.equal(monthSummary({ shows: 4, mine: 0 }, false), '4 shows', 'nothing is said of a month the member has no answer in')
})

test('how far down the list a month begins', () => {
  const counts = countMonths(HISTORY, true)
  assert.deepEqual(counts.map(({ month }) => showsBeforeMonth(counts, month)), [0, 1, 4])
  assert.equal(showsBeforeMonth(counts, '2000-01'), 0)
})
