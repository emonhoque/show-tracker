// Opening the installed app during a show (FT-0331, V2.1.3): the launch window (from the doors until an hour after the last set),
// which launch may redirect, and where it goes. Pure rules over synthetic shows.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const load = (path) => import(new URL(path, root).href)
const lifecycle = await load('lib/companion/lifecycle.ts')
const launch = await load('lib/companion/launch.ts')

// A show that starts at 8:00 PM New York time (00:00Z), doors at 7:00 PM, last set ends 1:00 AM.
const START = '2027-06-13T00:00:00.000Z'
const doors = { kind: 'doors', starts_at: '2027-06-12T23:00:00.000Z', ends_at: null }
const lastSet = { kind: 'set', starts_at: '2027-06-13T03:00:00.000Z', ends_at: '2027-06-13T05:00:00.000Z' }
const at = (iso) => new Date(iso)

test('the launch window runs from the doors until an hour after the last set ends', () => {
  const window = lifecycle.launchWindow(START, [doors, lastSet])
  assert.equal(window.from, '2027-06-12T23:00:00.000Z')
  assert.equal(window.until, '2027-06-13T06:00:00.000Z')
})

test('without doors it starts at the show start; doors after the start are ignored; never before the companion opens', () => {
  assert.equal(lifecycle.launchWindow(START, [lastSet]).from, START)
  assert.equal(lifecycle.launchWindow(START, []).from, START)
  assert.equal(lifecycle.launchWindow(START, [{ kind: 'doors', starts_at: '2027-06-13T01:00:00.000Z', ends_at: null }, lastSet]).from, START)
  const early = lifecycle.launchWindow(START, [{ kind: 'doors', starts_at: '2027-06-10T00:00:00.000Z', ends_at: null }, lastSet])
  assert.equal(early.from, lifecycle.showWindow(START, [lastSet]).opensAt)
})

test('with no timetable the window ends an hour before the companion closes (start + 6 hours, plus one)', () => {
  const window = lifecycle.launchWindow(START)
  assert.equal(window.until, '2027-06-13T07:00:00.000Z')
  assert.ok(Date.parse(window.until) < Date.parse(lifecycle.showWindow(START).closesAt))
})

const event = (id, href, ...windows) => ({ kind: 'show', id, title: id, href, opensAt: '2027-06-12T10:00:00.000Z', closesAt: '2027-06-13T08:00:00.000Z', launch: windows })
const WINDOW = { from: '2027-06-12T23:00:00.000Z', until: '2027-06-13T06:00:00.000Z' }

test('the target is the show that is on; none before the doors or after the end; two at once go to the Today page', () => {
  const one = event('a', '/shows/a/day', WINDOW)
  assert.equal(launch.launchTarget([one], at('2027-06-12T22:59:00.000Z')), null)
  assert.equal(launch.launchTarget([one], at('2027-06-12T23:00:00.000Z')), '/shows/a/day')
  assert.equal(launch.launchTarget([one], at('2027-06-13T05:59:00.000Z')), '/shows/a/day')
  assert.equal(launch.launchTarget([one], at('2027-06-13T06:00:00.000Z')), null)
  assert.equal(launch.launchTarget([one, event('b', '/shows/b/day', WINDOW)], at('2027-06-13T01:00:00.000Z')), '/companion')
})

test('a festival launches only on a day the member is Going to: each Going day has its own window', () => {
  const saturday = WINDOW
  const sunday = { from: '2027-06-13T23:00:00.000Z', until: '2027-06-14T06:00:00.000Z' }
  const festival = { ...event('f', '/series/f/festival', saturday, sunday), kind: 'festival' }
  assert.equal(launch.launchTarget([festival], at('2027-06-13T01:00:00.000Z')), '/series/f/festival')
  assert.equal(launch.launchTarget([festival], at('2027-06-13T14:00:00.000Z')), null, 'the morning between the two days stays on Home')
  assert.equal(launch.launchTarget([festival], at('2027-06-14T01:00:00.000Z')), '/series/f/festival')
  const goingSundayOnly = { ...festival, launch: [sunday] }
  assert.equal(launch.launchTarget([goingSundayOnly], at('2027-06-13T01:00:00.000Z')), null)
})

test('an event saved before V2.1.3 (no launch windows) never launches', () => {
  const old = event('o', '/shows/o/day')
  delete old.launch
  assert.equal(launch.launchTarget([old], at('2027-06-13T01:00:00.000Z')), null)
})

test('only the first look of a session, installed, on Home and switched on, may launch', () => {
  const ok = { pathname: '/', standalone: true, enabled: true, checked: false }
  assert.equal(launch.mayLaunch(ok), true)
  assert.equal(launch.mayLaunch({ ...ok, standalone: false }), false)
  assert.equal(launch.mayLaunch({ ...ok, enabled: false }), false)
  assert.equal(launch.mayLaunch({ ...ok, checked: true }), false)
  assert.equal(launch.mayLaunch({ ...ok, pathname: '/shows' }), false)
  assert.equal(launch.mayLaunch({ ...ok, pathname: '/shows/a/day' }), false)
})

test('the switch is on unless turned off', () => {
  assert.equal(launch.launchEnabled(null), true)
  assert.equal(launch.launchEnabled('on'), true)
  assert.equal(launch.launchEnabled('off'), false)
})
