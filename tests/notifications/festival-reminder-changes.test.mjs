// DR-449: a stage-change reminder follows the timetable, the member's plans and their lead time until it is delivered. The whole
// scheduled job runs here against the in-memory store, on a clock the test sets, with a sender that only records: nothing is sent
// anywhere. The timetable below answers as notification_festival_candidates does (the previous planned set by start, twelve hours
// back, another stage); the function itself runs against Postgres in tests/local-auth/festival-reminders.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { fakeSender, memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const { runNotificationJob } = await import('../../lib/notifications/job.ts')

const [ADA, BEN] = [1, 2].map(synthetic)
const DAY = 'c0000000-0000-4000-8000-0000000000d1'
const HOUR = 3_600_000
const D = '2027-07-10T'

/** A festival day for one member (or more): sets by id, planned by everyone unless `picks` says otherwise. */
function festivalDay(t, sets, { members = { [ADA]: {} }, zone = 'America/New_York' } = {}) {
  const items = new Map(Object.entries(sets).map(([id, [start, stage, label = `Act ${id}`]]) => [id, { start, stage, label }]))
  const picks = new Map(Object.keys(members).map((user) => [user, new Set(items.keys())]))
  const settings = Object.fromEntries(Object.entries(members).map(([user, own]) => [user, { settings: { quiet_enabled: false, ...own.settings }, choices: own.choices }]))
  const store = memoryStore({
    members: settings, devices: Object.fromEntries(Object.keys(members).map((user) => [user, [`phone-of-${user.slice(-1)}`]])),
    festivalCandidates(from, to) {
      const rows = []
      for (const [user, planned] of picks) {
        const own = [...planned].filter((id) => items.has(id)).map((id) => ({ id, ...items.get(id), at: Date.parse(items.get(id).start) }))
          .filter((set) => set.at >= from - 12 * HOUR && set.at < to).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
        own.forEach((set, index) => {
          const prev = own[index - 1]
          if (!prev || set.at < from || !set.stage || !prev.stage || prev.stage === set.stage || prev.at <= set.at - 12 * HOUR) return
          rows.push({ user_id: user, item_id: set.id, show_id: DAY, label: set.label, stage: set.stage, starts_at: set.start, prev_stage: prev.stage, prev_label: prev.label, venue_time_zone: zone })
        })
      }
      return rows
    },
  })
  const sender = fakeSender()
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const run = async (iso) => {
    t.mock.timers.setTime(Date.parse(iso))
    store.state.clock = iso
    const summary = await runNotificationJob(store, sender, new Date(iso))
    assert.equal(summary.status, 'succeeded')
    return summary.counts
  }
  /** Runs the job every five minutes, as the scheduler does, both ends included. */
  const runEvery5 = async (from, to) => { for (let at = Date.parse(from); at <= Date.parse(to); at += 5 * 60_000) await run(new Date(at).toISOString()) }
  /** What reached a member's phone, as [time it was planned, title]. */
  const pushed = (user = ADA) => store.state.notifications.filter((n) => n.user_id === user && store.state.deliveries.some((d) => d.notification_id === n.id && d.status === 'sent'))
    .map((n) => [n.planned_at.slice(11, 16), n.title])
  const standing = (user = ADA) => store.state.notifications.filter((n) => n.user_id === user && !n.cancelled_at && !n.planned_at).map((n) => n.visible_at.slice(11, 16))
  return { store, sender, items, picks, settings, run, runEvery5, pushed, standing }
}
const evening = () => ({ a: [`${D}19:00:00.000Z`, 'Garden'], b: [`${D}21:00:00.000Z`, 'Main'] })

test('an unchanged timetable reminds once, at the lead before the set', async (t) => {
  const day = festivalDay(t, evening())
  await day.runEvery5(`${D}19:00:00Z`, `${D}22:00:00Z`)
  assert.deepEqual(day.pushed(), [['20:45', 'Act b is next, on Main']])
})

test('a set moved later: nothing arrives at the old time, one reminder at the new one', async (t) => {
  const day = festivalDay(t, evening())
  await day.runEvery5(`${D}19:30:00Z`, `${D}20:30:00Z`)
  day.items.get('b').start = `${D}21:45:00.000Z`
  const counts = await day.run(`${D}20:35:00Z`)
  assert.deepEqual([counts.festival_created, counts.festival_withdrawn], [1, 1])
  await day.runEvery5(`${D}20:40:00Z`, `${D}22:30:00Z`)
  assert.deepEqual(day.pushed(), [['21:30', 'Act b is next, on Main']])
})

