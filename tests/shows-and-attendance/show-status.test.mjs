// Postponed, cancelled and rescheduled shows (FT-0293): what the state means everywhere, its words, the calendar entry, the notices, and that every
// read of shows takes it into account. What the database does is in tests/db/features/show-lifecycle-database.mjs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import '../helpers/app/load-app-typescript.mjs'
import { memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const lifecycle = await import('../../lib/show-lifecycle.ts')
const words = await import('../../lib/show-lifecycle-text.ts')
const { isAhead, isAttended, tookPlace } = await import('../../lib/attendance.ts')
const calendar = await import('../../lib/calendar.ts')
const { feedShowToEvent } = await import('../../lib/calendar-feed.ts')
const { countMonths, monthsAfterAnswers, monthSummary } = await import('../../lib/show-months.ts')
const { isSeriesArchived } = await import('../../lib/series.ts')
const { companionDoor } = await import('../../lib/companion/navigation.ts')
const { festivalTicketLine } = await import('../../lib/companion/festival-ticket-line.ts')
const { STATUS_ACTIONS } = await import('../../lib/show-editor/status-actions.ts')
const { formatShowAsText } = await import('../../lib/show-share.ts')
const { processShowChanges } = await import('../../lib/notifications/consumers/show-changes.ts')

const NOW = new Date('2027-07-09T15:00:00Z')
const PAST = '2027-06-01T00:00:00Z', AHEAD = '2027-08-01T00:00:00Z'
const show = (date_time, lifecycle_status = null, extra = {}) => ({ date_time, lifecycle_status, ...extra })
const OFF = ['postponed', 'cancelled']

test('one state: what is stored wins, everything else follows from time', () => {
  const state = (row) => lifecycle.showState(row, NOW)
  assert.deepEqual([state(show(AHEAD)), state(show('2027-07-09T13:00:00Z')), state(show(PAST))], ['upcoming', 'active', 'completed'])
  for (const status of OFF) for (const start of [PAST, AHEAD]) {
    const row = show(start, status)
    assert.equal(state(row), status)
    assert.deepEqual([lifecycle.goesAhead(row), tookPlace(row, NOW), isAhead(row, NOW), isAttended(row, 'going', NOW)], [false, false, false, false], `${status} ${start}`)
  }
  assert.equal(state({ date_time: AHEAD }), 'upcoming', 'a row from before the column takes place')
  assert.deepEqual([lifecycle.wasRescheduled(show(AHEAD, null, { rescheduled_from: PAST })), lifecycle.wasRescheduled(show(AHEAD, 'cancelled', { rescheduled_from: PAST }))], [true, false])
  assert.deepEqual([show(PAST, 'postponed'), show(AHEAD, 'cancelled'), show(PAST, 'cancelled'), show(AHEAD)].map((row) => lifecycle.isPending(row, NOW)), [true, true, false, false],
    'a postponed show is news until it has a date, a cancelled one until its day')
})

test('the words: a badge, what stands for the date, and a sentence', () => {
  assert.deepEqual([show(AHEAD, 'postponed'), show(AHEAD, 'cancelled'), show(AHEAD, null, { rescheduled_from: PAST }), show(AHEAD)].map((row) => words.statusLabel(row)), ['Postponed', 'Cancelled', 'New date', null])
  assert.equal(words.statusLabel(show(PAST, null, { rescheduled_from: PAST }), false), null, 'after the show nobody needs to know that it moved')
  assert.equal(words.dateInstead(show(AHEAD)), null)
  assert.match(words.dateInstead(show(AHEAD, 'postponed')), /^New date to be announced, was \w+/)
  assert.match(words.dateInstead(show(AHEAD, 'cancelled')), /^Was \w+/)
  for (const status of OFF) assert.match(words.statusSentence(show(AHEAD, status)), /Your answer, ticket and expenses are kept\.$/)
  const some = [show(AHEAD), show(AHEAD, 'cancelled'), show(PAST, 'postponed'), show(PAST, 'cancelled')]
  assert.equal(words.offDates(some), '2 cancelled, 1 postponed')
  assert.deepEqual([words.countWords(words.showCounts(some)), words.countWords(words.showCounts(some.slice(1, 2)), 'day'), words.countWords(words.showCounts([]))], ['1 show, 2 cancelled, 1 postponed', '1 cancelled', '0 shows'])
  assert.equal(words.offDates([show(AHEAD)]), '')
  const text = formatShowAsText({ id: 'x', title: 'Night', time_local: '20:00', venue: 'Hall', city: 'Boston', ...show(AHEAD, 'postponed') }, 'https://app.example.test')
  assert.match(text, /Postponed\. New date to be announced/, 'copied text never passes the old date on as the date')
})

test('lists and groups: listed where it was, counted for nobody', () => {
  const at = (id, status, myStatus = 'going') => ({ id, venue_time_zone: null, myStatus, ...show('2027-06-02T00:00:00Z', status) })
  assert.deepEqual(countMonths([at('a', null), at('b', 'cancelled')]), [{ month: '2027-06', shows: 1, mine: 1, cancelled: 1 }], 'a cancelled show is counted apart')
  assert.deepEqual(countMonths([at('b', 'cancelled')]), [{ month: '2027-06', shows: 0, mine: 0, cancelled: 1 }], 'and keeps its month')
  assert.deepEqual([monthSummary({ month: '2027-06', shows: 9, mine: 2, cancelled: 1 }, true), monthSummary({ month: '2027-06', shows: 0, mine: 0, cancelled: 1 }, true)], ['9 shows, 1 cancelled, you went to 2', '1 cancelled'])
  // One more Maybe turned into Went moves the member's part and leaves the cancelled one where it is.
  const list = [at('a', null, 'maybe'), at('b', 'cancelled')]
  assert.deepEqual(monthsAfterAnswers(countMonths(list), [{ ...list[0], myStatus: 'going' }, list[1]], new Map([['a', 'maybe'], ['b', 'going']]), () => true, true), [{ month: '2027-06', shows: 1, mine: 1, cancelled: 1 }])
  assert.equal(isSeriesArchived({ show_count: 2, last_date: PAST }, NOW), true)
  assert.equal(isSeriesArchived({ show_count: 2, last_date: PAST, postponed: 1 }, NOW), false, 'a group that waits for a new date is not over')
})

test('festivals: only the days that take place open the mode and need a ticket', () => {
  const today = '2027-07-09T23:00:00Z'
  assert.ok(companionDoor([show(today)], NOW)?.open)
  for (const status of OFF) assert.equal(companionDoor([show(today, status)], NOW), null, status)
  assert.ok(companionDoor([show(today, 'cancelled'), show('2027-07-10T23:00:00Z')], NOW), 'the other day still has its door')
  const day = (status, ticket) => ({ show: { myStatus: 'going', myTicket: { status: ticket }, lifecycle_status: status } })
  assert.deepEqual(festivalTicketLine([day(null, 'secured'), day('cancelled', 'not_yet')]), { done: true, label: 'Ticket secured' })
  assert.equal(festivalTicketLine([day('postponed', 'secured')]), null)
})

test('calendar: the same entry says that the show is off and leaves the time free', () => {
  const row = { id: '10000000-0000-4000-8000-000000000001', title: 'Night', venue: 'Hall', city: 'Boston', date_time: AHEAD, time_local: '20:00' }
  const plain = feedShowToEvent(row, 'https://app.example.test')
  for (const status of OFF) {
    const event = feedShowToEvent({ ...row, lifecycle_status: status }, 'https://app.example.test')
    assert.equal(event.uid, plain.uid, 'the identifier stays, so a calendar marks its entry instead of adding one')
    const text = calendar.serializeCalendar([event], NOW)
    assert.match(text, new RegExp(`UID:show-${row.id}\\r\\n[\\s\\S]*STATUS:CANCELLED\\r\\nTRANSP:TRANSPARENT\\r\\nSUMMARY:${words.STATUS_LABELS[status]}: Night`))
    assert.equal(calendar.showToCalendarEvent({ ...row, created_at: '', lifecycle_status: status }).title, event.title, 'the single export says the same')
  }
  assert.doesNotMatch(calendar.serializeCalendar([plain], NOW), /STATUS|TRANSP/, 'every other entry is what it was')
})

test('an administrator is offered what makes sense, and is told what it does', () => {
  const offered = (row) => STATUS_ACTIONS.filter((choice) => choice.offered(row)).map((choice) => choice.value)
  assert.deepEqual(offered(show(AHEAD)), ['reschedule', 'postpone', 'cancel'])
  assert.deepEqual(offered(show(AHEAD, 'postponed')), ['reschedule', 'cancel', 'restore'])
  assert.deepEqual(offered(show(PAST, 'cancelled')), ['reschedule', 'postpone', 'restore'])
  for (const choice of STATUS_ACTIONS) for (const started of [true, false]) assert.ok(choice.effect(show(AHEAD), started).length > 20)
})

// ---- Notices ----------------------------------------------------------------------------------------------------------------------

const [ADA, BEN, CAL] = [1, 2, 3].map(synthetic)
const SHOW = 'b0000000-0000-4000-8000-000000000001'
const before = { date_time: AHEAD, venue: 'Main Hall', city: 'Boston', lifecycle_status: null }
/** What members read after one change by ADA. */
async function told(current, payload, options = {}) {
  const store = memoryStore({
    members: { [ADA]: {}, [BEN]: {}, [CAL]: {} }, audience: { [SHOW]: [{ user_id: BEN, status: 'going' }, { user_id: CAL, status: 'maybe' }, { user_id: ADA, status: 'going' }] },
    shows: { [SHOW]: { title: 'Night', venue: 'Main Hall', city: 'Boston', lifecycle_changed_at: '2027-07-09T14:00:00Z', ...show(AHEAD), ...current } },
    events: [{ id: 1, kind: 'show.changed', subject_id: SHOW, actor_id: ADA, payload: { ...before, ...payload } }], ...options,
  })
  const summary = await processShowChanges(store, NOW)
  return { store, summary, sent: store.state.notifications }
}

test('notices: each change is told once, in its own words, to whoever answered and not to the administrator', async () => {
  const cancelled = await told({ lifecycle_status: 'cancelled' }, {})
  assert.deepEqual(cancelled.sent.map((n) => [n.user_id, n.title, n.urgent, n.category]).sort(), [[BEN, 'Night was cancelled', true, 'show_changes'], [CAL, 'Night was cancelled', true, 'show_changes']].sort())
  assert.match(cancelled.sent[0].body, /^It was planned for .* at Main Hall, Boston\. Your answer, ticket and expenses are kept\.$/)
  assert.doesNotMatch(cancelled.sent[0].reason, /are going/)
  const postponed = await told({ lifecycle_status: 'postponed' }, {})
  assert.deepEqual([postponed.sent[0].title, postponed.sent[0].urgent], ['Night was postponed', false])
  assert.match(postponed.sent[0].body, /The new date is not known yet\./)
  const dated = await told({ date_time: '2027-09-11T00:00:00Z' }, { lifecycle_status: 'postponed', date_time: PAST })
  assert.match(dated.sent[0].title, /^Night has a new date: Fri, Sep 10$/)
  const back = await told({}, { lifecycle_status: 'cancelled' })
  assert.equal(back.sent[0].title, 'Night takes place after all')
  assert.match(back.sent[0].body, /^Starts .* at Main Hall, Boston\.$/)
})

test('notices: nothing for a change taken back, for history, or for an edit of a cancelled show', async () => {
  assert.equal((await told({}, {})).sent.length, 0, 'cancelled and restored within the ten minutes')
  assert.equal((await told({ date_time: PAST, lifecycle_status: 'cancelled' }, { date_time: PAST })).sent.length, 0, 'a show of last month turns out to have been cancelled')
  assert.equal((await told({ lifecycle_status: 'cancelled', venue: 'Other Hall' }, { lifecycle_status: 'cancelled' })).sent.length, 0)
  // Postponed before its date, so members were told and wait; postponed only afterwards, so nobody ever was.
  const given = (lifecycle_changed_at, date_time = PAST) => told({ date_time, lifecycle_status: 'cancelled' }, { date_time, lifecycle_status: 'postponed', lifecycle_changed_at })
  for (const [date, before] of [[PAST, '2027-05-20T00:00:00Z'], ['2021-06-01T00:00:00Z', '2021-05-20T00:00:00Z']]) {
    const { sent } = await given(before, date)
    assert.deepEqual(sent.map((n) => [n.title, n.urgent]), [['Night was cancelled', false], ['Night was cancelled', false]], 'whoever still waits for a new date hears that there is none, and is not woken')
  }
  for (const after of ['2027-07-01T00:00:00Z', null]) assert.equal((await given(after)).sent.length, 0, 'a postponement that was itself a correction is history')
  assert.deepEqual((await given('2027-05-20T00:00:00Z', AHEAD)).sent.map((n) => n.urgent), [true, true], 'its planned date still ahead, the cancellation is urgent')
  assert.equal((await told({ date_time: PAST }, { date_time: PAST, lifecycle_status: 'cancelled' })).sent.length, 0, 'a show of the past restored')
  const { lifecycle_status: _, ...old } = before
  void _
  assert.equal((await told({ venue: 'Other Hall' }, { ...old, lifecycle_status: undefined })).sent[0].title, 'Night has a new venue', 'an event of before the status existed')
})

test('notices: another day keeps the answer and asks to confirm it; another hour or place does not', async () => {
  const { sent } = await told({ date_time: '2027-09-11T00:00:00Z' }, {})
  assert.deepEqual(sent.map((n) => [n.user_id, n.body.split('). ')[1], n.urgent]).sort(), [
    [BEN, 'Your Going answer is kept. Open the show to confirm or change it.', false], [CAL, 'Your Maybe answer is kept. Open the show to confirm or change it.', false]].sort())
  assert.match(sent[0].body, /^Starts Fri, Sep 10, 8:00 PM \(was Sat, Jul 31, 8:00 PM\)\./)
  assert.equal(sent[0].url, `/shows/${SHOW}`)
  for (const change of [{ date_time: '2027-08-01T01:00:00Z' }, { venue: 'Other Hall' }]) assert.doesNotMatch((await told(change, {})).sent[0].body, /confirm/)
  const long = (await told({ date_time: '2027-09-11T00:00:00Z', venue: 'V'.repeat(200), city: 'C'.repeat(80) }, {})).sent[0].body
  assert.ok(long.length <= 300 && long.endsWith('confirm or change it.'), 'a long place never cuts the question off')
})

test('reconfirming: asked of Going and Maybe from before the move, until any answer after it', () => {
  const moved = show(AHEAD, null, { rescheduled_from: PAST, lifecycle_changed_at: '2027-07-01T00:00:00Z' })
  const asks = (row, status, updated_at = '2027-06-01T00:00:00Z', now = NOW) => lifecycle.asksToReconfirm(row, status && { status, updated_at }, now)
  assert.deepEqual(['going', 'maybe', 'not_going', null].map((status) => asks(moved, status)), [true, true, false, false])
  assert.equal(asks(moved, 'going', '2027-07-02T00:00:00Z'), false, 'answered since, the same answer included')
  assert.equal(asks(moved, 'going', undefined, new Date('2027-08-02T00:00:00Z')), false, 'never about a show that has started')
  for (const row of [show(AHEAD), { ...moved, lifecycle_status: 'postponed' }, { ...moved, lifecycle_status: 'cancelled' }, { ...moved, rescheduled_from: null }]) assert.equal(asks(row, 'going'), false)
})

test('notices: the same change is never told twice, and a second cancellation is', async () => {
  const { store } = await told({ lifecycle_status: 'cancelled' }, {})
  const again = (id, changed) => {
    store.state.shows.set(SHOW, { ...store.state.shows.get(SHOW), lifecycle_status: 'cancelled', lifecycle_changed_at: changed })
    store.state.events.push({ id, kind: 'show.changed', subject_id: SHOW, actor_id: ADA, payload: before, done: false, created_at: NOW.toISOString() })
    return processShowChanges(store, NOW)
  }
  assert.equal((await again(2, '2027-07-09T14:00:00Z')).notified, 0)
  assert.equal((await again(3, '2027-07-09T14:30:00Z')).notified, 2)
})

// ---- Every reader ------------------------------------------------------------------------------------------------------------------

const root = fileURLToPath(new URL('../../', import.meta.url))
const code = (path) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const sources = ['lib', 'app', 'components'].flatMap((folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name)))
  .map((path) => ({ file: relative(root, path).replaceAll('\\', '/'), text: code(path) }))

