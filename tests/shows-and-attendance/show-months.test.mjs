// FT-0356: month headings on the Shows lists. The helper is pure; the page wiring is checked against the source so the
// rest of the list behaviour (sort, filters, search, paging, restoration) is shown to be untouched.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import '../helpers/app/load-app-typescript.mjs'

const { showMonthLabel, monthHeadings } = await import('../../lib/show-months.ts')
const at = (date_time, venue_time_zone) => ({ date_time, venue_time_zone })
const label = (s) => showMonthLabel(s)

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
