// The timetable editor's rules (FT-0330, V2.1.3): the day follows the clock time, lengths are exact to the minute, nothing is
// rounded or offered as a fixed length, the previous end is suggested as the next start, overlaps and slips are flagged, and the
// editor opens with the stored entries. On a festival day a back-to-back or labelled set is one act, only a stage's own sets suggest,
// overlap or follow each other. Pure rules over a synthetic show.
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
  assert.equal(schedule.lengthText(46), '46 min')
  assert.equal(schedule.lengthText(75), '1 h 15 min')
  assert.equal(schedule.lengthText(130), '2 h 10 min')
  assert.equal(schedule.lengthText(120), '2 h')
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
  const long = editor.rowNotes([row('slip', '21:00', '09:00')])
  assert.match(long.get('slip')[0].text, /over 6 hours/)
  assert.equal(long.get('slip')[0].kind, 'slip')
  const overlap = editor.rowNotes([row('a', '21:00', '22:15'), row('b', '22:00', '23:00')])
  assert.deepEqual(overlap.get('a'), [{ kind: 'overlap', text: 'Overlaps b, 10:00 PM to 10:15 PM.' }])
  assert.deepEqual(overlap.get('b'), [{ kind: 'overlap', text: 'Overlaps a, 10:00 PM to 10:15 PM.' }])
  assert.equal(editor.rowNotes([row('a', '21:00', '22:15'), row('b', '22:15', '23:00')]).size, 0, 'back to back is fine')
  assert.equal(editor.rowNotes([row('a', '21:00', '22:15', { stage: 'Main' }), row('b', '22:00', '23:00', { stage: 'Tent' })]).size, 0)
  assert.equal(editor.rowNotes([row('d', '19:00', '21:00', { kind: 'doors' }), row('a', '20:00', '21:00')]).size, 0, 'doors never overlap a set')
})

test('overlaps are told apart: a festival set without a stage says nothing yet, a long set meets every set inside it, one act on two stages is told', () => {
  const unnamed = [row('a', '21:00', '22:15'), row('b', '22:00', '23:00')]
  assert.equal(editor.rowNotes(unnamed, null, true).size, 0)
  assert.equal(editor.rowNotes(unnamed, null, false).size, 2, 'a concert has one stage')
  const long = editor.rowNotes([row('c', '23:30', '00:30', { stage: 'Main' }), row('host', '21:00', '02:00', { stage: 'main ' }), row('b', '22:00', '23:00', { stage: 'Main' })], null, true)
  assert.deepEqual([...long].map(([key, notes]) => [key, notes.length]).sort(), [['b', 1], ['c', 1], ['host', 2]])
  assert.match(long.get('c')[0].text, /Overlaps host on main, 11:30 PM to 12:30 AM\./, 'across midnight')
  const twice = editor.rowNotes([row('a', '21:00', '22:00', { stage: 'Main', entryId: 'l1' }), row('a2', '21:30', '22:30', { stage: 'Tent', entryId: 'l1' }), row('a3', '23:30', '00:30', { stage: 'Tent', entryId: 'l1' })], null, true)
  assert.deepEqual([twice.get('a')[0].text, twice.get('a2')[0].text, twice.has('a3')], ['Also on Tent at this time.', 'Also on Main at this time.', false], 'an act may play again later')
})

test('a festival that opens at noon closes the next morning, also at 4:30 AM; the start another stage ends at is not suggested', () => {
  const noon = '2027-06-12T16:00:00.000Z' // 12:00 PM New York
  assert.equal(editor.dayForClock(noon, '04:30'), NEXT_DAY)
  assert.equal(editor.dayForClock(noon, '05:59'), NEXT_DAY)
  assert.equal(editor.dayForClock(noon, '10:00'), SHOW_DAY)
  assert.equal(editor.dayForClock('2027-06-12T12:00:00.000Z', '05:00'), SHOW_DAY, 'gates of a run that starts at 8 AM')
  const rows = [row('a', '21:00', '22:15', { stage: 'Main' }), row('b', '21:00', '21:45', { stage: 'Tent' }), row('c', '', '', { stage: 'Main' }), row('d', '', '', { stage: 'New' })]
  assert.equal(editor.suggestedStart(rows, 2).clock, '22:15')
  assert.equal(editor.suggestedStart(rows, 3), null)
})

const FEST = [
  { id: 'l1', slot: 0, billed_name: 'Excision', billing: 'Headliner' },
  { id: 'l2', slot: 1, billed_name: 'Excision', billing: 'Headliner', set_tag: 'Detox' },
  { id: 'l3', slot: 2, billed_name: 'Alpha', billing: 'Support', b2b_group: 1 },
  { id: 'l4', slot: 3, billed_name: 'Béta', billing: 'Support', b2b_group: 1 },
  { id: 'l5', slot: 4, billed_name: 'Opener', billing: 'Local' },
]

