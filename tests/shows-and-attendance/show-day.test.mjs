// The day, month and time of a show are worked out once and kept (lib/remembered.ts). What they say is what the time zone library says,
// on both sides of a clock change, whatever the reader's own zone. All instants are synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { formatInTimeZone } from 'date-fns-tz'
import '../helpers/app/load-app-typescript.mjs'

const { remembered } = await import('../../lib/remembered.ts')
const { SHOW_TIME_ZONE, showDay, showMonth, showWeekday, showYear } = await import('../../lib/show-calendar.ts')
const { formatShowClock, formatUserTime } = await import('../../lib/time.ts')

const EDGES = [
  '2026-01-01T04:59:59Z', '2026-01-01T05:00:00Z', '2026-03-08T06:59:59+00:00', '2026-03-08T07:00:00+00:00', '2026-11-01T05:30:00.000Z',
  '2026-11-01T06:30:00.123456+00:00', '2026-07-11T03:59:00+00:00', '2026-07-11T04:00:00+00:00', '2026-07-10T23:30:00-05:00', '1999-12-31T23:59:59-05:00',
]

test('a show’s day without a venue zone is New York’s, the first time it is asked and every time after', () => {
  for (const iso of [...EDGES, ...EDGES]) {
    const day = formatInTimeZone(iso, SHOW_TIME_ZONE, 'yyyy-MM-dd')
    assert.equal(showDay(iso, null), day, iso)
    assert.equal(showDay(new Date(iso), null), day, `${iso} as a date`)
    assert.equal(showYear(iso, null), Number(day.slice(0, 4)))
    assert.equal(showMonth(iso, null), Number(day.slice(5, 7)) - 1)
    assert.equal(showWeekday(iso, null), Number(formatInTimeZone(iso, SHOW_TIME_ZONE, 'i')) % 7)
  }
})

test('one instant has its own day in each venue’s zone', () => {
  const late = '2026-07-11T05:30:00Z'
  assert.equal(showDay(late, 'America/New_York'), '2026-07-11')
  assert.equal(showDay(late, 'America/Los_Angeles'), '2026-07-10')
  assert.equal(showDay(late, null), '2026-07-11')
  assert.match(formatUserTime(late, '', 'America/Los_Angeles'), /10/)
  assert.match(formatUserTime(late, '', 'America/New_York'), /11/)
  assert.notEqual(formatShowClock(late, '22:30:00', 'America/Los_Angeles'), formatShowClock(late, '22:30:00', 'America/New_York'))
})

test('a day that is no day is an error, not a day', () => {
  for (const wrong of ['', 'soon', '2026-13-40T00:00:00Z']) assert.throws(() => showDay(wrong, null), RangeError, wrong)
})

test('an answer is worked out once, and the store starts again before it grows past its size', () => {
  const asked = []
  const double = remembered((key) => { asked.push(key); return key + key }, 2)
  assert.deepEqual(['a', 'b', 'a', 'b'].map(double), ['aa', 'bb', 'aa', 'bb'])
  assert.deepEqual(asked, ['a', 'b'])
  assert.equal(double('c'), 'cc')
  assert.equal(double('a'), 'aa')
  assert.deepEqual(asked, ['a', 'b', 'c', 'a'])
})
