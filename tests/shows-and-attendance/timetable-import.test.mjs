// Festival timetable import (FT-0174, FT-0332): reading a pasted timetable or a table, matching it to the festival's days, lineups, stages and
// existing sets, and what is saved after approval. Pure rules, then the dialog in the shared jsdom harness with a stubbed schedule route.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const { readTimetable, readDay } = await import(new URL('lib/companion/timetable-text.ts', root).href)
const { dayOf, entriesFor, noChoices, planImport, sameEntries, setWords, stageClashes } = await import(new URL('lib/companion/timetable-import.ts', root).href)

const brief = (sets) => sets.map(({ stage, act: who, label, start, end }) => [stage, who, label, start, end])

// ---- Reading -----------------------------------------------------------------------------------------------------------

test('a pasted timetable: days and stages as headings, ranges with one AM or PM, sets past midnight, special and joint sets, names with numbers', () => {
  const { sets, problems } = readTimetable(`FRIDAY, SEPT 18
Main Stage
9:00 PM - 10:15 PM Alpha b2b Beta (Sunset set)
10:15-11:30pm 2 Chainz
11:30 PM – 12:45 AM Excision
12:45 - 2 AM Closer
The Prehistoric Tent
8pm Blink-182
9.30pm-10.45pm A Tribe Called Quest

Saturday
Gates open 2:00 PM
MAIN STAGE:
3-4:15 PM Gamma @ Forest
Some note
`)
  assert.deepEqual(brief(sets), [
    ['Main Stage', 'Alpha b2b Beta', 'Sunset set', '21:00', '22:15'], ['Main Stage', '2 Chainz', null, '22:15', '23:30'],
    ['Main Stage', 'Excision', null, '23:30', '00:45'], ['Main Stage', 'Closer', null, '00:45', '02:00'],
    ['The Prehistoric Tent', 'Blink-182', null, '20:00', null], ['The Prehistoric Tent', 'A Tribe Called Quest', null, '21:30', '22:45'],
    [null, 'Gates open', null, '14:00', null], ['Forest', 'Gamma', null, '15:00', '16:15'],
  ])
  assert.deepEqual(sets.map((set) => set.day.weekday), [5, 5, 5, 5, 5, 5, 6, 6])
  assert.equal(sets[6].kind, 'doors')
  assert.ok(sets.every((set) => !set.guessed))
  assert.deepEqual(problems, [{ line: 15, text: 'Some note', message: 'No time on this line.' }], 'what cannot be read is reported with its line')
})

test('Show Tracker\'s own copied times read back, also with a stage it does not know', () => {
  const { sets } = readTimetable('Fixture Fest · Fri, Sep 18\n\nDoors 6:00 PM\n7:00 PM – 7:45 PM  Alpha (Raptor Alley)\n8:00 PM  Beta (Detox) (Raptor Alley)', ['Raptor Alley'])
  assert.deepEqual(brief(sets), [[null, 'Doors', null, '18:00', null], ['Raptor Alley', 'Alpha', null, '19:00', '19:45'], ['Raptor Alley', 'Beta', 'Detox', '20:00', null]])
  const unknown = readTimetable('7 PM Alpha (Forest)\n8 PM Beta (Forest)\n9 PM Gamma (Forest)\n10 PM Delta (Detox)')
  assert.deepEqual(unknown.sets.map(({ stage, label }) => [stage, label]), [['Forest', null], ['Forest', null], ['Forest', null], [null, 'Detox']])
})

test('names on their own lines, and clocks without AM or PM: worked out from the running order and marked', () => {
  const { sets, problems } = readTimetable('Day 1\nAlpha\n9:00 - 10:00\nBeta\n10:00 - 11:30\nGamma\n11:30 - 12:30\nDelta\n12:30 - 2:00')
  assert.deepEqual(brief(sets), [[null, 'Alpha', null, '21:00', '22:00'], [null, 'Beta', null, '22:00', '23:30'], [null, 'Gamma', null, '23:30', '00:30'], [null, 'Delta', null, '00:30', '02:00']])
  assert.ok(sets.every((set) => set.guessed && set.day.nth === 1))
  assert.deepEqual(problems, [])
  assert.deepEqual(brief(readTimetable('9:00 PM\nAlpha\n10:00 PM\nBeta').sets).map((set) => set[1]), ['Alpha', 'Beta'], 'the name may stand below its time')
  const whole = readTimetable('Alpha 21:00\nBeta 22:30-00:30\nGamma 01:00').sets
  assert.deepEqual(brief(whole).map(([, , , start, end]) => [start, end]), [['21:00', null], ['22:30', '00:30'], ['01:00', null]])
  assert.ok(whole.every((set) => !set.guessed), 'a 24-hour timetable says so itself')
})

