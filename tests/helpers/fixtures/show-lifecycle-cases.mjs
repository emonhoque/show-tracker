// One table of cases for a show's day, its start and its end, checked against the application
// (tests/shows-and-attendance/show-lifecycle.test.mjs) and, for the day and the start, against the database
// (tests/db/features/show-lifecycle-database.mjs). Both sides decide "has started" on their own, because the database
// protects what it stores; this table is what keeps the two from drifting apart.
//
// `past` and `ahead` are instants just after and just before the start. `ends` is the end from the timetable, null without one.
const set = (starts_at, ends_at = null) => ({ kind: 'set', starts_at, ends_at })
const doors = (starts_at, ends_at = null) => ({ kind: 'doors', starts_at, ends_at })
const near = (start, ms) => new Date(Date.parse(start) + ms).toISOString()
const show = (name, start, day, timetable, ends) => ({ name, start, day, timetable, ends, past: near(start, 1), ahead: near(start, -1) })

export const LIFECYCLE_CASES = [
  show('an evening in summer', '2027-06-13T00:00:00.000Z', '2027-06-12', [], null),
  show('an evening in winter', '2027-01-16T01:00:00.000Z', '2027-01-15', [], null),
  show('a start at midnight belongs to the new day', '2027-06-12T04:00:00.000Z', '2027-06-12', [], null),
  show('one minute before midnight belongs to the old day', '2027-06-12T03:59:00.000Z', '2027-06-11', [], null),
  show('New Year\'s Eve', '2028-01-01T02:00:00.000Z', '2027-12-31', [set('2028-01-01T03:00:00.000Z', '2028-01-01T07:00:00.000Z')], '2028-01-01T07:00:00.000Z'),
  // Sunday 14 March 2027, 02:00 becomes 03:00: four hours after 11 PM is 4 AM by the clock.
  show('the night the clocks go forward', '2027-03-14T04:00:00.000Z', '2027-03-13', [set('2027-03-14T06:30:00.000Z', '2027-03-14T08:00:00.000Z')], '2027-03-14T08:00:00.000Z'),
  // Sunday 7 November 2027, 02:00 becomes 01:00: 01:30 happens twice, and the instant says which.
  show('the night the clocks go back', '2027-11-07T03:00:00.000Z', '2027-11-06', [set('2027-11-07T05:30:00.000Z', '2027-11-07T06:30:00.000Z')], '2027-11-07T06:30:00.000Z'),
  show('a festival day past midnight', '2027-08-14T17:00:00.000Z', '2027-08-14',
    [doors('2027-08-14T16:00:00.000Z'), set('2027-08-14T18:00:00.000Z', '2027-08-14T19:00:00.000Z'), set('2027-08-15T03:00:00.000Z', '2027-08-15T06:00:00.000Z')], '2027-08-15T06:00:00.000Z'),
  // 9 PM in Los Angeles is midnight in New York: the stored instant decides, and the show calendar is New York's.
  show('a venue in another zone', '2027-06-12T04:00:00.000Z', '2027-06-12', [set('2027-06-12T05:00:00.000Z', '2027-06-12T07:00:00.000Z')], '2027-06-12T07:00:00.000Z'),
  show('a last set without an end counts one hour', '2027-06-13T00:00:00.000Z', '2027-06-12', [set('2027-06-13T01:00:00.000Z', '2027-06-13T02:00:00.000Z'), set('2027-06-13T02:15:00.000Z')], '2027-06-13T03:15:00.000Z'),
  show('doors alone say nothing about the end', '2027-06-13T00:00:00.000Z', '2027-06-12', [doors('2027-06-12T23:00:00.000Z', '2027-06-13T00:00:00.000Z')], null),
]
