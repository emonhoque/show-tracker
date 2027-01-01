// When a show starts, which day it belongs to and when it is over: one definition for every page, count and notice.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import '../helpers/app/load-app-typescript.mjs'
import { LIFECYCLE_CASES } from '../helpers/fixtures/show-lifecycle-cases.mjs'

const { hasShowStarted, isAttended } = await import('../../lib/attendance.ts')
const { showDay } = await import('../../lib/show-calendar.ts')
const { ongoingListEnd, scheduledEnd } = await import('../../lib/show-lifecycle.ts')

test('the table of cases holds in the application', () => {
  for (const { name, start, day, past, ahead, timetable, ends } of LIFECYCLE_CASES) {
    assert.equal(showDay(start), day, name)
    assert.deepEqual([hasShowStarted(start, new Date(ahead)), hasShowStarted(start, new Date(start)), hasShowStarted(start, new Date(past))], [false, false, true], name)
    assert.deepEqual([isAttended({ date_time: start }, 'going', new Date(past)), isAttended({ date_time: start }, 'maybe', new Date(past)), isAttended({ date_time: start }, 'going', new Date(ahead))], [true, false, false], name)
    assert.equal(scheduledEnd(timetable), ends === null ? null : Date.parse(ends), name)
  }
})

test('listing end uses a real performance end or four hours, independent of attendance', () => {
  const show = { date_time: '2027-01-02T03:00:00Z' } // 10 pm in New York
  const date = (value) => new Date(value)
  const hall = { kind: 'set', starts_at: '2027-01-02T03:30:00Z', ends_at: '2027-01-02T04:30:00Z' }
  const lateStage = { kind: 'set', starts_at: '2027-01-03T03:30:00Z', ends_at: '2027-01-03T07:30:00Z' }
  const doors = { kind: 'doors', starts_at: show.date_time, ends_at: '2027-01-02T03:30:00Z' }
  assert.equal(ongoingListEnd(show, [doors], date('2027-01-02T06:59:59Z')), '2027-01-02T07:00:00.000Z')
  assert.equal(ongoingListEnd(show, [], date('2027-01-02T07:00:00Z')), null)
  assert.equal(ongoingListEnd(show, [hall], date('2027-01-02T04:22:00Z')), '2027-01-02T04:30:00.000Z')
  assert.equal(ongoingListEnd(show, [hall, lateStage], date('2027-01-03T07:00:00Z')), '2027-01-03T07:30:00.000Z')
  assert.equal(ongoingListEnd({ ...show, lifecycle_status: 'cancelled' }, [hall], date('2027-01-02T04:00:00Z')), null)
  assert.equal(ongoingListEnd({ ...show, lifecycle_status: 'postponed' }, [hall], date('2027-01-02T04:00:00Z')), null)
  assert.equal(isAttended(show, 'going', date('2027-01-02T04:00:00Z')), true)
})

test('a timetable that does not say when the last performance ends never moves a show to Past early', () => {
  const START = Date.parse('2027-01-02T01:00:00Z') // 8 pm in New York
  const at = (minutes) => new Date(START + minutes * 60_000).toISOString()
  const entry = (kind) => (from, until = null) => ({ kind, starts_at: at(from), ends_at: until === null ? null : at(until) })
  const set = entry('set'), other = entry('other'), doors = entry('doors')
  const show = { date_time: at(0) }
  const FOUR_HOURS = 240
  for (const [name, timetable, ends] of [
    ['an opener with an end, a headliner without one', [set(0, 45), set(75)], FOUR_HOURS],
    ['the same, listed the other way round', [set(75), set(0, 45)], FOUR_HOURS],
    ['the headliner gets an end', [set(0, 45), set(75, 165)], 165],
    ['no set has an end', [set(0), set(75)], FOUR_HOURS],
    ['only the opener has none: the evening still ends with the headliner', [set(0), set(75, 165)], 165],
    ['a known end later than four hours counts although the last set has none', [set(0, 300), set(75)], 300],
    ['two stages: the last start without an end leaves the timetable open', [set(60, 120), set(90)], FOUR_HOURS],
    ['two stages starting last together, one without an end', [set(90, 150), set(90)], FOUR_HOURS],
    ['two stages, both with ends: the later end', [set(0, 200), set(90, 150)], 200],
    ['a last set that starts after the four hours counts one hour, as in the companion', [set(0, 60), set(420, 510), set(540)], 600],
    ['a meet and greet is not a performance', [other(-30, 15)], FOUR_HOURS],
    ['an entry of another kind never ends the show before its sets', [set(0, 45), set(75), other(240, 250)], FOUR_HOURS],
    ['nor after them', [set(0, 45), set(75, 165), other(165, 400)], 165],
    ['doors alone', [doors(-60, 0)], FOUR_HOURS],
    ['an end before its own start is no end', [set(0, 45), set(75, 60)], FOUR_HOURS],
    ['an end more than a day after its start is no end', [set(0, 45), set(75, 75 + 25 * 60)], FOUR_HOURS],
    ['a timetable left behind when the show moved a week', [set(-7 * 1440, -7 * 1440 + 60), set(7 * 1440)], FOUR_HOURS],
  ]) {
    const last = (minutes) => ongoingListEnd(show, timetable, new Date(START + minutes * 60_000 - 1))
    assert.equal(last(ends), at(ends), `${name}: still there just before the end`)
    assert.equal(ongoingListEnd(show, timetable, new Date(at(ends))), null, `${name}: over at the end`)
  }
})

