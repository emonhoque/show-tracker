// Live Mode (FT-0320, V2.1.3): the performance states, the remaining-time wording, the artwork of a set (solo and back-to-back),
// the schedule's clock line, the overnight day word and how long a check-in is remembered. Pure rules over a synthetic show.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const load = (path) => import(new URL(path, root).href)
const live = await load('lib/companion/live.ts')
const status = await load('lib/companion/status.ts')

// A show that starts at 8:00 PM New York time (00:00Z) and runs past midnight.
const START = '2027-06-13T00:00:00.000Z'
const at = (iso) => new Date(iso)
const item = (id, label, from, to, extra = {}) => ({ id, show_id: 's', kind: 'set', label, entry_id: null, stage: null, starts_at: from, ends_at: to, ...extra })
const doors = { id: 'd', show_id: 's', kind: 'doors', label: 'Doors', entry_id: null, stage: null, starts_at: '2027-06-12T23:00:00.000Z', ends_at: null }
const opener = item('a', 'Opener', '2027-06-13T00:30:00.000Z', '2027-06-13T01:15:00.000Z')
const middle = item('b', 'Middle', '2027-06-13T01:45:00.000Z', '2027-06-13T03:00:00.000Z')
const headliner = item('c', 'Headliner', '2027-06-13T03:15:00.000Z', '2027-06-13T06:00:00.000Z')
const SCHEDULE = [doors, headliner, opener, middle]

test('before the first set the board names the first act and counts down', () => {
  const state = live.liveStateOf(SCHEDULE, [], at('2027-06-13T00:00:00Z'))
  assert.equal(state.kind, 'before')
  assert.equal(state.next.label, 'Opener')
  assert.equal(state.minutes, 30)
})

test('an active set says how long is left, with its progress, and the next act', () => {
  const state = live.liveStateOf(SCHEDULE, [], at('2027-06-13T00:41:00Z'))
  assert.equal(state.kind, 'live')
  assert.equal(state.current[0].label, 'Opener')
  assert.equal(state.current[0].minutesRemaining, 34)
  assert.equal(Math.round(state.current[0].progress * 100), 24)
  assert.equal(state.next.label, 'Middle')
  assert.equal(state.final, false)
  assert.equal(live.remainingText(state.current[0]), '34 min remaining · Ends 9:15 PM')
})

test('the wording replaces elapsed minutes: "64 min remaining · Ends 2:00 AM"', () => {
  const set = item('x', 'Late', '2027-06-13T05:00:00.000Z', '2027-06-13T06:00:00.000Z')
  const state = live.liveStateOf([set], [], at('2027-06-13T05:11:00Z'))
  assert.equal(state.current[0].minutesRemaining, 49)
  assert.equal(live.remainingText({ minutesRemaining: 64, endsAt: '2027-06-13T06:00:00.000Z' }), '64 min remaining · Ends 2:00 AM')
  assert.equal(live.remainingText({ minutesRemaining: null, endsAt: null }), '')
})

test('between sets says so, names the next act and counts down; it is not the farewell', () => {
  const state = live.liveStateOf(SCHEDULE, [], at('2027-06-13T01:20:00Z'))
  assert.equal(state.kind, 'between')
  assert.equal(state.next.label, 'Middle')
  assert.equal(state.minutes, 25)
  assert.equal(live.countdownText(25), 'in 25 min')
  assert.equal(live.countdownText(65), 'in 1 h 5 min')
  assert.equal(live.countdownText(0), 'any moment now')
})

test('the last set is the final set, and the day is finished only after it ends', () => {
  const final = live.liveStateOf(SCHEDULE, [], at('2027-06-13T04:00:00Z'))
  assert.equal(final.kind, 'live')
  assert.equal(final.final, true)
  assert.equal(final.next, null)
  assert.equal(live.liveStateOf(SCHEDULE, [], at('2027-06-13T06:00:00Z')).kind, 'finished')
})

test('no schedule never produces the farewell', () => {
  assert.equal(live.liveStateOf([], [], at('2027-06-13T09:00:00Z')).kind, 'noschedule')
  assert.equal(live.liveStateOf([doors], [], at('2027-06-13T09:00:00Z')).kind, 'noschedule')
})

test('a set without an end is on until the next set on its stage, and counts down to it (a start-times-only timetable)', () => {
  const open = item('o', 'Open', '2027-06-13T00:30:00.000Z', null)
  const state = live.liveStateOf([open, middle], [], at('2027-06-13T01:00:00Z'))
  assert.equal(state.kind, 'live')
  assert.equal(state.current[0].minutesRemaining, 45)
  assert.equal(state.current[0].progress, 30 / 75)
  assert.equal(state.current[0].endsAt, middle.starts_at, 'the end shown is the next set\'s start')
})

test('the last set of a stage with no end is not guessed at: no countdown, no progress', () => {
  const last = item('z', 'Last', '2027-06-13T03:00:00.000Z', null)
  const state = live.liveStateOf([last], [], at('2027-06-13T03:20:00Z'))
  assert.equal(state.kind, 'live')
  assert.equal(state.current[0].minutesRemaining, null)
  assert.equal(state.current[0].progress, null)
})

