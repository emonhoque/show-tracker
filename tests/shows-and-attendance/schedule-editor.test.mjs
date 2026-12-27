// The timetable editor's rules (FT-0330, V2.1.3): the day follows the clock time, lengths are exact to the minute, nothing is
// rounded or offered as a fixed length, the previous end is suggested as the next start, overlaps and slips are flagged, and the
// editor opens with one empty row per lineup artist, opener first. Pure rules over a synthetic show.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const load = (path) => import(new URL(path, root).href)
const editor = await load('lib/companion/schedule-editor.ts')
const schedule = await load('lib/companion/schedule.ts')

// 8:00 PM New York time on 2027-06-12 (00:00Z on the 13th).
const START = '2027-06-13T00:00:00.000Z'
const SHOW_DAY = '2027-06-12'
const NEXT_DAY = '2027-06-13'
const row = (key, start, end, extra = {}) => ({ key, kind: 'set', entryId: '', label: key, stage: '', day: editor.dayForClock(START, start) ?? SHOW_DAY, start, end, dayAuto: true, ...extra })

test('the day follows the clock: evening on the show day, after midnight the next morning', () => {
  assert.equal(editor.dayForClock(START, '19:00'), SHOW_DAY)
  assert.equal(editor.dayForClock(START, '23:30'), SHOW_DAY)
  assert.equal(editor.dayForClock(START, '00:30'), NEXT_DAY)
  assert.equal(editor.dayForClock(START, '01:45'), NEXT_DAY)
  assert.equal(editor.dayForClock(START, '02:31'), NEXT_DAY)
  assert.equal(editor.dayForClock(START, 'nope'), null)
})

test('a festival afternoon stays on its own day; an early-morning start keeps the evening before', () => {
  const afternoon = '2027-06-12T17:00:00.000Z' // 1:00 PM New York
  assert.equal(editor.dayForClock(afternoon, '12:00'), SHOW_DAY)
  assert.equal(editor.dayForClock(afternoon, '13:00'), SHOW_DAY)
  assert.equal(editor.dayForClock(afternoon, '23:15'), SHOW_DAY)
  assert.equal(editor.dayForClock(afternoon, '01:00'), NEXT_DAY)
  const early = '2027-06-12T06:00:00.000Z' // 2:00 AM New York
  assert.equal(editor.dayForClock(early, '22:00'), '2027-06-11')
  assert.equal(editor.dayForClock(early, '01:00'), SHOW_DAY)
})

test('set times are the clock of the venue: read, written and placed on the right night in every zone (DR-519)', () => {
  const chicago = 'America/Chicago' // 8:00 PM there on 2027-06-12 is 01:00Z on the 13th
  const start = '2027-06-13T01:00:00.000Z'
  assert.equal(schedule.fromEditorTime(SHOW_DAY, '20:00', chicago), start)
  assert.deepEqual(schedule.toEditorTime(start, chicago), { day: SHOW_DAY, time: '20:00' })
  assert.deepEqual(schedule.toEditorTime(start, null), { day: SHOW_DAY, time: '21:00' }, 'no zone: Eastern, as before')
  assert.equal(schedule.clockOf(start, chicago), '8:00 PM')
  assert.equal(schedule.clockWithZone(start, chicago), '8:00 PM CDT')
  assert.equal(schedule.clockWithZone(start, null), '9:00 PM')
  assert.deepEqual(schedule.editorDays('2027-06-13T04:30:00Z', chicago).includes(SHOW_DAY), true)
  assert.equal(editor.dayForClock(start, '00:30', chicago), NEXT_DAY)
  assert.equal(schedule.fromEditorTime(NEXT_DAY, '00:30', chicago), '2027-06-13T05:30:00.000Z')
  // The night the clocks go back in London: 23:30 to 02:00 is three and a half hours.
  const late = schedule.fromEditorTime('2027-10-30', '23:30', 'Europe/London')
  assert.equal(late, '2027-10-30T22:30:00.000Z')
  assert.equal(schedule.endAfter(late, '2027-10-30', '02:00', 'Europe/London'), '2027-10-31T02:00:00.000Z')
})

test('lengths are exact to the minute: 1:45 to 2:31 is 46 minutes, 9:00 to 10:15 is 75, and nothing is rounded', () => {
  assert.equal(editor.rowMinutes(row('a', '01:45', '02:31')), 46)
  assert.equal(editor.rowMinutes(row('b', '21:00', '22:15')), 75)
  assert.equal(editor.rowMinutes(row('c', '23:30', '00:45')), 75, 'across midnight')
  assert.equal(editor.rowMinutes(row('d', '21:00', '')), null)
  assert.equal(editor.lengthText(46), '46 min')
  assert.equal(editor.lengthText(75), '75 min')
  assert.equal(editor.lengthText(130), '2 h 10 min')
  assert.equal(editor.lengthText(120), '2 h')
})