test('tables: CSV with quotes, a table copied from a chat, JSON; a bad row is reported and the others are read', () => {
  const csv = readTimetable('day,stage,artist,start,end,label\n2026-09-18,Main,"Alpha, the first",21:00,22:00,\n,Main,Beta,2026-09-19 00:30,,Sunset\n2026-09-18,Main,Gamma,late,,\n2026-09-18,Main,,21:00,,')
  assert.deepEqual(brief(csv.sets), [['Main', 'Alpha, the first', null, '21:00', '22:00'], ['Main', 'Beta', 'Sunset', '00:30', null]])
  assert.equal(csv.sets[1].startDate, '2026-09-19')
  assert.deepEqual(csv.problems.map(({ line, message }) => [line, message]), [[4, '“late” is not a time.'], [5, 'No act.']])
  assert.deepEqual(brief(readTimetable('| Artist | Time | Stage |\n|---|---|---|\n| Alpha | 9:00 PM - 10 PM | Main |').sets), [['Main', 'Alpha', null, '21:00', '22:00']])
  assert.deepEqual(brief(readTimetable(JSON.stringify({ sets: [{ day: 'Friday', act: 'Alpha', start: '21:00', end: null }] })).sets), [[null, 'Alpha', null, '21:00', null]])
  assert.deepEqual(readDay('Friday Stage'), null)
})

// ---- Matching ----------------------------------------------------------------------------------------------------------

const entry = (n, artist, extra = {}) => ({ artist, position: 'Support', spotify_id: '', spotify_url: '', entry_id: `e${n}`, artist_id: `a${n}`, ...extra })
const item = (id, label, start, extra = {}) => ({ id, show_id: 'fri', kind: 'set', label, entry_id: null, stage: null, starts_at: start, ends_at: null, ...extra })
/** A Friday and a Saturday in New York, gates at 1 PM. */
const days = ({ schedule = [], lineup = [] } = {}) => [
  { showId: 'fri', start: '2026-09-18T17:00:00.000Z', zone: 'America/New_York', lineup, schedule },
  { showId: 'sat', start: '2026-09-19T17:00:00.000Z', zone: 'America/New_York', lineup: [], schedule: [] },
]
const LINEUP = [entry(1, 'Excision'), entry(2, 'Excision', { set_tag: 'Detox' }), entry(3, 'Alpha', { b2b_group: 1 }), entry(4, 'Béta', { b2b_group: 1 }), entry(5, 'Tiësto'), entry(6, 'Sullivan King'), entry(7, 'Gamma'), entry(8, 'Delta')]
const plan = (text, festival, choices = noChoices) => planImport(readTimetable(text, []).sets, festival, choices)

test('a set goes to the festival day it is written under; after midnight it stays with that night, on the next date', () => {
  const { rows, unplaced } = plan('Friday\n11 PM - 12:30 AM Alpha\n1:00 AM Beta\nSat 9/19\n2 PM Gamma\nSunday\n3 PM Delta', days())
  assert.deepEqual(rows.map((row) => [row.showId, row.starts_at, row.ends_at]), [
    ['fri', '2026-09-19T03:00:00.000Z', '2026-09-19T04:30:00.000Z'], ['fri', '2026-09-19T05:00:00.000Z', null], ['sat', '2026-09-19T18:00:00.000Z', null],
  ])
  assert.deepEqual(unplaced.map(({ written }) => written.act), ['Delta'], 'no day is created')
  assert.equal(dayOf({ weekday: 5, month: 9, date: 19 }, days()), null, 'a weekday and a date that disagree are no day')
  const dated = plan('act,start\nAlpha,2026-09-19 00:30\nBeta,2026-09-19 15:00', days())
  assert.deepEqual(dated.rows.map((row) => row.showId), ['fri', 'sat'], 'a start with its own date finds its night')
})

