// FT-0201: the sentences of the Goals page. A plan is only ever a show the member said Going to, a day is the day at the venue, and nothing
// is predicted. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { aheadSentence, againYear, fullDay, nearDay, nightLine, periodNote, shortTitle, startNote } = await import('../../lib/goal-words.ts')
const { yearPeriod, lifetimePeriod } = await import('../../lib/goals.ts')

const NOW = new Date('2026-12-22T17:00:00Z')
const show = (id, date_time, over = {}) => ({ id, title: `Act ${id}: The Tour`, slug: null, date_time, day: date_time.slice(0, 10), venue: 'Fixture Hall', city: 'Example City', time_zone: null, poster_url: null, ...over })
const shows = { a: show('a', '2026-12-27T01:00:00Z'), b: show('b', '2027-04-09T23:00:00Z') }
const goal = (over) => ({ kind: 'shows', target: 5, current: 3, state: 'active', ahead: [], chance: null, ...over })
const said = (over) => { const { before, show: named, after } = aheadSentence(goal(over), shows, NOW); return before + (named?.name ?? '') + after }

test('the period says how much is left only when that is soon', () => {
  assert.equal(periodNote(yearPeriod(2026), NOW), 'This year, 9 days left')
  assert.equal(periodNote(yearPeriod(2026), new Date('2027-01-01T04:00:00Z')), 'This year, last day', 'Eastern days, as the goal counts them')
  assert.equal(periodNote(yearPeriod(2026), new Date('2026-06-01T12:00:00Z')), 'This year')
  assert.equal(periodNote(yearPeriod(2027), NOW), '2027, starts in 10 days')
  assert.equal(periodNote(yearPeriod(2025), NOW), '2025, ended')
  assert.equal(periodNote(lifetimePeriod(), NOW), 'All time')
  assert.equal(periodNote({ period_kind: 'custom', period_start: '2026-12-23', period_end: '2027-04-30' }, NOW), 'Dec 23, 2026 to Apr 30, 2027, starts tomorrow')
  assert.equal(periodNote({ period_kind: 'custom', period_start: '2027-03-01', period_end: '2027-04-30' }, NOW), 'Mar 1 to Apr 30, 2027, starts in 2 months')
})

test('a sentence names the show that would finish a goal, or says what the plans would make it', () => {
  assert.equal(said({ target: 4, ahead: [{ show: 'a' }] }), 'Act a on Dec 26 would finish it.')
  assert.equal(said({ ahead: [{ show: 'a' }] }), 'Act a on Dec 26 would make it 4.')
  assert.equal(said({ ahead: [{ show: 'a' }, { show: 'b' }] }), '2 shows you’re going to would finish it, the last on Apr 9, 2027.')
  assert.equal(said({ target: 9, ahead: [{ show: 'a' }, { show: 'b' }] }), '2 shows you’re going to would make it 5.')
  assert.equal(said({ kind: 'unique_artists', ahead: [{ show: 'a', artist: 'x' }, { show: 'a', artist: 'y' }] }), 'Act a on Dec 26 would finish it.', 'one show can add two artists')
})

test('without a plan it says what is left, and an artist who has a date the member has not answered is named, never counted', () => {
  assert.equal(said({}), '2 shows to go. Nothing you’re going to adds to it yet.')
  assert.equal(said({ kind: 'cities', target: 4 }), '1 city to go. Nothing you’re going to adds to it yet.')
  assert.equal(said({ kind: 'artist', target: 1, current: 0 }), 'Nothing you’re going to adds to it yet.')
  const chance = { id: 'c', slug: null, date_time: '2027-01-30T23:00:00Z', venue: 'Sample Room', time_zone: null, maybe: false }
  assert.equal(said({ kind: 'artist', target: 4, chance }), 'They play Sample Room on Jan 30, 2027. You haven’t said you’re going.')
  assert.equal(said({ kind: 'artist', target: 4, chance: { ...chance, maybe: true } }), 'They play Sample Room on Jan 30, 2027. You answered Maybe.')
  assert.equal(said({ state: 'upcoming', current: 0 }), 'Nothing you’re going to falls in it yet.')
  assert.equal(said({ state: 'upcoming', current: 0, ahead: [{ show: 'b' }] }), '1 show you’re going to already falls in it.')
})

test('days, titles, starting points and the year to set a goal for again', () => {
  const tokyo = { date_time: '2026-12-30T16:00:00Z', time_zone: 'Asia/Tokyo' }
  assert.deepEqual([nearDay(tokyo, NOW), nearDay(tokyo, NOW, true), fullDay(tokyo)], ['Dec 31', 'Thu Dec 31', 'Dec 31, 2026'])
  assert.deepEqual([shortTitle('Night Act: The Tour'), shortTitle('7:30 Session'), nightLine(shows.a)], ['Night Act', '7:30 Session', 'Act a, Fixture Hall'])
  assert.deepEqual([startNote(0, 5), startNote(3, 5), startNote(5, 5)], ['You’ll start from zero.', 'You’re already at 3.', 'You’ve already reached this.'])
  assert.deepEqual([againYear(NOW), againYear(new Date('2027-02-01T12:00:00Z'))], [2027, 2027])
})
