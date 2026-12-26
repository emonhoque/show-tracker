// The start times offered in Add Show and Edit Show: half hours, and never a rounded time for a show that has its own.
import assert from 'node:assert/strict'
import test from 'node:test'
import { formatInTimeZone } from 'date-fns-tz'
import '../helpers/app/load-app-typescript.mjs'

const { startTimes, withoutSeconds } = await import('../../lib/show-start-times.ts')
const { showLocalToUTC, formatShowClock, savedStart, showClockOf, zoneName } = await import('../../lib/time.ts')
const { validateTime } = await import('../../lib/validation.ts')
const values = (own) => startTimes(own).map((time) => time.value)

test('every half hour once, from 3:00 PM through 2:30 PM the next day', () => {
  const times = startTimes('')
  assert.equal(times.length, 48)
  assert.equal(new Set(values('')).size, 48)
  assert.deepEqual(times.slice(0, 3), [{ value: '15:00', label: '3:00 PM' }, { value: '15:30', label: '3:30 PM' }, { value: '16:00', label: '4:00 PM' }])
  assert.deepEqual(times.filter((time) => ['00:00', '00:30', '12:00', '12:30'].includes(time.value)).map((time) => time.label), ['12:00 AM', '12:30 AM', '12:00 PM', '12:30 PM'])
  assert.equal(times.at(-1).label, '2:30 PM')
  assert.ok(times.every((time) => validateTime(time.value).isValid), 'every offered time can be saved')
})

test('a time between the half hours stands in its place with exactly the stored text', () => {
  for (const [own, label, before, after] of [['19:45', '7:45 PM', '19:30', '20:00'], ['00:10', '12:10 AM', '00:00', '00:30'], ['14:45', '2:45 PM', '14:30', undefined]]) {
    const list = startTimes(own); const at = list.findIndex((time) => time.value === own)
    assert.equal(list.length, 49)
    assert.deepEqual([list[at].label, list[at - 1].value, list[at + 1]?.value], [label, before, after])
  }
  // An hour stored with one digit is the same time once, not twice.
  assert.equal(startTimes('9:30').length, 48)
  assert.ok(values('9:30').includes('9:30') && !values('9:30').includes('09:30'))
  for (const unusable of ['25:00', 'TBA', '19:3']) assert.equal(startTimes(unusable).length, 48, 'nothing invented for text that is no time')
  assert.deepEqual(['19:30:00', '19:30', 'TBA'].map(withoutSeconds), ['19:30', '19:30', 'TBA'])
})

test('saving an untouched show keeps its stored start even when its clock disagrees with it; any change computes it (DR-519)', () => {
  // Imported before V2.2.5 as 9 PM Eastern for an 8 PM show in Chicago: the start is right, the stored clock is not.
  const stored = { date_time: '2027-06-12T01:00:00+00:00', time_local: '21:00:00', zone: 'America/Chicago' }
  const typed = { date: '2027-06-11', time: '21:00', zone: 'America/Chicago' }
  const saved = (change) => savedStart(stored, { ...typed, ...change }).toISOString()
  assert.equal(saved({}), '2027-06-12T01:00:00.000Z', 'opened and saved: no shift')
  assert.equal(saved({ time: '20:00' }), '2027-06-12T01:00:00.000Z', 'the corrected clock gives the same start')
  assert.equal(saved({ time: '19:00' }), '2027-06-12T00:00:00.000Z')
  assert.equal(saved({ date: '2027-06-12' }), '2027-06-13T02:00:00.000Z')
  assert.equal(saved({ zone: null }), '2027-06-12T01:00:00.000Z', 'a venue in another zone: the typed clock is read there')
  assert.equal(saved({ zone: 'America/Denver' }), '2027-06-12T03:00:00.000Z')
  assert.equal(savedStart({ ...stored, time_local: '9:00', zone: null }, { date: '2027-06-11', time: '09:00', zone: 'America/New_York' }).toISOString(), '2027-06-11T13:00:00.000Z', 'no zone means Eastern')
  assert.deepEqual(showClockOf('2027-06-12T05:30:00Z', 'America/Chicago'), { date: '2027-06-12', time: '00:30' })
  assert.deepEqual(showClockOf('2027-06-12T05:30:00Z', 'not/a-zone'), { date: '2027-06-12', time: '01:30' })
  assert.equal(zoneName('2027-06-12T05:30:00Z', 'America/Chicago'), 'Central Time')
})

test('opening and saving a show without a change keeps its instant: past midnight, both clock changes and other zones', () => {
  const starts = [
    ['2026-07-10T02:30:00Z', null], ['2026-07-10T02:30:00Z', 'America/Los_Angeles'], ['2026-07-11T07:45:00Z', 'America/Los_Angeles'],
    ['2026-12-31T04:30:00Z', 'America/Chicago'], ['2027-01-01T05:30:00Z', null], ['2027-01-01T05:30:00Z', 'America/Denver'],
    ['2026-03-08T04:30:00Z', null], ['2026-03-08T07:30:00Z', null], ['2026-11-01T03:30:00Z', null], ['2026-11-01T08:30:00Z', 'America/New_York'],
    ['2026-08-15T16:00:00Z', 'Asia/Kolkata'], ['2026-08-15T21:30:00Z', 'Europe/London'],
  ]
  for (const [instant, zone] of starts) {
    // What the edit form is filled with: the venue's own day and clock.
    const shown = zone ?? 'America/New_York'
    const day = formatInTimeZone(instant, shown, 'yyyy-MM-dd'); const clock = formatInTimeZone(instant, shown, 'HH:mm')
    assert.ok(values(clock).includes(clock), `${clock} is selected`)
    assert.equal(showLocalToUTC(day, clock, zone).toISOString(), new Date(instant).toISOString(), `${instant} ${shown}`)
  }
  // Half past midnight belongs to the date typed beside it, in the venue's own zone.
  assert.equal(showLocalToUTC('2026-07-11', '00:30', 'America/Los_Angeles').toISOString(), '2026-07-11T07:30:00.000Z')
  assert.equal(formatShowClock('2026-07-11T07:30:00Z', '00:30', 'America/Los_Angeles'), '12:30 AM PDT')
})
