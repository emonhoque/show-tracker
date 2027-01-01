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