test('a time past midnight says that it is on the next day, once per set', () => {
  const [fri] = days()
  const set = (starts_at, ends_at = null, stage = null) => setWords({ starts_at, ends_at, stage }, fri)
  assert.equal(set('2026-09-19T01:00:00.000Z', '2026-09-19T02:15:00.000Z', 'Main'), '9:00 PM – 10:15 PM · Main')
  assert.equal(set('2026-09-19T03:00:00.000Z', '2026-09-19T04:30:00.000Z'), '11:00 PM – 12:30 AM (next day)')
  assert.equal(set('2026-09-19T05:00:00.000Z', '2026-09-19T06:00:00.000Z', 'Tent'), '1:00 AM (next day) – 2:00 AM · Tent')
  assert.equal(set('2026-09-19T04:00:00.000Z'), '12:00 AM (next day)')
})

test('sets without a day wait until one is chosen', () => {
  assert.equal(plan('9 PM Alpha', days()).withoutDay, 1)
  assert.deepEqual(plan('9 PM Alpha', days(), { ...noChoices, day: 'sat' }).rows.map((row) => row.showId), ['sat'])
})

test('acts link to the lineup: accents aside, a joint set as one, a special set to its own entry; a new act is a name only', () => {
  const { rows } = plan('Friday\n1 PM TIESTO\n2 PM Beta b2b Alpha\n3 PM Excision (Detox)\n5 PM Excision\n6 PM Excision (Sunset set)\n7 PM Nobody Knows', days({ lineup: LINEUP }))
  assert.deepEqual(rows.map((row) => [row.label, row.link?.entryId ?? null, row.status]), [
    ['Tiësto', 'e5', 'new'], ['Alpha b2b Béta', 'e3', 'new'], ['Excision (Detox)', 'e2', 'new'], ['Excision', 'e1', 'new'],
    ['Excision (Sunset set)', null, 'choose'], ['Nobody Knows', null, 'new'],
  ])
  assert.match(rows[5].notes[0], /Not on this day’s lineup/)
})

test('a similar name is a question: it is not saved until it is answered, by a lineup act or by name', () => {
  const festival = days({ lineup: LINEUP })
  const [row] = plan('Friday\n1 PM Sulivan King', festival).rows
  assert.deepEqual([row.status, row.action, row.options.map((option) => option.text)], ['choose', 'skip', ['Sullivan King']])
  const linked = plan('Friday\n1 PM Sulivan King', festival, { ...noChoices, rows: { [row.key]: { link: row.options[0].key } } })
  assert.deepEqual(entriesFor(linked, 'fri').map((saved) => [saved.label, saved.entry_id]), [['Sullivan King', 'e6']])
  const named = plan('Friday\n1 PM Sulivan King', festival, { ...noChoices, rows: { [row.key]: { link: '' } } })
  assert.deepEqual(entriesFor(named, 'fri').map((saved) => [saved.label, saved.entry_id]), [['Sulivan King', null]])
  const apart = plan('Friday\n1 PM Gamma b2b Delta', festival).rows[0]
  assert.deepEqual([apart.status, apart.link, apart.label], ['new', null, 'Gamma b2b Delta'], 'acts the lineup has apart are not joined by the import')
})