/** Files that read shows with their date and leave the status aside, each for a reason. A new one has to say why, or ask for the status. */
const WITHOUT_STATUS = {
  'app/api/series/[id]/candidates/route.ts': 'shows that can be put into a group, whatever became of them',
  'app/api/shows/similar/route.ts': 'is there a show like this one already? A cancelled one is one',
  'app/api/show-import/admin/package/route.ts': 'a package describes a show and its lineup; its format has no status, and none is ever read from it',
  'app/api/merch/route.ts': 'the show something was bought at, by name and date',
  'app/api/merch/[id]/route.ts': 'the same',
  'app/api/series/directory/route.ts': 'the days a group holds, for its administrators',
  'app/api/series/[id]/shows/route.ts': 'puts shows into a group, whatever became of them',
  'lib/group-membership.server.ts': 'says what moves between groups, for their administrators',
  'app/api/shows/[id]/ticket/price/route.ts': 'finds the edition a festival pass belongs to; a pass is one price, whatever became of a day',
  'lib/offline/snapshot.server.ts': 'finds the shows; readShowCompanions reads them whole, with their status',
  'lib/venue-dates/correction.server.ts': 'moves the stored start of every show of a venue to its own clock',
}

test('every read of shows that asks for the date asks for the status too, or says why not', () => {
  const found = sources.filter(({ text }) => /from\('shows'\)/.test(text) && /\.select\([^)]*\bdate_time\b/.test(text) && !/lifecycle_status|LIFECYCLE_COLUMNS|SHOW_WITH_|\.select\(\s*`?'?\*/.test(text)).map(({ file }) => file).sort()
  assert.deepEqual(found.filter((file) => !(file in WITHOUT_STATUS)), [], 'read lifecycle_status, or give the reason above')
})

test('the status has one writer and one meaning', () => {
  const writers = sources.filter(({ text }) => /set_show_lifecycle/.test(text)).map(({ file }) => file)
  assert.deepEqual(writers, ['app/api/shows/[id]/lifecycle/route.ts'])
  const byHand = sources.filter(({ text }) => /update\(\{[^}]*lifecycle_status/.test(text)).map(({ file }) => file)
  assert.deepEqual(byHand, [])
})