test('a set moved beyond the ninety minutes the job looks ahead: the old reminder goes, the new one comes when it is near', async (t) => {
  const day = festivalDay(t, evening())
  await day.run(`${D}20:00:00Z`)
  day.items.get('b').start = `${D}23:30:00.000Z`
  await day.run(`${D}20:05:00Z`)
  assert.deepEqual(day.standing(), [])
  await day.runEvery5(`${D}20:10:00Z`, '2027-07-11T00:00:00Z')
  assert.deepEqual(day.pushed(), [['23:15', 'Act b is next, on Main']])
})

test('a set moved earlier is reminded at the new time, and at once when that is already past', async (t) => {
  const day = festivalDay(t, evening())
  await day.run(`${D}20:00:00Z`)
  day.items.get('b').start = `${D}20:40:00.000Z`
  await day.runEvery5(`${D}20:05:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(day.pushed(), [['20:25', 'Act b is next, on Main']])

  t.mock.timers.reset()
  const soon = festivalDay(t, evening())
  await soon.run(`${D}20:00:00Z`)
  soon.items.get('b').start = `${D}20:12:00.000Z`
  await soon.runEvery5(`${D}20:05:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(soon.pushed(), [['20:05', 'Act b is next, on Main']], 'seven minutes before it, although the usual fifteen have passed')
  assert.match(soon.sender.sent[0].message.body, /in the next 7 minutes/, 'the text says how long there really is')
})

test('a set moved earlier after its reminder was delivered: the member hears of the new time', async (t) => {
  const day = festivalDay(t, evening(), { members: { [ADA]: { settings: { festival_lead_minutes: 60 } } } })
  await day.runEvery5(`${D}19:30:00Z`, `${D}20:05:00Z`)
  assert.equal(day.pushed().length, 1)
  day.items.get('b').start = `${D}20:30:00.000Z`
  await day.runEvery5(`${D}20:10:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(day.pushed().map(([at]) => at), ['20:00', '20:10'])
})

test('a removed set and a set no longer planned leave no reminder behind', async (t) => {
  const removed = festivalDay(t, evening())
  await removed.run(`${D}20:00:00Z`)
  removed.items.delete('b')
  await removed.runEvery5(`${D}20:05:00Z`, `${D}21:30:00Z`)
  assert.deepEqual([removed.pushed(), removed.standing()], [[], []])

  t.mock.timers.reset()
  const dropped = festivalDay(t, evening(), { members: { [ADA]: {}, [BEN]: {} } })
  await dropped.run(`${D}20:00:00Z`)
  dropped.picks.get(ADA).delete('b')
  await dropped.runEvery5(`${D}20:05:00Z`, `${D}21:30:00Z`)
  assert.deepEqual([dropped.pushed(ADA), dropped.pushed(BEN).length], [[], 1], 'only for the member who dropped it')
})

test('a stage change of either set: no walk, no reminder; another stage, the right name', async (t) => {
  const same = festivalDay(t, evening())
  await same.run(`${D}20:00:00Z`)
  same.items.get('a').stage = 'Main'
  await same.runEvery5(`${D}20:05:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(same.pushed(), [], 'both sets are on one stage now')

  t.mock.timers.reset()
  const other = festivalDay(t, evening())
  await other.run(`${D}20:00:00Z`)
  other.items.get('b').stage = 'Barn'
  await other.run(`${D}20:05:00Z`)
  other.items.get('a').stage = 'Lake'
  await other.runEvery5(`${D}20:10:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(other.pushed(), [['20:45', 'Act b is next, on Barn']])
  assert.match(other.sender.sent[0].message.body, /coming from Lake/)
})

test('a changed lead time moves a reminder that is not due yet, in both directions; a category switched off takes it back', async (t) => {
  const day = festivalDay(t, evening())
  const lead = (minutes) => { day.settings[ADA].settings.festival_lead_minutes = minutes }
  await day.run(`${D}20:00:00Z`)
  lead(30)
  await day.run(`${D}20:05:00Z`)
  assert.deepEqual(day.standing(), ['20:30'])
  lead(5)
  assert.equal((await day.run(`${D}20:10:00Z`)).festival_updated, 1)
  assert.deepEqual(day.standing(), ['20:55'])
  day.settings[ADA].choices = [{ category: 'festival_schedule', in_app: false, push: false }]
  await day.run(`${D}20:15:00Z`)
  assert.deepEqual(day.standing(), [])
  day.settings[ADA].choices = []
  await day.runEvery5(`${D}20:20:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(day.pushed().map(([at]) => at), ['20:55'], 'switched on again in time, it stands again')
  assert.match(day.sender.sent[0].message.body, /in the next 5 minutes/)
  assert.equal(day.store.state.notifications.length, 1, 'one row through all of it')
})

test('repeated edits, back to the first time included, end in one reminder at the last time', async (t) => {
  const day = festivalDay(t, evening())
  let at = Date.parse(`${D}19:45:00Z`)
  for (const start of ['21:00', '21:10', '20:50', '21:00', '21:05', '21:00']) {
    day.items.get('b').start = `${D}${start}:00.000Z`
    await day.run(new Date(at).toISOString())
    assert.equal(day.standing().length, 1, `one standing reminder after ${start}`)
    at += 5 * 60_000
  }
  await day.runEvery5(`${D}20:20:00Z`, `${D}21:30:00Z`)
  assert.deepEqual(day.pushed().map(([time]) => time), ['20:45'])
})

test('moved back to a time the member was already reminded of: no second reminder for it', async (t) => {
  const day = festivalDay(t, evening())
  await day.runEvery5(`${D}20:30:00Z`, `${D}20:45:00Z`)
  day.items.get('b').start = `${D}21:30:00.000Z`
  await day.run(`${D}20:50:00Z`)
  day.items.get('b').start = `${D}21:00:00.000Z`
  await day.runEvery5(`${D}20:55:00Z`, `${D}21:40:00Z`)
  assert.equal(day.pushed().length, 1)
})

test('the scheduler running twice, overlapping or repeating, sends nothing twice', async (t) => {
  const day = festivalDay(t, evening())
  for (const minute of ['20:00', '20:45']) {
    const now = new Date(`${D}${minute}:00Z`)
    t.mock.timers.setTime(now.getTime())
    const both = await Promise.all([runNotificationJob(day.store, day.sender, now), runNotificationJob(day.store, day.sender, now)])
    assert.deepEqual(both.map((run) => run.status).sort(), ['busy', 'succeeded'])
    await day.run(now.toISOString())
  }
  assert.equal(day.sender.sent.length, 1)
})

test('a run that dies before it takes the old reminder back is finished by the next', async (t) => {
  const day = festivalDay(t, evening())
  await day.run(`${D}20:00:00Z`)
  day.items.get('b').start = `${D}20:12:00.000Z`
  const withdraw = day.store.withdrawReminders
  day.store.withdrawReminders = async () => { throw new Error('connection lost') }
  t.mock.method(console, 'error', () => {})
  t.mock.timers.setTime(Date.parse(`${D}20:05:00Z`))
  assert.deepEqual((await runNotificationJob(day.store, day.sender, new Date(`${D}20:05:00Z`))).failedSteps, ['festival'])
  assert.equal(day.pushed().length, 1, 'the new reminder was already written, so the member still got it')
  day.store.withdrawReminders = withdraw
  await day.runEvery5(`${D}20:10:00Z`, `${D}21:30:00Z`)
  assert.equal(day.pushed().length, 1)
})

test('a delayed scheduler: late but before the set it still reminds; once the set has begun it does not', async (t) => {
  const late = festivalDay(t, evening())
  await late.run(`${D}20:00:00Z`)
  await late.run(`${D}20:55:00Z`)
  assert.deepEqual(late.pushed().map(([at]) => at), ['20:55'])

  t.mock.timers.reset()
  const after = festivalDay(t, evening())
  await after.run(`${D}20:00:00Z`)
  assert.equal((await after.run(`${D}21:20:00Z`)).festival_withdrawn, 1)
  await after.run('2027-07-13T12:00:00Z')
  assert.deepEqual(after.pushed(), [])

  t.mock.timers.reset()
  const days = festivalDay(t, evening())
  await days.run(`${D}20:00:00Z`)
  await days.run('2027-07-13T12:00:00Z')
  assert.deepEqual(days.pushed(), [], 'nor after days without a run')
})

test('sets on both sides of midnight are one night, on the venue\'s clock', async (t) => {
  // 11:30 PM and 12:30 AM in Los Angeles, which is 06:30 and 07:30 the next day in UTC.
  const night = festivalDay(t, { a: ['2027-07-11T06:30:00.000Z', 'Garden'], b: ['2027-07-11T07:30:00.000Z', 'Main'] }, { zone: 'America/Los_Angeles' })
  await night.run('2027-07-11T06:40:00Z')
  night.items.get('b').start = '2027-07-11T06:55:00.000Z'
  await night.runEvery5('2027-07-11T06:45:00Z', '2027-07-11T08:00:00Z')
  assert.deepEqual(night.pushed().map(([at]) => at), ['06:45'])
  assert.match(night.sender.sent[0].message.body, /Starts 11:55 PM/, 'moved back over midnight')
})

test('the hour the clocks change: the reminder keeps to the instant and names the local time', async (t) => {
  // New York, 7 November 2027: 1:30 AM happens twice, at 05:30 UTC (EDT) and 06:30 UTC (EST).
  const autumn = festivalDay(t, { a: ['2027-11-07T04:00:00.000Z', 'Garden'], b: ['2027-11-07T05:30:00.000Z', 'Main'] })
  await autumn.run('2027-11-07T04:30:00Z')
  autumn.items.get('b').start = '2027-11-07T06:30:00.000Z'
  await autumn.runEvery5('2027-11-07T04:35:00Z', '2027-11-07T07:00:00Z')
  assert.deepEqual(autumn.pushed().map(([at]) => at), ['06:15'], 'the second 1:30 is another time than the first')
  assert.match(autumn.sender.sent[0].message.body, /Starts 1:30 AM/)

  t.mock.timers.reset()
  // London, 28 March 2027: 00:45 GMT is followed by 02:15 BST half an hour later.
  const spring = festivalDay(t, { a: ['2027-03-28T00:45:00.000Z', 'Garden'], b: ['2027-03-28T01:15:00.000Z', 'Main'] }, { zone: 'Europe/London' })
  await spring.runEvery5('2027-03-28T00:00:00Z', '2027-03-28T01:30:00Z')
  assert.deepEqual(spring.pushed().map(([at]) => at), ['01:00'])
  assert.match(spring.sender.sent[0].message.body, /Starts 2:15 AM/)
})

test('back-to-back sets on three stages, a B2B set and a special set: one reminder each, and swapping two keeps it so', async (t) => {
  const day = festivalDay(t, {
    a: [`${D}19:00:00.000Z`, 'Garden'], b: [`${D}20:00:00.000Z`, 'Main', 'Act One b2b Act Two'], c: [`${D}21:00:00.000Z`, 'Barn', 'Act Three (sunset set)'], d: [`${D}22:00:00.000Z`, 'Barn'],
  })
  await day.runEvery5(`${D}18:30:00Z`, `${D}19:30:00Z`)
  ;[day.items.get('b').start, day.items.get('c').start] = [day.items.get('c').start, day.items.get('b').start]
  await day.runEvery5(`${D}19:35:00Z`, `${D}22:30:00Z`)
  assert.deepEqual(day.pushed(), [['19:45', 'Act Three (sunset set) is next, on Barn'], ['20:45', 'Act One b2b Act Two is next, on Main'], ['21:45', 'Act d is next, on Barn']],
    'the last set needs a walk now, because the set before it changed')
})

test('a full answer to the candidate read takes nothing back: a set missing from it may still stand', async (t) => {
  const day = festivalDay(t, evening())
  await day.run(`${D}20:00:00Z`)
  const full = Array.from({ length: 5000 }, (_, n) => ({ user_id: synthetic(1000 + n), item_id: 'x', show_id: DAY, label: 'Act', stage: 'Main', starts_at: `${D}20:30:00.000Z`, prev_stage: 'Garden', prev_label: null }))
  day.store.state.festivalCandidates = () => full
  await day.run(`${D}20:05:00Z`)
  assert.deepEqual(day.standing(), ['20:45'])
})
