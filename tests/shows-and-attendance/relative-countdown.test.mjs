// The relative label on an upcoming show: Tonight, Today, Tomorrow, In N days, and the overnight rule.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { formatDaysUntilShow, formatFestivalDay, formatOpening } = await import('../../lib/time.ts')

// December is Eastern Standard Time (UTC-5): a clock of 21:00 in Boston is 02:00 UTC the next day.
const boston = (date, clock) => new Date(`${date}T${clock}:00-05:00`)
const label = (show, now) => formatDaysUntilShow(boston(...show), boston(...now))

test('an evening show on the same date is Tonight, an earlier one is Today', () => {
  assert.equal(label(['2026-12-19', '20:00'], ['2026-12-19', '09:00']), 'Tonight')
  assert.equal(label(['2026-12-19', '17:00'], ['2026-12-19', '09:00']), 'Tonight')
  assert.equal(label(['2026-12-19', '14:00'], ['2026-12-19', '09:00']), 'Today')
})

test('later dates read Tomorrow and In N days, counted in Boston calendar days', () => {
  assert.equal(label(['2026-12-20', '20:00'], ['2026-12-19', '23:30']), 'Tomorrow')
  assert.equal(label(['2026-12-22', '20:00'], ['2026-12-19', '09:00']), 'In 3 days')
  assert.equal(label(['2027-01-19', '20:00'], ['2026-12-19', '09:00']), 'In 31 days')
})

test('an after-midnight start belongs to the night before it', () => {
  // 1 AM Saturday is the end of Friday night: Tonight on Friday, Tomorrow on Thursday.
  assert.equal(label(['2026-12-19', '01:00'], ['2026-12-18', '18:00']), 'Tonight')
  assert.equal(label(['2026-12-19', '01:00'], ['2026-12-17', '18:00']), 'Tomorrow')
  // Half an hour before it, in the same small hours, it is still Tonight and never a day that has gone.
  assert.equal(label(['2026-12-19', '01:30'], ['2026-12-19', '01:00']), 'Tonight')
})

test('a show that has started says so in days', () => {
  assert.equal(label(['2026-12-19', '20:00'], ['2026-12-19', '22:00']), 'Today')
  assert.equal(label(['2026-12-17', '20:00'], ['2026-12-19', '09:00']), '2 days ago')
  assert.equal(label(['2026-12-18', '20:00'], ['2026-12-19', '09:00']), '1 day ago')
})

test('a venue in another zone counts in its own days and evenings', () => {
  // 10 PM on the 19th in Los Angeles is 1 AM on the 20th in Boston.
  const late = new Date('2026-12-20T06:00:00Z'), zone = 'America/Los_Angeles'
  assert.equal(formatDaysUntilShow(late, boston('2026-12-19', '12:00'), zone), 'Tonight')
  assert.equal(formatDaysUntilShow(late, boston('2026-12-18', '12:00'), zone), 'Tomorrow')
  assert.equal(formatDaysUntilShow(new Date('2026-12-19T22:00:00Z'), boston('2026-12-19', '12:00'), zone), 'Today', '2 PM there')
})

test('an opening and a festival day read in the venue’s own zone, and another zone than the show zone is named', () => {
  assert.equal(formatOpening('2026-12-31T11:00:00Z'), 'Thu Dec 31, 6 AM')
  assert.equal(formatOpening('2027-01-02T18:30:00Z', 'America/Los_Angeles'), 'Sat Jan 2, 10:30 AM PST')
  assert.equal(formatFestivalDay('2027-04-25T03:00:00Z'), 'Sat 24')
  assert.equal(formatFestivalDay('2027-04-25T03:00:00Z', 'Europe/London'), 'Sun 25')
})

test('the daylight-saving change does not shift the count', () => {
  // The clocks go forward on 2027-03-14 (Eastern): midnight to midnight is 23 hours, still one calendar day.
  assert.equal(formatDaysUntilShow(new Date('2027-03-14T23:00:00-04:00'), new Date('2027-03-13T12:00:00-05:00')), 'Tomorrow')
})