test('what is there: the same set is recognized, a missing end is filled in, a different time waits for a decision, nothing else is sent', () => {
  const schedule = [
    item('i1', 'Gamma', '2026-09-18T18:00:00.000Z', { entry_id: 'e7', stage: 'Main Stage', ends_at: '2026-09-18T19:00:00.000Z' }),
    item('i2', 'Delta', '2026-09-18T19:00:00.000Z', { entry_id: 'e8', stage: 'Main Stage' }),
    item('i3', 'Tiësto', '2026-09-18T20:00:00.000Z', { entry_id: 'e5', stage: 'Main Stage', ends_at: '2026-09-18T21:00:00.000Z' }),
    item('i4', 'Somebody else', '2026-09-18T22:00:00.000Z'),
  ]
  const festival = days({ lineup: LINEUP, schedule })
  const text = 'Friday\nMAINSTAGE\n2-3 PM Gamma\n3-4 PM Delta\n4:30 PM Tiesto\n'
  const first = plan(text, festival)
  assert.deepEqual(first.rows.map((row) => [row.item.id, row.status, row.action, row.stage]), [['i1', 'same', 'skip', 'Main Stage'], ['i2', 'fill', 'save', 'Main Stage'], ['i3', 'change', 'skip', 'Main Stage']])
  assert.deepEqual(first.newStages, [])
  assert.deepEqual(entriesFor(first, 'fri'), [{ id: 'i2', kind: 'set', label: 'Delta', entry_id: 'e8', stage: 'Main Stage', starts_at: '2026-09-18T19:00:00.000Z', ends_at: '2026-09-18T20:00:00.000Z' }])
  const key = first.rows[2].key
  const replaced = entriesFor(plan(text, festival, { ...noChoices, rows: { [key]: { action: 'save' } } }), 'fri').at(-1)
  assert.deepEqual([replaced.id, replaced.starts_at, replaced.ends_at], ['i3', '2026-09-18T20:30:00.000Z', '2026-09-18T21:00:00.000Z'], 'an end the text does not give is kept')
  const added = entriesFor(plan(text, festival, { ...noChoices, rows: { [key]: { action: 'add' } } }), 'fri').at(-1)
  assert.equal(added.id, undefined, 'or it is a second set, and the first stays')
  // Imported again after saving, everything is there.
  const after = festival.map((day) => (day.showId === 'fri' ? { ...day, schedule: schedule.map((stored) => (stored.id === 'i2' ? { ...stored, ends_at: '2026-09-18T20:00:00.000Z' } : stored)) } : day))
  assert.deepEqual(plan('Friday\nMAINSTAGE\n2-3 PM Gamma\n3-4 PM Delta', after).rows.map((row) => row.status), ['same', 'same'])
})

test('a line written twice is saved once; an act that plays twice is two sets; a new stage can be named as an old one; clashes are told', () => {
  const schedule = [item('i1', 'Old', '2026-09-18T18:30:00.000Z', { stage: 'Main Stage', ends_at: '2026-09-18T19:30:00.000Z' })]
  const festival = days({ lineup: LINEUP, schedule })
  const text = 'Friday\nMain\n2-3 PM Gamma\n2-3 PM Gamma\n8-9 PM Gamma'
  const first = plan(text, festival)
  assert.deepEqual(first.rows.map((row) => [row.status, row.action]), [['new', 'save'], ['duplicate', 'skip'], ['new', 'save']])
  assert.deepEqual(first.newStages, ['Main'])
  const renamed = plan(text, festival, { ...noChoices, stages: { main: 'Main Stage' } })
  assert.deepEqual([renamed.newStages, renamed.rows[0].stage], [[], 'Main Stage'])
  assert.deepEqual([...stageClashes(renamed, festival[0]).values()], ['Same time as Old on Main Stage.'])
  assert.equal(stageClashes(first, festival[0]).size, 0, 'two stages at one time are a festival')
  assert.equal(sameEntries(schedule, schedule.map((stored) => ({ ...stored, ends_at: '2026-09-18T19:30:00+00:00' }))), true)
  assert.equal(sameEntries(schedule, [{ ...schedule[0], stage: 'Tent' }]), false)
})

// ---- The dialog --------------------------------------------------------------------------------------------------------