test('festival: simultaneous stages are both on, and a finished stage never ends the day', () => {
  const main1 = item('m1', 'Main One', '2027-06-13T00:00:00.000Z', '2027-06-13T01:00:00.000Z', { stage: 'Main' })
  const main2 = item('m2', 'Main Two', '2027-06-13T01:30:00.000Z', '2027-06-13T03:00:00.000Z', { stage: 'Main' })
  const tent = item('t1', 'Tent One', '2027-06-13T00:30:00.000Z', '2027-06-13T04:00:00.000Z', { stage: 'Tent' })
  const day = [main1, main2, tent]
  const both = live.liveStateOf(day, [], at('2027-06-13T00:45:00Z'))
  assert.equal(both.kind, 'live')
  assert.deepEqual(both.current.map((set) => set.label).sort(), ['Main One', 'Tent One'])
  // The Main stage is done for the night, the Tent runs on: the whole day is not finished.
  const afterMain = live.liveStateOf(day, [], at('2027-06-13T03:30:00Z'))
  assert.equal(afterMain.kind, 'live')
  assert.equal(afterMain.final, true)
  // A member who follows only the Main stage has nothing left, but the day is.
  const mainOnly = live.liveStateOf(day, [], at('2027-06-13T03:30:00Z'), new Set(['m1', 'm2']))
  assert.equal(mainOnly.kind, 'finished')
  assert.equal(live.liveStateOf(day, [], at('2027-06-13T04:00:00Z')).kind, 'finished')
})

test('artwork: a solo set uses its artist, a back-to-back set draws every act, a missing picture keeps its place', () => {
  const lineup = [
    { artist: 'Alpha', position: 'Headliner', image_url: 'https://i.scdn.co/image/alpha', spotify_id: '', spotify_url: '', entry_id: 'e1', b2b_group: 1 },
    { artist: 'Beta', position: 'Headliner', spotify_id: '', spotify_url: '', entry_id: 'e2', b2b_group: 1 },
    { artist: 'Gamma', position: 'Support', image_url: 'https://i.scdn.co/image/gamma', spotify_id: '', spotify_url: '', entry_id: 'e3' },
  ]
  assert.deepEqual(live.artworkOf({ label: 'Gamma', entry_id: 'e3' }, lineup), [{ name: 'Gamma', url: 'https://i.scdn.co/image/gamma' }])
  assert.deepEqual(live.artworkOf({ label: 'Alpha b2b Beta', entry_id: 'e1' }, lineup),
    [{ name: 'Alpha', url: 'https://i.scdn.co/image/alpha' }, { name: 'Beta', url: null }])
  // No entry: the label names the acts.
  assert.deepEqual(live.artworkOf({ label: 'alpha B2B gamma', entry_id: null }, lineup).map((art) => art.url),
    ['https://i.scdn.co/image/alpha', 'https://i.scdn.co/image/gamma'])
  assert.deepEqual(live.artworkOf({ label: 'Unknown DJ', entry_id: null }, undefined), [{ name: 'Unknown DJ', url: null }])
})

test('the schedule clock line: hidden before the show, following real time during it, gone after the last set, across midnight', () => {
  const shown = (iso) => live.showsTimelineNow(SCHEDULE, START, at(iso))
  assert.equal(shown('2027-06-12T22:00:00Z'), false, 'before the doors')
  assert.equal(shown('2027-06-12T23:30:00Z'), false, 'doors are open, the show has not started')
  assert.equal(shown('2027-06-13T00:10:00Z'), true, 'the show started: the line sits between the doors and the first set')
  assert.equal(live.showsTimelineNow([opener, middle, headliner], START, at('2027-06-13T00:10:00Z')), false, 'without doors no entry can carry the line before the first set')
  assert.equal(shown('2027-06-13T00:30:00Z'), true, 'the first set started')
  assert.equal(shown('2027-06-13T04:30:00Z'), true, 'after midnight, during the headliner')
  assert.equal(shown('2027-06-13T06:00:00Z'), false, 'after the last set')
  assert.equal(live.showsTimelineNow([], START, at('2027-06-13T01:00:00Z')), false, 'no schedule, no line')
  // A schedule that changes is read afresh: the same clock gives the new answer.
  assert.equal(live.showsTimelineNow([...SCHEDULE, item('z', 'Added', '2027-06-13T07:00:00.000Z', '2027-06-13T08:00:00.000Z')], START, at('2027-06-13T06:30:00Z')), true)
})

test('an event that runs past midnight is still "Tonight", not "Yesterday"; its real date does not change', () => {
  const afterMidnight = at('2027-06-13T05:00:00Z') // 1:00 AM on June 13 in New York
  assert.equal(status.dayWord(START, afterMidnight), 'Yesterday')
  assert.equal(status.dayWord(START, afterMidnight, true), 'Tonight')
  assert.equal(status.dayWord('2027-06-12T16:00:00.000Z', at('2027-06-13T03:00:00Z'), true), 'Today')
  assert.equal(status.dayWord(START, at('2027-06-12T16:00:00Z'), true), 'Tonight')
})

test('a check-in is remembered on the device only until the event window closes, per show', () => {
  const closes = '2027-06-13T08:00:00.000Z'
  const stored = live.encodeLive('show-1', at('2027-06-13T00:40:00Z'), closes)
  assert.equal(live.liveStorageKey('show-1'), 'st-live-mode:show-1')
  assert.ok(live.decodeLive(stored, 'show-1', at('2027-06-13T05:00:00Z')))
  assert.equal(live.decodeLive(stored, 'show-1', at('2027-06-13T08:00:00Z')), null, 'expired with the window')
  assert.equal(live.decodeLive(stored, 'show-2', at('2027-06-13T05:00:00Z')), null, 'another day is its own check-in')
  assert.equal(live.decodeLive('not json', 'show-1', at('2027-06-13T05:00:00Z')), null)
  assert.equal(live.decodeLive(null, 'show-1', at('2027-06-13T05:00:00Z')), null)
})