test('overnight, across a clock change and in another zone, the list end stays an instant', () => {
  const set = (starts_at, ends_at = null) => ({ kind: 'set', starts_at, ends_at })
  for (const [name, start, timetable, ends] of [
    ['forward, no timetable: four hours, five by the clock', '2027-03-14T04:00:00Z', [], '2027-03-14T08:00:00.000Z'],
    ['forward, last set without an end', '2027-03-14T04:00:00Z', [set('2027-03-14T04:00:00Z', '2027-03-14T05:00:00Z'), set('2027-03-14T05:30:00Z')], '2027-03-14T08:00:00.000Z'],
    ['back, no timetable', '2027-11-07T03:00:00Z', [], '2027-11-07T07:00:00.000Z'],
    ['back, a set over the repeated hour', '2027-11-07T03:00:00Z', [set('2027-11-07T05:30:00Z', '2027-11-07T07:30:00Z')], '2027-11-07T07:30:00.000Z'],
    ['Los Angeles, past midnight there', '2027-06-12T04:00:00Z', [set('2027-06-12T04:00:00Z', '2027-06-12T05:00:00Z'), set('2027-06-12T06:00:00Z', '2027-06-12T08:30:00Z')], '2027-06-12T08:30:00.000Z'],
    ['Tokyo, last set without an end', '2027-06-12T09:00:00Z', [set('2027-06-12T09:00:00Z', '2027-06-12T09:40:00Z'), set('2027-06-12T10:00:00Z')], '2027-06-12T13:00:00.000Z'],
  ]) {
    assert.equal(ongoingListEnd({ date_time: start }, timetable, new Date(Date.parse(ends) - 1)), ends, name)
    assert.equal(ongoingListEnd({ date_time: start }, timetable, new Date(ends)), null, name)
  }
})

const root = fileURLToPath(new URL('../../', import.meta.url))
const sources = ['lib', 'app', 'components'].flatMap((folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map((entry) => join(entry.parentPath, entry.name)))
  .map((path) => ({ file: relative(root, path).replaceAll('\\', '/'), code: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1') }))

test('no file compares a show\'s start with now by hand', () => {
  const byHand = sources.filter(({ code }) => /(?:Date\.parse|new Date)\([\w.]*date_time\)(?:\.getTime\(\))?\s*[<>]=?\s*(?:now|Date\.now|\()/.test(code)).map(({ file }) => file)
  assert.deepEqual(byHand, [], 'use hasShowStarted or isAttended (lib/attendance.ts)')
})

test('the show time zone is written once; elsewhere New York is a default or a table entry of its own', () => {
  const named = sources.filter(({ code }) => code.includes("'America/New_York'")).map(({ file }) => file).sort()
  assert.deepEqual(named, [
    'lib/admin-time.ts', // administrator times are shown in this zone whatever shows use
    'lib/demo/engine.ts', // loaded by the snapshot build without the application's imports
    'lib/discord-admin.ts', // the first value of a setting an administrator can change
    'lib/notifications/timing.ts', // until a member's device has said its own
    'lib/presales.ts', 'lib/profile-overview.ts', // a list to choose from, a fallback
    'lib/show-calendar.ts',
    'lib/venue-time-zone.ts', // the zones of places
  ])
})
