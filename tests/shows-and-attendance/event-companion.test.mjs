// Event Companion (FT-0171 to FT-0174, DEC-624): the pure lifecycle, timetable, status, checklist and navigation rules,
// and the route files. Nothing here reaches Supabase: the session client is a stub that records what it is asked. The
// database rules (member-written timetables, own-only plans and checklists, kept ids, no attendance) are in the
// canonical database suite (tests/db/features/event-companion-database.mjs); the grants in tests/local-auth/localreg.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const SHOW = '17100000-0000-4000-8000-0000000000a1'
const SERIES = '17100000-0000-4000-8000-0000000000b1'
const ITEM = '17100000-0000-4000-8000-0000000000c1'
const USER = '17100000-0000-4000-8000-0000000000d1'

/** A session double: every query and RPC is recorded, and `answer(call)` decides what the awaited builder resolves to. */
globalThis.companionRoutes = { user: { id: USER }, calls: [], answer: () => ({ data: null, error: null }) }
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.companionRoutes
    const supabase = {
      rpc(name, args) { const call = { rpc: name, args }; t.calls.push(call); return Promise.resolve(t.answer(call)) },
      from(table) {
        const call = { table, ops: [] }
        t.calls.push(call)
        const builder = new Proxy({}, { get(_, key) {
          if (key === 'then') return (resolve, reject) => Promise.resolve(t.answer(call)).then(resolve, reject)
          return (...args) => { call.ops.push([key, ...args]); return builder }
        } })
        return builder
      },
    }
    return { user: t.user, supabase }
  }`,
  '@/lib/admin-session.server': `import { getAuthenticatedUser } from '@/lib/supabase/server'
    export const permissionSession = async (permission) => {
      const { user, supabase } = await getAuthenticatedUser()
      const refuse = (status) => ({ ok: false, response: Response.json({ error: 'x' }, { status, headers: { 'Cache-Control': 'private, no-store' } }) })
      return !user ? refuse(401) : (globalThis.companionRoutes.may ?? 'shows.manage') === permission ? { ok: true, supabase } : refuse(403)
    }`,
  '@/lib/companion/read.server': `export const readCompanionNav = async () => globalThis.companionRoutes.nav ?? []
    export const readShowCompanion = async () => ({ status: 'missing' })
    export const readFestivalCompanion = async () => ({ status: 'missing' })`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/page-answers') return { shortCircuit: true, url: 'data:text/javascript,export const useDrawnAt = () => null' }
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const lifecycle = await import('../../lib/show-lifecycle.ts')
const schedule = await import('../../lib/companion/schedule.ts')
const scheduleInputs = await import('../../lib/companion/schedule-schemas.ts')
const status = await import('../../lib/companion/status.ts')
const checklist = await import('../../lib/companion/checklist.ts')
const navigation = await import('../../lib/companion/navigation.ts')
const maps = await import('../../lib/maps.ts')
const scheduleRoute = await import('../../app/api/shows/[id]/schedule/route.ts')
const companionRoute = await import('../../app/api/shows/[id]/companion/route.ts')
const picksRoute = await import('../../app/api/companion/picks/route.ts')
const checklistRoute = await import('../../app/api/companion/checklist/route.ts')
const navRoute = await import('../../app/api/companion/route.ts')

// 8:00 PM Eastern (summer time) on Saturday 12 June 2027.
const START = '2027-06-13T00:00:00.000Z'
const at = (iso) => new Date(iso)
const item = (over) => ({ id: over.id ?? over.label, show_id: SHOW, kind: 'set', entry_id: null, stage: null, ends_at: null, ...over })

// ---- Lifecycle -------------------------------------------------------------------------------------------------------

test('the window opens at 06:00 Eastern on the show day and closes two hours after the default six-hour show', () => {
  assert.deepEqual(lifecycle.showWindow(START), { opensAt: '2027-06-12T10:00:00.000Z', closesAt: '2027-06-13T08:00:00.000Z' })
  // Winter time moves the same wall clock by an hour.
  assert.equal(lifecycle.showWindow('2027-01-16T01:00:00.000Z').opensAt, '2027-01-15T11:00:00.000Z')
})

test('an early-morning start opens twelve hours before; a published timetable sets the end; doors never do', () => {
  // 2:00 AM Eastern: 06:00 that day is after the start, so the window opens 12 hours before it (the evening before).
  assert.equal(lifecycle.showWindow('2027-06-12T06:00:00.000Z').opensAt, '2027-06-11T18:00:00.000Z')
  // 7:00 AM is still early; 8:00 AM and a 2:00 PM matinee open at 06:00 that day, never in the night before.
  assert.equal(lifecycle.showWindow('2027-06-12T11:00:00.000Z').opensAt, '2027-06-11T23:00:00.000Z')
  assert.equal(lifecycle.showWindow('2027-06-12T12:00:00.000Z').opensAt, '2027-06-12T10:00:00.000Z')
  assert.equal(lifecycle.showWindow('2027-06-12T18:00:00.000Z').opensAt, '2027-06-12T10:00:00.000Z')
  const entries = [
    { kind: 'doors', starts_at: '2027-06-12T23:00:00.000Z', ends_at: '2027-06-14T00:00:00.000Z' },
    { kind: 'set', starts_at: '2027-06-13T03:30:00.000Z', ends_at: '2027-06-13T05:30:00.000Z' },
    { kind: 'other', starts_at: '2027-06-13T05:00:00.000Z' }, // no end: counts an hour, to 06:00
  ]
  assert.equal(lifecycle.showWindow(START, entries).closesAt, '2027-06-13T08:00:00.000Z')
  assert.equal(lifecycle.scheduledEnd([{ kind: 'doors', starts_at: START }]), null)
  // A timetable left days after the start (the show was moved earlier) never keeps the companion open past start + 60 h.
  assert.equal(lifecycle.showWindow(START, [{ kind: 'set', starts_at: '2027-06-20T00:00:00.000Z', ends_at: '2027-06-20T02:00:00.000Z' }]).closesAt, '2027-06-15T14:00:00.000Z')
  // A timetable that ends before the start never closes the companion before the show has begun.
  assert.equal(lifecycle.showWindow(START, [{ kind: 'set', starts_at: '2027-06-12T20:00:00.000Z', ends_at: '2027-06-12T21:00:00.000Z' }]).closesAt, '2027-06-13T03:00:00.000Z')
})

test('a festival spans its first opening to its last closing; the phase follows the window and the start', () => {
  const days = [lifecycle.showWindow(START), lifecycle.showWindow('2027-06-14T00:00:00.000Z')]
  assert.deepEqual(lifecycle.combinedWindow(days), { opensAt: '2027-06-12T10:00:00.000Z', closesAt: '2027-06-14T08:00:00.000Z' })
  assert.equal(lifecycle.combinedWindow([]), null)
  const window = days[0]
  assert.equal(lifecycle.companionPhase(START, window, at('2027-06-12T09:59:00Z')), 'upcoming')
  assert.equal(lifecycle.companionPhase(START, window, at('2027-06-12T10:00:00Z')), 'today')
  assert.equal(lifecycle.companionPhase(START, window, at(START)), 'live')
  assert.equal(lifecycle.companionPhase(START, window, at('2027-06-13T08:00:00Z')), 'ended')
  assert.equal(lifecycle.isWindowOpen(window, at('2027-06-13T07:59:00Z')), true)
  assert.equal(lifecycle.isWindowOpen(window, at('2027-06-13T08:00:00Z')), false)
})

test('a festival group\'s days split into editions; the companion is about the current one, never every year at once', () => {
  const day = (date_time, id) => ({ id, date_time })
  const lastYear = [day('2026-06-13T17:00:00.000Z', 'a'), day('2026-06-14T17:00:00.000Z', 'b')]
  const thisYear = [day('2027-06-12T17:00:00.000Z', 'c'), day('2027-06-13T17:00:00.000Z', 'd'), day('2027-06-16T17:00:00.000Z', 'e')]
  const nextWeekend = [day('2027-06-20T17:00:00.000Z', 'f')]
  const all = [...thisYear, ...lastYear, ...nextWeekend]
  assert.deepEqual(lifecycle.festivalEditions(all).map((edition) => edition.map((d) => d.id).join('')), ['ab', 'cde', 'f'])
  assert.deepEqual(lifecycle.currentEdition(all, at('2026-12-01T00:00:00Z')).map((d) => d.id), ['c', 'd', 'e'])
  assert.deepEqual(lifecycle.currentEdition(all, at('2027-06-18T04:00:00Z')).map((d) => d.id), ['c', 'd', 'e']) // within 60 h of the last day
  assert.deepEqual(lifecycle.currentEdition(all, at('2027-06-19T12:00:00Z')).map((d) => d.id), ['f'])
  assert.deepEqual(lifecycle.currentEdition(all, at('2028-01-01T00:00:00Z')).map((d) => d.id), ['f']) // the most recent once all are over
  assert.deepEqual(lifecycle.currentEdition([], at('2027-06-01T00:00:00Z')), [])
})

test('the candidate range covers every start whose window can be open now or open within a day', () => {
  const now = at('2027-06-12T12:00:00Z')
  const { from, to } = lifecycle.candidateStartRange(now)
  // Latest possible opening is 18 hours before a start at 23:59; latest closing 62 hours after the start.
  assert.ok(Date.parse(to) >= now.getTime() + 42 * 3_600_000 - 1)
  assert.ok(Date.parse(from) <= now.getTime() - 62 * 3_600_000)
})

// ---- Timetable -------------------------------------------------------------------------------------------------------

test('the timetable sorts doors first, lists stages in order, and finds what is on now and next', () => {
  const doors = item({ kind: 'doors', label: 'Doors', starts_at: '2027-06-12T23:00:00.000Z' })
  const a = item({ label: 'Alpha', stage: 'Main', starts_at: '2027-06-12T23:00:00.000Z', ends_at: '2027-06-13T00:00:00.000Z' })
  const b = item({ label: 'Bravo', stage: 'Tent', starts_at: '2027-06-12T23:30:00.000Z' })
  const c = item({ label: 'Charlie', stage: 'Tent', starts_at: '2027-06-13T00:30:00.000Z' })
  assert.deepEqual(schedule.sortSchedule([c, b, a, doors]).map((x) => x.label), ['Doors', 'Alpha', 'Bravo', 'Charlie'])
  assert.deepEqual(schedule.stagesOf([c, b, a, doors]), ['Main', 'Tent'])
  // Bravo has no end: it is on until the next entry on its stage starts.
  const live = schedule.nowAndNext([doors, a, b, c], at('2027-06-13T00:15:00Z'))
  assert.deepEqual(live.current.map((x) => x.label), ['Bravo'])
  assert.deepEqual(live.next.map((x) => x.label), ['Charlie'])
  const early = schedule.nowAndNext([doors, a, b, c], at('2027-06-12T22:00:00Z'))
  assert.deepEqual([early.current.length, early.next.map((x) => x.label)], [0, ['Alpha']])
  // An entry without an end and nothing after it on its stage is not "on" after an hour.
  assert.deepEqual(schedule.nowAndNext([c], at('2027-06-13T01:31:00Z')).current, [])
})

test('overlaps and stage changes inside one plan are deterministic warnings', () => {
  const a = item({ id: 'a', label: 'A', stage: 'Main', starts_at: '2027-06-13T00:00:00.000Z', ends_at: '2027-06-13T01:00:00.000Z' })
  const b = item({ id: 'b', label: 'B', stage: 'Tent', starts_at: '2027-06-13T00:30:00.000Z', ends_at: '2027-06-13T01:30:00.000Z' })
  const c = item({ id: 'c', label: 'C', stage: 'Main', starts_at: '2027-06-13T01:45:00.000Z' })
  assert.deepEqual(Object.fromEntries(schedule.overlapsOf([a, b, c])), { a: ['b'], b: ['a'] })
  assert.deepEqual(schedule.stageChanges([c, a, b]).map(({ from, to, minutes }) => [from.id, to.id, minutes]), [['a', 'b', -30], ['b', 'c', 15]])
  // Back-to-back sets meet; they do not overlap.
  const d = item({ id: 'd', label: 'D', starts_at: '2027-06-13T01:00:00.000Z', ends_at: '2027-06-13T02:00:00.000Z' })
  assert.equal(schedule.overlapsOf([a, d]).size, 0)
})

test('times read and enter in the show time zone, including a set that runs past midnight', () => {
  assert.equal(schedule.clockOf(START), '8:00 PM')
  assert.equal(schedule.clockOf('2027-06-13T05:00:00.000Z'), '1:00 AM')
  assert.deepEqual(schedule.editorDays(START), ['2027-06-11', '2027-06-12', '2027-06-13'])
  assert.deepEqual(schedule.editorDays('2027-03-01T01:00:00.000Z'), ['2027-02-27', '2027-02-28', '2027-03-01'])
  assert.deepEqual(schedule.toEditorTime('2027-06-13T03:30:00.000Z'), { day: '2027-06-12', time: '23:30' })
  assert.equal(schedule.fromEditorTime('2027-06-12', '20:00'), START)
  for (const [day, clock] of [['2027-06-12', '24:00'], ['2027-6-12', '20:00'], ['2027-06-12', '8:00'], ['', '']]) assert.equal(schedule.fromEditorTime(day, clock), null)
  assert.equal(schedule.endAfter('2027-06-13T03:30:00.000Z', '2027-06-12', '01:00'), '2027-06-13T05:00:00.000Z')
  assert.equal(schedule.endAfter(START, '2027-06-12', '21:00'), '2027-06-13T01:00:00.000Z')
  // The nights the clocks change: an 11 PM to 3 AM set still ends at 3 AM on the wall clock (5 hours in autumn, 3 in spring).
  assert.equal(schedule.endAfter('2026-11-01T03:00:00.000Z', '2026-10-31', '03:00'), '2026-11-01T08:00:00.000Z')
  assert.equal(schedule.endAfter('2027-03-14T04:00:00.000Z', '2027-03-13', '03:00'), '2027-03-14T07:00:00.000Z')
  assert.deepEqual(schedule.toEditorTime('2026-11-01T08:00:00.000Z'), { day: '2026-11-01', time: '03:00' })
})

test('the request schemas keep to their shape', () => {
  const valid = { kind: 'set', label: ' Alpha ', stage: '', starts_at: START, ends_at: '2027-06-13T01:00:00.000Z', entry_id: ITEM }
  const parsed = scheduleInputs.scheduleItemInput.parse(valid)
  assert.equal(parsed.label, 'Alpha')
  assert.equal(parsed.stage, null)
  for (const bad of [
    { ends_at: START }, { ends_at: '2027-06-12T23:00:00.000Z' }, { kind: 'doors' }, { kind: 'headliner' }, { label: '   ' },
    { label: 'x'.repeat(201) }, { stage: 'x'.repeat(81) }, { starts_at: '2027-06-12 20:00' }, { entry_id: 'nope' }, { show_id: SHOW },
  ]) assert.equal(scheduleInputs.scheduleItemInput.safeParse({ ...valid, ...bad }).success, false, JSON.stringify(bad))
  assert.deepEqual(scheduleInputs.scheduleSaveInput.parse({ items: [] }), { items: [], known_ids: [], renames: [] })
  assert.equal(scheduleInputs.scheduleSaveInput.safeParse({ items: Array.from({ length: 301 }, () => valid) }).success, false)
  assert.deepEqual(scheduleInputs.dayOfDetailsInput.parse({ details: '   ', auto_tab: true }), { details: null, auto_tab: true })
  assert.equal(scheduleInputs.dayOfDetailsInput.parse({ details: ' Gate B ', auto_tab: false }).details, 'Gate B')
  assert.equal(scheduleInputs.dayOfDetailsInput.safeParse({ details: 'x'.repeat(2001), auto_tab: true }).success, false)
  assert.equal(scheduleInputs.dayOfDetailsInput.safeParse({ details: 'x', auto_tab: true, hidden: true }).success, false)
})

// ---- Status ----------------------------------------------------------------------------------------------------------

test('the status line is quiet before the day, counts down to the doors or the start, then says what is on', () => {
  assert.equal(status.untilText(30_000), 'in under a minute')
  assert.equal(status.untilText(45 * 60_000), 'in 45 min')
  assert.equal(status.untilText(135 * 60_000), 'in 2 h 15 min')
  assert.equal(status.untilText(120 * 60_000), 'in 2 h')
  assert.equal(status.untilText(30 * 3_600_000), 'in 1 day')
  assert.equal(status.dayWord(START, at('2027-06-12T16:00:00Z')), 'Tonight')
  assert.equal(status.dayWord('2027-06-12T18:00:00.000Z', at('2027-06-12T12:00:00Z')), 'Today')
  assert.equal(status.dayWord(START, at('2027-06-11T16:00:00Z')), 'Tomorrow')
  assert.equal(status.dayWord(START, at('2027-06-13T16:00:00Z')), 'Yesterday')
  assert.equal(status.dayWord(START, at('2027-06-01T16:00:00Z')), 'Sat, Jun 12')

  const window = lifecycle.showWindow(START)
  const doors = item({ kind: 'doors', label: 'Doors', starts_at: '2027-06-12T23:00:00.000Z' })
  const alpha = item({ label: 'Alpha', stage: 'Main', starts_at: START, ends_at: '2027-06-13T01:00:00.000Z' })
  const line = (now, entries = [doors, alpha]) => status.companionHeadline(START, window, entries, at(now))
  assert.equal(line('2027-06-11T16:00:00Z'), null) // before the window: the page already names the day
  assert.deepEqual(line('2027-06-12T21:00:00Z'), { text: 'Doors open in 2 h', tone: 'neutral' })
  assert.deepEqual(line('2027-06-12T23:30:00Z'), { text: 'Doors are open. The show starts in 30 min.', tone: 'live' })
  assert.deepEqual(line('2027-06-12T21:00:00Z', []), { text: 'Starts in 3 h', tone: 'neutral' })
  assert.deepEqual(line('2027-06-13T00:30:00Z'), { text: 'On now: Alpha (Main)', tone: 'live' })
  assert.deepEqual(line('2027-06-13T02:00:00Z'), { text: 'The show is on.', tone: 'live' })
  assert.equal(line('2027-06-13T08:00:00Z').tone, 'ended')
})

// ---- Checklist -------------------------------------------------------------------------------------------------------

test('the checklist lists the ticket line, the three built-in items, then the member\'s own in the order added', () => {
  const rows = [
    { id: 'z', builtin: null, label: 'Second', done: false, created_at: '2027-06-01T00:00:02Z' },
    { id: 'y', builtin: 'policies', label: null, done: true, created_at: '2027-06-01T00:00:00Z' },
    { id: 'x', builtin: null, label: 'First', done: true, created_at: '2027-06-01T00:00:01Z' },
  ]
  const lines = checklist.checklistLines(rows, { done: false, label: 'Get your ticket' })
  assert.deepEqual(lines.map((line) => [line.kind, line.label, line.done]), [
    ['tickets', 'Get your ticket', false],
    ['builtin', 'Plan the trip there and back', false],
    ['builtin', 'Check the bag and ID policy', true],
    ['builtin', 'Phone charged, ID and earplugs', false],
    ['custom', 'First', true],
    ['custom', 'Second', false],
  ])
  assert.deepEqual(checklist.checklistProgress(lines), { done: 2, total: 6 })
  assert.equal(checklist.checklistLines([], null).length, 3)
})

test('the checklist requests accept a built-in tick or an own reminder for one show (a festival edition uses its first day)', () => {
  const ok = (value) => checklist.checklistCreateInput.safeParse(value).success
  assert.equal(ok({ target: { show_id: SHOW }, builtin: 'transport', done: true }), true)
  assert.equal(ok({ target: { show_id: SHOW }, label: 'Bring a poncho' }), true)
  assert.equal(ok({ target: { series_id: SERIES }, label: 'x' }), false)
  assert.equal(ok({ target: { show_id: SHOW, series_id: SERIES }, label: 'x' }), false)
  assert.equal(ok({ target: { show_id: SHOW }, builtin: 'tickets', done: true }), false)
  assert.equal(ok({ target: { show_id: SHOW }, label: '   ' }), false)
  assert.equal(ok({ target: { show_id: SHOW }, label: 'x'.repeat(121) }), false)
  assert.equal(ok({ target: { show_id: SHOW }, label: 'x', builtin: 'transport', done: true }), false)
  assert.equal(checklist.checklistUpdateInput.safeParse({ id: ITEM, done: true, label: 'x' }).success, false)
})

// ---- Navigation ------------------------------------------------------------------------------------------------------

test('the navigation offers one entry: the open show or festival, and with several open the one that is on now or starts next', async () => {
  const { companionEntry, isCompanionPath } = await import('../../components/companion/useCompanionNav.ts')
  const show = { kind: 'show', id: SHOW, title: 'Night', href: '/shows/night/day', ...lifecycle.showWindow(START) }
  const festival = { kind: 'festival', id: SERIES, title: 'Fest', href: '/series/fest/festival', ...lifecycle.showWindow('2027-06-12T18:00:00.000Z') }
  assert.equal(companionEntry([show, festival], at('2027-06-12T09:00:00Z')), null)
  assert.deepEqual(companionEntry([show], at('2027-06-12T12:00:00Z')), { href: '/shows/night/day', label: 'Concert', kind: 'show' })
  assert.deepEqual(companionEntry([festival], at('2027-06-12T12:00:00Z')), { href: '/series/fest/festival', label: 'Festival', kind: 'festival' })
  // Both open: one tab, named for the leading event (no launch windows here, so the one whose companion opened first).
  const both = companionEntry([show, festival], at('2027-06-12T12:00:00Z'))
  assert.ok(both.label === 'Concert' || both.label === 'Festival', 'never "Today": a name for the event')
  assert.equal(both.href, both.kind === 'show' ? '/shows/night/day' : '/series/fest/festival')
  assert.equal(companionEntry([show], at('2027-06-13T08:00:00Z')), null)
  for (const path of ['/companion', '/shows/night/day', '/series/fest/festival']) assert.equal(isCompanionPath(path), true, path)
  for (const path of ['/shows', '/shows/night', '/shows/night/day/extra', '/series/fest']) assert.equal(isCompanionPath(path), false, path)
})

test('companion addresses use the slug, and show pages offer the link until a day after the start', () => {
  assert.equal(navigation.showCompanionPath({ id: SHOW, slug: 'night' }), '/shows/night/day')
  assert.equal(navigation.showCompanionPath({ id: SHOW, slug: null }), `/shows/${SHOW}/day`)
  assert.equal(navigation.festivalCompanionPath({ id: SERIES, slug: 'fest' }), '/series/fest/festival')
  assert.equal(navigation.offersCompanionLink(START, at('2027-06-13T23:59:00Z')), true)
  assert.equal(navigation.offersCompanionLink(START, at('2027-06-14T00:00:00Z')), false)
})

test('the doorway of a show or a festival edition follows the lifecycle, and editions stay apart (FT-0379, DR-470)', () => {
  const day = (id, start) => ({ id, date_time: start })
  const { companionDoor, festivalDoor, editionOfShow } = navigation
  // 10 PM in Los Angeles is 1 AM Eastern: it opens twelve hours before, at 10 AM there, and stays a day after the start.
  const late = [day('la', '2027-06-13T05:00:00Z')]
  assert.deepEqual(companionDoor(late, at('2027-06-12T16:59:00Z')), { opensAt: '2027-06-12T17:00:00.000Z', open: false })
  assert.equal(companionDoor(late, at('2027-06-12T17:00:00Z')).open, true)
  assert.equal(companionDoor(late, at('2027-06-14T04:59:00Z')).open, true)
  assert.equal(companionDoor(late, at('2027-06-14T05:00:00Z')), null)
  assert.equal(companionDoor([], at('2027-06-14T05:00:00Z')), null)

  const last = [day('a', '2026-06-12T20:00:00Z'), day('b', '2026-06-13T20:00:00Z')]
  const next = [day('c', '2027-06-11T20:00:00Z'), day('d', '2027-06-12T18:00:00Z'), day('e', '2027-06-13T02:00:00Z'), day('f', '2027-06-13T20:00:00Z')]
  const group = [...next, ...last]
  assert.deepEqual(editionOfShow(group, 'e').map((one) => one.id), ['c', 'd', 'e', 'f'])
  assert.deepEqual(editionOfShow(group, 'a').map((one) => one.id), ['a', 'b'])
  assert.deepEqual(editionOfShow(group, 'none'), [])
  // Months before: last year's days opened long ago, this edition has not.
  assert.deepEqual(festivalDoor(group, at('2027-01-01T12:00:00Z')), { opensAt: '2027-06-11T10:00:00.000Z', open: false })
  // From the first day's morning to a day after the last start, the nights between included, from every day of it.
  for (const when of ['2027-06-11T10:00:00Z', '2027-06-12T09:00:00Z', '2027-06-14T19:59:00Z']) {
    assert.equal(festivalDoor(group, at(when)).open, true, when)
    assert.equal(companionDoor(editionOfShow(group, 'f'), at(when)).open, true, when)
  }
  assert.equal(festivalDoor(group, at('2027-06-14T20:00:00Z')), null)
})

test('map links are plain searches built from the venue\'s own text, in Google Maps and Apple Maps', () => {
  const venue = { name: 'The  Hall', address: '1 Main St', city: 'Boston' }
  assert.equal(maps.mapsSearchUrl(venue), 'https://www.google.com/maps/search/?api=1&query=The+Hall%2C+1+Main+St%2C+Boston')
  assert.equal(maps.appleMapsUrl(venue), 'https://maps.apple.com/?q=The+Hall%2C+1+Main+St%2C+Boston')
  assert.equal(maps.appleMapsUrl({ name: 'Boston', city: 'Boston' }), 'https://maps.apple.com/?q=Boston')
})

// ---- Routes ----------------------------------------------------------------------------------------------------------

const reset = (over = {}) => { globalThis.companionRoutes = { user: { id: USER }, calls: [], answer: () => ({ data: null, error: null }), ...over } }
const request = (method, body, path = '/api/companion') => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})
const showContext = (id = SHOW) => ({ params: Promise.resolve({ id }) })
const calls = () => globalThis.companionRoutes.calls

test('every companion route refuses a signed-out caller before asking anything, and never caches', async () => {
  reset({ user: null })
  const responses = [
    await navRoute.GET(),
    await scheduleRoute.PUT(request('PUT', { items: [] }), showContext()),
    await companionRoute.GET(request('GET'), showContext()),
    await companionRoute.PUT(request('PUT', { details: null, auto_tab: true }), showContext()),
    await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: true })),
    await checklistRoute.POST(request('POST', { target: { show_id: SHOW }, label: 'x' })),
    await checklistRoute.PATCH(request('PATCH', { id: ITEM, done: true })),
    await checklistRoute.DELETE(request('DELETE', undefined, `/api/companion/checklist?id=${ITEM}`)),
  ]
  for (const response of responses) {
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  }
  assert.deepEqual(calls(), [])
})

test('saving a timetable sends validated entries and the loaded ids to the database function', async () => {
  reset({ answer: () => ({ data: 1, error: null }) })
  const entry = { kind: 'set', label: 'Alpha', starts_at: START }
  const response = await scheduleRoute.PUT(request('PUT', { items: [entry], known_ids: [ITEM] }), showContext())
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, count: 1 })
  assert.deepEqual(calls(), [{ rpc: 'save_show_schedule', args: { p_show_id: SHOW, p_items: [{ ...entry, stage: null, entry_id: null, ends_at: null }], p_known_ids: [ITEM] } }])

  // MIG-148: what the editor had loaded goes along, and only then the save that compares it; a conflict is told as the database words it.
  const opened = { items: [{ id: ITEM, stage: 'Harbor' }], stages: ['Harbor', 'Pier Tent'] }
  reset({ answer: () => ({ data: 1, error: null }) })
  assert.equal((await scheduleRoute.PUT(request('PUT', { items: [entry], known_ids: [ITEM], opened }), showContext())).status, 200)
  assert.deepEqual([calls()[0].rpc, calls()[0].args.p_renames, calls()[0].args.p_opened], ['save_show_schedule_opened', [], opened])
  for (const wrong of [{ items: [] }, { ...opened, stages: [''] }, { ...opened, items: [{ id: 'x', stage: null }] }, { ...opened, more: 1 }]) {
    assert.equal((await scheduleRoute.PUT(request('PUT', { items: [entry], opened: wrong }), showContext())).status, 400)
  }
  // MIG-146, MIG-147: a renamed stage is said, so every day of the edition and its colour follow; that function is asked only then.
  reset({ answer: () => ({ data: 1, error: null }) })
  assert.equal((await scheduleRoute.PUT(request('PUT', { items: [{ ...entry, stage: 'Harbor' }], known_ids: [], renames: [{ from: ' Harbor Stage ', to: 'Harbor' }] }), showContext())).status, 200)
  assert.deepEqual([calls()[0].rpc, calls()[0].args.p_renames], ['save_show_schedule_renamed', [{ from: 'Harbor Stage', to: 'Harbor' }]])
  for (const renames of [[{ from: '', to: 'A' }], [{ from: 'A' }], [{ from: 'A', to: 'B', color: '#fff' }], [{ from: 'A', to: 'B', join: 'yes' }], 'A']) {
    reset()
    assert.equal((await scheduleRoute.PUT(request('PUT', { items: [entry], renames }), showContext())).status, 400)
    assert.deepEqual(calls(), [])
  }

  reset()
  assert.equal((await scheduleRoute.PUT(request('PUT', { items: [entry] }), showContext('not-a-uuid'))).status, 400)
  assert.equal((await scheduleRoute.PUT(request('PUT', '{'), showContext())).status, 400)
  assert.equal((await scheduleRoute.PUT(request('PUT', { items: [{ ...entry, kind: 'doors', entry_id: ITEM }] }), showContext())).status, 400)
  assert.deepEqual(calls(), [])
})

test('database refusals become plain answers: members 403, a stale edit 409 with its reason, bad input 400', async () => {
  const refused = async (error) => {
    reset({ answer: () => ({ data: null, error }) })
    const response = await scheduleRoute.PUT(request('PUT', { items: [] }), showContext())
    return [response.status, (await response.json()).error]
  }
  assert.deepEqual(await refused({ code: '42501', message: 'permission denied for table show_schedule_items' }), [403, 'Only members can change the times.'])
  assert.deepEqual(await refused({ code: 'PT409', hint: 'companion', message: 'An entry was removed by someone else. Reload and try again.' }), [409, 'An entry was removed by someone else. Reload and try again.'])
  assert.deepEqual(await refused({ code: '22023', hint: 'companion', message: 'An entry must be within a day of the show.' }), [400, 'An entry must be within a day of the show.'])
  // A built-in PostgreSQL message with the same code is never shown.
  assert.deepEqual(await refused({ code: '22023', message: 'invalid parameter value for "internal_setting"' }), [400, 'Invalid details'])
  assert.deepEqual(await refused({ code: 'PT409', message: 'raw detail' }), [409, 'This changed since you opened it. Reload and try again.'])
  assert.deepEqual(await refused({ code: 'P0002', message: 'x' }), [404, 'Show not found'])
  assert.deepEqual(await refused({ code: '23514', message: 'new row violates check constraint "secret"' }), [400, 'Invalid details'])
  assert.deepEqual(await refused({ code: 'XX000', message: 'internal detail' }), [500, 'Could not save the schedule'])
})

test('day-of information: the switch is stored as its opposite, hidden, and the text is trimmed', async () => {
  reset()
  assert.equal((await companionRoute.PUT(request('PUT', { details: '  Gate B  ', auto_tab: false }), showContext())).status, 200)
  assert.deepEqual(calls(), [{ rpc: 'save_show_companion', args: { p_show_id: SHOW, p_details: 'Gate B', p_hidden: true } }])
  // One of the two alone: the other is not written, so what somebody else did to it stays.
  for (const [sent, written] of [[{ details: ' Gate C ' }, { details: 'Gate C' }], [{ details: null }, { details: null }], [{ auto_tab: true }, { hidden: false }]]) {
    reset({ answer: () => ({ data: [{ show_id: SHOW }], error: null }) })
    assert.equal((await companionRoute.PUT(request('PUT', sent), showContext())).status, 200)
    assert.deepEqual(calls().map(({ table, ops }) => [table, ops[0]]), [['show_companion', ['update', written]]])
  }
  reset()
  assert.equal((await companionRoute.PUT(request('PUT', {}), showContext())).status, 400)
  assert.deepEqual(calls(), [])
  globalThis.companionRoutes.may = 'groups.manage'
  assert.equal((await companionRoute.PUT(request('PUT', { details: 'x', auto_tab: true }), showContext())).status, 403, 'only with the permission to manage shows')
  delete globalThis.companionRoutes.may
  assert.deepEqual(calls(), [])
  assert.equal((await companionRoute.GET(request('GET'), showContext())).status, 404)
})

test('planning a set writes only the member\'s own row; a repeat is the state asked for; a vanished set is 409', async () => {
  reset()
  assert.equal((await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: true }))).status, 200)
  assert.deepEqual(calls(), [{ table: 'companion_set_picks', ops: [['insert', { user_id: USER, item_id: ITEM }]] }])
  reset({ answer: () => ({ data: null, error: { code: '23505' } }) })
  assert.equal((await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: true }))).status, 200)
  reset({ answer: () => ({ data: null, error: { code: '42501' } }) })
  assert.equal((await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: true }))).status, 409)
  reset()
  assert.equal((await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: false }))).status, 200)
  assert.deepEqual(calls()[0].ops, [['delete'], ['eq', 'user_id', USER], ['eq', 'item_id', ITEM]])
  reset()
  assert.equal((await picksRoute.PUT(request('PUT', { item_id: ITEM, planned: true, user_id: 'someone' }))).status, 400)
  assert.deepEqual(calls(), [])
})

test('the checklist: a built-in tick updates or inserts the member\'s own row, reminders stop at twenty, built-ins are never deleted', async () => {
  reset({ answer: (call) => (call.ops[0]?.[0] === 'select' ? { data: { id: ITEM }, error: null } : { data: null, error: null }) })
  assert.equal((await checklistRoute.POST(request('POST', { target: { show_id: SHOW }, builtin: 'transport', done: true }))).status, 200)
  assert.deepEqual(calls().map((call) => call.ops.map(([op]) => op)), [['select', 'eq', 'eq', 'eq', 'maybeSingle'], ['update', 'eq']])
  assert.deepEqual(calls()[0].ops.slice(1, 4), [['eq', 'user_id', USER], ['eq', 'show_id', SHOW], ['eq', 'builtin', 'transport']])

  reset()
  assert.equal((await checklistRoute.POST(request('POST', { target: { show_id: SHOW }, builtin: 'essentials', done: true }))).status, 200)
  assert.deepEqual(calls()[1].ops[0], ['insert', { user_id: USER, show_id: SHOW, builtin: 'essentials', done: true }])

  reset({ answer: (call) => (call.ops[0]?.[0] === 'select' ? { data: null, count: 20, error: null } : { data: null, error: null }) })
  assert.equal((await checklistRoute.POST(request('POST', { target: { show_id: SHOW }, label: 'One more' }))).status, 409)
  assert.equal(calls().length, 1)

  reset({ answer: (call) => (call.ops[0]?.[0] === 'select' ? { data: null, count: 3, error: null } : { data: { id: ITEM, builtin: null, label: 'Poncho', done: false, created_at: 'now' }, error: null }) })
  const created = await checklistRoute.POST(request('POST', { target: { show_id: SHOW }, label: ' Poncho ' }))
  assert.equal(created.status, 201)
  assert.deepEqual(calls()[1].ops[0], ['insert', { user_id: USER, show_id: SHOW, label: 'Poncho' }])

  reset({ answer: () => ({ data: [], error: null }) })
  assert.equal((await checklistRoute.PATCH(request('PATCH', { id: ITEM, done: true }))).status, 404)
  reset({ answer: () => ({ data: [{ id: ITEM }], error: null }) })
  assert.equal((await checklistRoute.DELETE(request('DELETE', undefined, `/api/companion/checklist?id=${ITEM}`))).status, 200)
  assert.deepEqual(calls()[0].ops, [['delete'], ['eq', 'id', ITEM], ['eq', 'user_id', USER], ['is', 'builtin', null], ['select', 'id']])
  reset({ answer: () => ({ data: [], error: null }) })
  assert.equal((await checklistRoute.DELETE(request('DELETE', undefined, `/api/companion/checklist?id=${ITEM}`))).status, 404)
  reset()
  assert.equal((await checklistRoute.DELETE(request('DELETE', undefined, '/api/companion/checklist?id=x'))).status, 400)
})

test('the navigation route answers the member\'s companions, never cached', async () => {
  reset({ nav: [{ kind: 'show', id: SHOW }] })
  const response = await navRoute.GET()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { events: [{ kind: 'show', id: SHOW }] })
})

test('the festival ticket line: one secured day satisfies the requirement, the count stays honest, nobody is marked secured by another day', async () => {
  const { festivalTicketLine } = await import('../../lib/companion/festival-ticket-line.ts')
  const day = (myStatus, ticket) => ({ show: { myStatus, myTicket: ticket ? { status: ticket } : null } })
  assert.equal(festivalTicketLine([day('maybe', 'secured')]), null, 'no day the member is Going to: nothing to say')
  assert.deepEqual(festivalTicketLine([day('going', 'secured')]), { done: true, label: 'Ticket secured' }, 'a single day')
  assert.deepEqual(festivalTicketLine([day('going', 'secured'), day('going', 'not_yet'), day('going', null)]), { done: true, label: 'Tickets secured for 1 of 3 days' }, 'one of three')
  assert.deepEqual(festivalTicketLine([day('going', 'secured'), day('going', 'secured'), day('going', 'not_yet')]), { done: true, label: 'Tickets secured for 2 of 3 days' }, 'partial')
  assert.deepEqual(festivalTicketLine([day('going', 'secured'), day('going', 'secured')]), { done: true, label: 'Tickets secured for all 2 days' }, 'full')
  assert.deepEqual(festivalTicketLine([day('going', 'not_yet'), day('going', null)]), { done: false, label: 'Tickets secured for 0 of 2 days' }, 'none')
  assert.deepEqual(festivalTicketLine([day('going', 'secured'), day('not_going', 'secured')]), { done: true, label: 'Ticket secured' }, 'a day not going to is not counted')
})