test('the instants saved are the exact minutes typed, in the show time zone', () => {
  const instants = editor.rowInstants(row('a', '01:45', '02:31'))
  assert.equal(instants.start, '2027-06-13T05:45:00.000Z')
  assert.equal(instants.end, '2027-06-13T06:31:00.000Z')
})

test('the previous end is the suggested start; none before the first end', () => {
  const rows = [row('a', '21:00', '22:15'), row('b', '', ''), row('c', '', '')]
  assert.deepEqual(editor.suggestedStart(rows, 1), { clock: '22:15', day: SHOW_DAY })
  assert.deepEqual(editor.suggestedStart(rows, 2), { clock: '22:15', day: SHOW_DAY }, 'skips rows without an end')
  assert.equal(editor.suggestedStart(rows, 0), null)
  assert.deepEqual(editor.doorsStart(START), { clock: '19:00', day: SHOW_DAY })
})

test('warnings: a length over six hours, and sets on the same stage that overlap (different stages may)', () => {
  const long = editor.rowWarnings([row('slip', '21:00', '09:00')])
  assert.match(long.get('slip')[0], /over 6 hours/)
  const overlap = editor.rowWarnings([row('a', '21:00', '22:15'), row('b', '22:00', '23:00')])
  assert.match(overlap.get('a')[0], /Overlaps b/)
  assert.match(overlap.get('b')[0], /Overlaps a/)
  assert.equal(editor.rowWarnings([row('a', '21:00', '22:15'), row('b', '22:15', '23:00')]).size, 0, 'back to back is fine')
  assert.equal(editor.rowWarnings([row('a', '21:00', '22:15', { stage: 'Main' }), row('b', '22:00', '23:00', { stage: 'Tent' })]).size, 0)
  assert.equal(editor.rowWarnings([row('d', '19:00', '21:00', { kind: 'doors' }), row('a', '20:00', '21:00')]).size, 0, 'doors never overlap a set')
})

test('it opens with the stored entries in time order, or one empty set; the lineup is offered, never prefilled', () => {
  const lineup = [
    { id: 'l1', slot: 0, billed_name: 'Headliner', billing: 'Headliner' },
    { id: 'l2', slot: 1, billed_name: 'Support', billing: 'Support' },
    { id: 'l3', slot: 2, billed_name: 'Opener', billing: 'Local' },
  ]
  const stored = [{ id: 's1', show_id: 'x', kind: 'set', label: 'Support', entry_id: 'l2', stage: null, starts_at: '2027-06-13T01:15:00.000Z', ends_at: '2027-06-13T02:00:00.000Z' }]
  const rows = editor.openingRows(stored, START)
  assert.deepEqual(rows.map((r) => r.label), ['Support'])
  assert.equal(rows[0].start, '21:15')
  assert.equal(rows[0].day, SHOW_DAY)
  assert.equal(rows[0].dayAuto, true)
  const none = editor.openingRows([], START)
  assert.equal(none.length, 1)
  assert.deepEqual([none[0].kind, none[0].label, none[0].start, none[0].end], ['set', '', '', ''])
  assert.deepEqual(editor.unplacedArtists(lineup, rows).map((a) => a.billed_name), ['Opener', 'Headliner'], 'opener first, placed artists left out')
  assert.deepEqual(editor.unplacedArtists(lineup, [{ entryId: '', label: 'opener' }]).map((a) => a.billed_name), ['Support', 'Headliner'], 'a typed name counts as placed')
  const odd = editor.rowOf({ ...stored[0], starts_at: '2027-06-12T14:00:00.000Z', ends_at: null }, START)
  assert.equal(odd.dayAuto, false, 'a stored day that disagrees with the rule is kept until chosen otherwise')
  assert.equal(schedule.editorDays(START)[1], SHOW_DAY)
})

test('typing a lineup artist\'s name links the row to it (any capitalisation); another row\'s artist and unknown names do not', () => {
  const lineup = [
    { id: 'l1', slot: 0, billed_name: 'Glass Pilots', billing: 'Headliner' },
    { id: 'l2', slot: 1, billed_name: 'Lowtide Kids', billing: 'Support' },
  ]
  const rows = [{ key: 'a', entryId: 'l1' }, { key: 'b', entryId: '' }]
  assert.equal(editor.lineupMatch(lineup, rows, 'b', 'lowtide kids')?.id, 'l2')
  assert.equal(editor.lineupMatch(lineup, rows, 'b', '  Lowtide Kids ')?.id, 'l2')
  assert.equal(editor.lineupMatch(lineup, rows, 'b', 'Glass Pilots'), null, 'already on another row')
  assert.equal(editor.lineupMatch(lineup, rows, 'a', 'Glass Pilots')?.id, 'l1', 'a row may keep its own artist')
  assert.equal(editor.lineupMatch(lineup, rows, 'b', 'Lowtide'), null)
  assert.equal(editor.lineupMatch(lineup, rows, 'b', ''), null)
})