test('a back-to-back set is one act and a labelled set keeps its label; placing either leaves nothing of it to place', () => {
  const acts = editor.lineupActs(FEST)
  assert.deepEqual(acts.map((act) => [act.id, act.name]), [['l1', 'Excision'], ['l2', 'Excision (Detox)'], ['l3', 'Alpha b2b Béta'], ['l5', 'Opener']])
  const left = (rows) => editor.unplacedActs(acts, rows).map((act) => act.name)
  assert.deepEqual(left([]), ['Opener', 'Alpha b2b Béta', 'Excision (Detox)', 'Excision'])
  assert.deepEqual(left([{ entryId: 'l4', label: 'Beta & Alpha' }, { entryId: 'l1', label: 'Excision' }]), ['Opener', 'Excision (Detox)'], 'linked to either of the two')
  assert.deepEqual(left([{ entryId: '', label: 'beta B2B alpha' }]), ['Opener', 'Excision (Detox)', 'Excision'], 'or typed the other way round')
  const match = (text, rows = [{ key: 'x', entryId: '' }]) => editor.lineupMatch(FEST, rows, 'x', text)?.id ?? null
  assert.deepEqual([match('beta b2b alpha'), match('excision (detox)'), match('Excision'), match('Beta')], ['l3', 'l2', 'l1', 'l4'])
  assert.equal(match('Alpha b2b Beta', [{ key: 'x', entryId: '' }, { key: 'y', entryId: 'l4' }]), null, 'already on another row')
  assert.deepEqual(editor.searchActs(acts, 'beta').map((act) => act.id), ['l3'])
  assert.deepEqual(editor.searchActs(acts, 'exc det').map((act) => act.id), ['l2'])
  const many = Array.from({ length: 5 }, (_, n) => ({ id: `m${n}`, slot: n, billed_name: `${n} ${'x'.repeat(60)}`, billing: 'Support', b2b_group: 2 }))
  assert.ok(editor.lineupActs(many)[0].name.length <= 200, 'a long joint set is offered with a name that can be saved')
})

test('a renamed row says which act it is still linked to, unless its name still holds the artist', () => {
  const stray = (entryId, label) => editor.strayLink(FEST, { kind: 'set', entryId, label })?.name ?? null
  assert.deepEqual([stray('l3', 'Alpha b2b Béta'), stray('l3', 'Beta sunrise set'), stray('l2', 'Detox'), stray('l5', 'Opener (DJ set)'), stray('', 'Anyone'), stray('l5', '')], [null, null, null, null, null, null])
  assert.equal(stray('l5', 'Somebody Else'), 'Opener')
})

test('a changed start is followed by its end and the later sets of its stage, only where they still stand as saved', () => {
  const rows = [row('a', '21:00', '22:00', { stage: 'Main' }), row('b', '22:00', '23:15', { stage: 'Main' }), row('c', '23:30', '00:30', { stage: 'Main' }), row('early', '20:00', '21:00', { stage: 'Main' }), row('t', '22:00', '23:00', { stage: 'Tent' })]
  const saved = new Map(rows.map((one) => [one.key, one]))
  const changed = { ...rows[0], start: '21:20' }
  const now = rows.map((one) => (one.key === 'a' ? changed : one.key === 'b' ? { ...one, end: '23:10' } : one))
  assert.equal(editor.followers(rows, saved, rows[0]), null)
  const follow = editor.followers(now, saved, changed)
  assert.deepEqual([follow.minutes, follow.end, follow.later.map((one) => one.key)], [20, '22:20', ['c']], 'a set already edited by hand is left alone')
  const moved = editor.shiftRow(rows[2], 40, START)
  assert.deepEqual([moved.day, moved.start, moved.end, moved.dayAuto], [NEXT_DAY, '00:10', '01:10', true], 'over midnight it is the next day')
  assert.deepEqual([editor.shiftRow(moved, -40, START).day, editor.shiftRow(moved, -40, START).start], [SHOW_DAY, '23:30'])
  const far = { ...rows[0], start: '17:00' }
  assert.deepEqual(editor.followers([far, ...rows.slice(1)], saved, far).later, [], 'another slot is not a delay')
  assert.equal(editor.followers([{ ...changed, key: 'new' }], saved, { ...changed, key: 'new' }), null)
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
  assert.deepEqual(editor.unplacedActs(editor.lineupActs(lineup), rows).map((a) => a.name), ['Opener', 'Headliner'], 'opener first, placed artists left out')
  assert.deepEqual(editor.unplacedActs(editor.lineupActs(lineup), [{ entryId: '', label: 'opener' }]).map((a) => a.name), ['Support', 'Headliner'], 'a typed name counts as placed')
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