async function openImport(t, { server, text, run }) {
  const loadHost = async () => {
    const { TimetableImportDialog } = await import(new URL('components/companion/TimetableImportDialog.tsx', root).href)
    const given = days({ lineup: LINEUP, schedule: server.items.fri })
    return { default: () => createElement(TimetableImportDialog, { festival: 'Fixture Fest', days: given, openDay: 'fri', onClose: () => { server.closed = true }, onSaved: () => { server.reloads = (server.reloads ?? 0) + 1 } }) }
  }
  const route = (day) => (init) => {
    if (init?.method !== 'PUT') return json({ items: server.items[day] })
    if (server.fail === day) return json({ error: 'The lineup changed since you opened the schedule. Reload and try again.' }, 409)
    const body = JSON.parse(init.body)
    server.puts.push([day, body])
    server.items[day] = [...server.items[day].filter((stored) => !body.items.some((saved) => saved.id === stored.id)), ...body.items.map((saved, n) => ({ id: `${day}-new-${n}`, show_id: day, ...saved }))]
    return json({ ok: true, count: body.items.length })
  }
  await mount(t, loadHost, { '/api/shows/fri/schedule': route('fri'), '/api/shows/sat/schedule': route('sat') }, async (view) => {
    const doc = view.window.document
    const button = (label) => [...doc.querySelectorAll('button')].find((b) => b.textContent.replace(/\s+/g, ' ').trim().startsWith(label))
    const press = async (label) => { await act(async () => button(label).click()); await view.settle() }
    await act(async () => {
      const field = doc.querySelector('[role="dialog"] textarea')
      Object.getOwnPropertyDescriptor(view.window.HTMLTextAreaElement.prototype, 'value').set.call(field, text)
      field.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await press('Review')
    await run({ doc, button, press, view })
  })
}
const fresh = (fri = []) => ({ items: { fri, sat: [] }, puts: [] })

test('review, then save: only the approved sets are sent, day by day, and the save can remove nothing', async (t) => {
  const kept = item('i1', 'Gamma', '2026-09-18T18:00:00.000Z', { entry_id: 'e7' })
  const server = fresh([kept])
  await openImport(t, { server, text: 'Friday\n3 PM Gamma\n9-10 PM Tiesto\nSaturday\n5 PM Somebody', run: async ({ doc, press, button }) => {
    const dialog = doc.querySelector('[role="dialog"]')
    assert.match(dialog.textContent, /3 sets read for Fixture Fest/)
    assert.match(dialog.textContent, /Before 2:00 PM.*After 3:00 PM/)
    assert.equal(dialog.querySelector('select[aria-label], .timetable-import-row select').value, 'skip', 'a different time keeps what is there until it is chosen')
    assert.ok(button('Save 2 sets'))
    await press('Save 2 sets')
    assert.deepEqual(server.puts.map(([day, body]) => [day, body.known_ids, body.items.map((saved) => saved.label)]), [['fri', [], ['Tiësto']], ['sat', [], ['Somebody']]])
    assert.ok(server.puts.every(([, body]) => Array.isArray(body.opened.items) && Array.isArray(body.opened.stages)), 'each day says which stages it had loaded')
    assert.ok(server.items.fri.includes(kept))
    assert.equal(server.closed, true)
    assert.equal(server.reloads, 1)
  } })
})

test('times somebody changed during the review are shown again, not overwritten; a day that failed can be tried again without doubling the others', async (t) => {
  const server = fresh()
  await openImport(t, { server, text: 'Friday\n9-10 PM Tiesto\nSaturday\n5 PM Somebody', run: async ({ doc, press }) => {
    server.items.fri = [item('x', 'Tiësto', '2026-09-19T00:00:00.000Z', { entry_id: 'e5' })]
    await press('Save 2 sets')
    assert.equal(server.puts.length, 0)
    assert.match(doc.querySelector('[role="dialog"]').textContent, /The times of Fri, Sep 18 changed during the review/)
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Before 8:00 PM.*After 9:00 PM – 10:00 PM/)
    server.items.fri = []
    await press('Save 1 set')
    // Friday has nothing approved now, so only Saturday is saved.
    assert.deepEqual(server.puts.map(([day]) => day), ['sat'])
  } })
  const failing = { ...fresh(), fail: 'sat' }
  await openImport(t, { server: failing, text: 'Friday\n9-10 PM Tiesto\nSaturday\n5 PM Somebody', run: async ({ doc, press }) => {
    await press('Save 2 sets')
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Saved: Fri, Sep 18\. Sat, Sep 19: The lineup changed/)
    failing.fail = null
    await press('Save 1 set')
    assert.deepEqual(failing.puts.map(([day]) => day), ['fri', 'sat'], 'Friday is recognized as there already')
    assert.equal(failing.closed, true)
  } })
})
