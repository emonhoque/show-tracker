// Notifications: the engine, the real consumers and the scheduled job (FT-0226, FT-0227, FT-0295), run against an in-memory store
// that follows the database's rules (tests/helpers/fixtures/notification-store.mjs). What is verified: who gets a notification
// (category choice, active member, once per dedup key), when its push is planned and held (quiet hours, urgent, already read,
// push not configured), how every delivery outcome is recorded, that a push never carries more than the member allowed on the
// lock screen, what a show change and a show reminder do, and that the job leases, isolates failing steps and stays idempotent.
// The database rules are in tests/db/features/notifications-database.mjs.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { fakeSender, memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const engine = await import('../../lib/notifications/engine.ts')
const changes = await import('../../lib/notifications/consumers/show-changes.ts')
const reminders = await import('../../lib/notifications/consumers/show-reminders.ts')
const job = await import('../../lib/notifications/job.ts')
const selfTest = await import('../../lib/notifications/self-test.ts')

const [ADA, BEN, CAL, DEE, OUTSIDER] = [1, 2, 3, 4, 5].map(synthetic)
const SHOW = 'b0000000-0000-4000-8000-000000000001'
const noQuiet = { quiet_enabled: false }
const request = (userId, over = {}) => ({
  userId, category: 'show_changes', kind: 'show.changed', title: 'Fixture Fest moved', body: 'Starts later.', url: `/shows/${SHOW}`,
  reason: 'You are going to this show.', dedupKey: `k-${userId}`, topic: `show:${SHOW}`, ...over,
})
const at = (iso) => new Date(iso)
const NOW = at('2027-07-09T15:00:00Z') // 11:00 AM Eastern

// ---- produce ---------------------------------------------------------------------------------------------------------

test('a notification is created for each active member who wants the category, once per dedup key', async () => {
  const quiet = console.error
  console.error = () => {} // the malformed request below is reported to the log by design
  after(() => { console.error = quiet })
  const store = memoryStore({ members: {
    [BEN]: {}, // defaults: show changes on
    [CAL]: { choices: [{ category: 'show_changes', in_app: false, push: false }] }, // turned the category off entirely
    [DEE]: { choices: [{ category: 'show_changes', in_app: false, push: true }] }, // push only: a silent record
  } })
  const summary = await engine.produce(store, [request(BEN), request(CAL), request(DEE), request(OUTSIDER), request(BEN, { dedupKey: 'other' }), request(BEN, { title: '   ' })], NOW)
  assert.deepEqual(summary, { created: 3, invalid: 1, off: 1, notMember: 1, duplicates: 0 })
  assert.deepEqual(store.state.notifications.map((n) => [n.user_id, n.in_app]).sort(), [[BEN, true], [BEN, true], [DEE, false]])

  const again = await engine.produce(store, [request(BEN), request(DEE)], NOW)
  assert.deepEqual([again.created, again.duplicates], [0, 2])
  assert.equal(store.state.notifications.length, 3)
})

test('a producer that sends a malformed request gets it counted as invalid and nothing delivered; the log names no content', async () => {
  const store = memoryStore({ members: { [BEN]: {} } })
  const logged = []
  const original = console.error
  console.error = (...args) => logged.push(args.join(' '))
  try {
    const summary = await engine.produce(store, [request(BEN, { url: 'https://example.test/phish', title: 'Secret title' })], NOW)
    assert.equal(summary.invalid, 1)
  } finally { console.error = original }
  assert.equal(store.state.notifications.length, 0)
  assert.equal(logged.some((line) => line.includes('Secret title')), false)
})

// ---- plan ------------------------------------------------------------------------------------------------------------

test('push is planned for each device of a member who chose push, and only then', async () => {
  const store = memoryStore({
    members: { [BEN]: { settings: noQuiet }, [CAL]: { settings: noQuiet, choices: [{ category: 'show_changes', in_app: true, push: false }] }, [DEE]: { settings: noQuiet } },
    devices: { [BEN]: ['phone', 'laptop'], [CAL]: ['tablet'] }, // Dee has no device
  })
  await engine.produce(store, [request(BEN), request(CAL), request(DEE)], NOW)
  const plan = await engine.planDeliveries(store, NOW)
  assert.deepEqual([plan.notifications, plan.deliveries, plan.held], [3, 2, 0])
  assert.deepEqual(store.state.deliveries.map((d) => [d.user_id, d.subscription_id]).sort(), [[BEN, 'laptop'], [BEN, 'phone']])
  assert.equal(store.state.notifications.every((n) => n.planned_at), true)
  assert.deepEqual(await engine.planDeliveries(store, NOW), { notifications: 0, deliveries: 0, held: 0 })
})

test('quiet hours hold the push but never the history; an urgent notification is not held; a read one needs no push', async () => {
  const night = at('2027-07-10T05:30:00Z') // 1:30 AM Eastern
  const store = memoryStore({ members: { [BEN]: {} }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN), request(BEN, { dedupKey: 'urgent', urgent: true }), request(BEN, { dedupKey: 'seen' })], night)
  store.state.notifications.find((n) => n.dedup_key === 'seen').read_at = night.toISOString()
  const plan = await engine.planDeliveries(store, night)
  assert.deepEqual([plan.deliveries, plan.held], [2, 1])
  const byKey = Object.fromEntries(store.state.deliveries.map((d) => [store.state.notifications.find((n) => n.id === d.notification_id).dedup_key, d.scheduled_for]))
  assert.equal(byKey['k-' + BEN], '2027-07-10T12:00:00.000Z') // 8:00 AM Eastern
  assert.equal(byKey.urgent, night.toISOString())
  assert.equal('seen' in byKey, false)
  assert.equal(store.state.notifications.length, 3, 'the history has all three at once')
})

test('a scheduled notification is planned only when it becomes visible, from the later of now and its time', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: noQuiet } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN, { visibleAt: at('2027-07-10T22:00:00Z') })], NOW)
  assert.equal((await engine.planDeliveries(store, NOW)).notifications, 0)
  const later = await engine.planDeliveries(store, at('2027-07-10T22:00:05Z'))
  assert.equal(later.deliveries, 1)
  assert.equal(store.state.deliveries[0].scheduled_for, '2027-07-10T22:00:05.000Z')
})

test('with push not configured nothing is planned but notifications are marked planned, so enabling push later never replays them', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: noQuiet } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN)], NOW)
  assert.equal((await engine.planDeliveries(store, NOW, 200, false)).deliveries, 0)
  assert.equal(store.state.notifications[0].planned_at !== null, true)
  assert.equal((await engine.planDeliveries(store, NOW, 200, true)).notifications, 0)
})

test('a member who turned push off after the notification was created gets no push for it', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: noQuiet } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN)], NOW)
  store.state.members.set(BEN, { settings: noQuiet, choices: [{ category: 'show_changes', in_app: true, push: false }] })
  assert.equal((await engine.planDeliveries(store, NOW)).deliveries, 0)
})

test('urgent skips quiet hours only: it never overrides the member\'s push choice, the category default, or a missing device', async () => {
  const night = at('2027-07-10T05:30:00Z')
  // Push off for the category: an urgent notification is kept in the history and planned for nothing.
  const off = memoryStore({ members: { [BEN]: { settings: { quiet_enabled: true }, choices: [{ category: 'show_changes', in_app: true, push: false }] } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(off, [request(BEN, { urgent: true })], night)
  assert.equal((await engine.planDeliveries(off, night)).deliveries, 0)
  assert.equal(off.state.notifications.length, 1, 'still in the history')
  // A category whose default is push off (achievements): even urgent, nothing is pushed unless the member chose it.
  const achievements = memoryStore({ members: { [BEN]: {} }, devices: { [BEN]: ['phone'] } })
  await engine.produce(achievements, [request(BEN, { category: 'achievements', kind: 'achievement.unlocked', urgent: true })], night)
  assert.equal((await engine.planDeliveries(achievements, night)).deliveries, 0)
  // No device: nothing to plan, however urgent.
  const none = memoryStore({ members: { [BEN]: {} }, devices: {} })
  await engine.produce(none, [request(BEN, { urgent: true })], night)
  assert.equal((await engine.planDeliveries(none, night)).deliveries, 0)
  // Push on and urgent: due at once, through quiet hours, for every device.
  const on = memoryStore({ members: { [BEN]: {} }, devices: { [BEN]: ['phone', 'laptop'] } })
  await engine.produce(on, [request(BEN, { urgent: true })], night)
  const plan = await engine.planDeliveries(on, night)
  assert.deepEqual([plan.deliveries, plan.held], [2, 0])
})

test('a withdrawn reminder is never planned for push', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: noQuiet } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN, { dedupKey: 'reminder', topic: 'reminder:show', visibleAt: at('2027-07-10T20:00:00Z') })], NOW)
  const note = store.state.notifications[0]
  note.cancelled_at = NOW.toISOString()
  assert.equal((await engine.planDeliveries(store, at('2027-07-10T20:00:05Z'))).deliveries, 0)
})

// ---- send ------------------------------------------------------------------------------------------------------------

test('every delivery outcome is recorded, a throwing sender is a retry, and the text is the notification\'s own', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: noQuiet } }, devices: { [BEN]: ['ok', 'gone', 'slow', 'bad', 'boom'] } })
  await engine.produce(store, [request(BEN)], new Date(Date.now() - 1000))
  await engine.planDeliveries(store, new Date(Date.now() - 500))
  const sender = fakeSender((target) => {
    const device = target.endpoint.split('/').pop()
    if (device === 'boom') throw new Error('network down: super secret detail')
    return { ok: { status: 'sent' }, gone: { status: 'gone' }, slow: { status: 'retry', code: 'http_429', retryAfterSeconds: 120 }, bad: { status: 'failed', code: 'http_400' } }[device]
  })
  const summary = await engine.sendDue(store, sender, { deadline: Date.now() + 5000 })
  assert.deepEqual(summary, { claimed: 5, sent: 1, retried: 2, gone: 1, failed: 1 })
  const status = Object.fromEntries(store.state.deliveries.map((d) => [d.subscription_id, [d.status, d.error_code]]))
  assert.deepEqual(status, { ok: ['sent', null], gone: ['failed', 'subscription_gone'], slow: ['pending', 'http_429'], bad: ['failed', 'http_400'], boom: ['pending', 'sender_error'] })
  assert.deepEqual(store.state.calls.find(([, outcome]) => outcome === 'retry' && true).slice(1, 4), ['retry', 'http_429', 120])
  const { message } = sender.sent[0]
  assert.deepEqual([message.title, message.body, message.url], ['Fixture Fest moved', 'Starts later.', `/shows/${SHOW}`])
  assert.ok(message.tag.length === 24 && message.ttl === 6 * 3600)
  assert.equal(JSON.stringify(store.state.deliveries).includes('super secret'), false, 'no error text is stored, only a code')
})

test('with lock-screen details off a push names nothing about the show, but still leads to it', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: { quiet_enabled: false, lock_screen_details: false } } }, devices: { [BEN]: ['phone'] } })
  await engine.produce(store, [request(BEN, { urgent: true })], new Date(Date.now() - 1000))
  await engine.planDeliveries(store, new Date(Date.now() - 500))
  const sender = fakeSender()
  await engine.sendDue(store, sender, { deadline: Date.now() + 5000 })
  const { message } = sender.sent[0]
  assert.deepEqual([message.title, message.body], ['Show Tracker', 'A show you are going to has changed.'])
  assert.equal(message.url, `/shows/${SHOW}`)
  assert.equal(message.ttl, 3600, 'an urgent push is not held for hours')
  assert.equal(message.urgent, true)
})

// ---- show changes ----------------------------------------------------------------------------------------------------

const showAt = (iso, over = {}) => ({ title: 'Fixture Fest', date_time: iso, venue: 'Main Hall', city: 'Brooklyn', ...over })
const event = (id, payload, actor = null, subject = SHOW) => ({ id, kind: 'show.changed', subject_id: subject, actor_id: actor, payload })
const audience = { [SHOW]: [{ user_id: BEN, status: 'going' }, { user_id: CAL, status: 'maybe' }, { user_id: ADA, status: 'going' }] }
const base = () => ({ members: { [BEN]: {}, [CAL]: {}, [ADA]: {} }, audience })

test('moving an upcoming show tells the members going or maybe, not the editor, and withdraws the reminders for the old time', async () => {
  const store = memoryStore({
    ...base(), shows: { [SHOW]: showAt('2027-07-12T00:00:00Z') },
    events: [event(1, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }, ADA)],
  })
  await engine.produce(store, [request(BEN, { kind: 'show.reminder', category: 'show_reminders', dedupKey: 'old-reminder', visibleAt: at('2027-07-10T22:00:00Z') })], NOW)
  const summary = await changes.processShowChanges(store, NOW)
  assert.deepEqual(summary, { events: 1, shows: 1, quiet: 0, notified: 2, stale: 0 })
  const sent = store.state.notifications.filter((n) => n.kind === 'show.changed')
  assert.deepEqual(sent.map((n) => n.user_id).sort(), [BEN, CAL].sort())
  assert.equal(sent.find((n) => n.user_id === BEN).reason, 'You are going to this show.')
  assert.equal(sent.find((n) => n.user_id === CAL).reason, 'You answered Maybe for this show.')
  assert.equal(sent[0].url, `/shows/${SHOW}`)
  assert.equal(sent[0].urgent, false)
  assert.ok(store.state.notifications.find((n) => n.dedup_key === 'old-reminder').cancelled_at, 'the reminder for the old time is withdrawn')
  assert.equal(store.state.events[0].done, true)

  // The same outcome reported again (a retry, or the same edit made twice) is a no-op.
  store.state.events.push({ ...event(2, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }, ADA), done: false, created_at: NOW.toISOString() })
  assert.equal((await changes.processShowChanges(store, NOW)).notified, 0)
})

test('several quick edits make one notice from the first previous values; edits that cancel out say nothing; started or deleted shows say nothing', async () => {
  const store = memoryStore({
    ...base(), shows: { [SHOW]: showAt('2027-07-12T00:00:00Z', { venue: 'Annex' }) },
    events: [event(1, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }), event(2, { date_time: '2027-07-12T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' })],
  })
  assert.equal((await changes.processShowChanges(store, NOW)).notified, 3)
  const [first] = store.state.notifications
  assert.match(first.body, /Starts Sun, Jul 11, 8:00 PM \(was Sat, Jul 10, 8:00 PM\)\. At Annex, Brooklyn \(was Main Hall, Brooklyn\)\./)

  const back = memoryStore({ ...base(), shows: { [SHOW]: showAt('2027-07-11T00:00:00Z') }, events: [event(1, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' })] })
  assert.deepEqual(await changes.processShowChanges(back, NOW), { events: 1, shows: 1, quiet: 1, notified: 0, stale: 0 })
  const started = memoryStore({ ...base(), shows: { [SHOW]: showAt('2027-07-09T14:00:00Z') }, events: [event(1, { venue: 'Old' })] })
  assert.equal((await changes.processShowChanges(started, NOW)).quiet, 1)
  const deleted = memoryStore({ ...base(), events: [event(1, { venue: 'Old' })] })
  assert.equal((await changes.processShowChanges(deleted, NOW)).quiet, 1)
  assert.equal(deleted.state.events[0].done, true)
})

test('an edit event older than three days is handled without a notice, so a scheduler switched off for a while announces nothing stale', async () => {
  const store = memoryStore({
    ...base(), shows: { [SHOW]: showAt('2027-07-12T00:00:00Z') },
    events: [{ ...event(1, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }, null), created_at: '2027-07-05T00:00:00Z' }],
  })
  const summary = await changes.processShowChanges(store, NOW)
  assert.deepEqual(summary, { events: 1, shows: 0, quiet: 0, notified: 0, stale: 1 })
  assert.equal(store.state.notifications.length, 0)
  assert.equal(store.state.events.every((e) => e.done), true, 'the event is closed, not left to come back')
})

test('a change to a show starting within six hours is urgent, so its push ignores quiet hours', async () => {
  const store = memoryStore({ ...base(), shows: { [SHOW]: showAt('2027-07-09T19:00:00Z') }, events: [event(1, { venue: 'Old Hall' })] })
  await changes.processShowChanges(store, NOW)
  assert.equal(store.state.notifications.every((n) => n.urgent), true)
  assert.match(store.state.notifications[0].title, /has a new venue/)
})

// ---- show reminders --------------------------------------------------------------------------------------------------

const candidate = (user, startIso, rsvp = null) => ({ show: { id: SHOW, ...showAt(startIso) }, user_id: user, rsvp_updated_at: rsvp })

test('a reminder is created early but hidden until the time the member chose, once, and follows the show if it moves', async () => {
  const store = memoryStore({
    members: { [BEN]: { settings: { reminder_lead: 'evening_before' } }, [CAL]: { settings: { reminder_lead: 'morning_of' } }, [DEE]: { settings: { reminder_lead: 'off' } } },
    candidates: [candidate(BEN, '2027-07-11T00:00:00Z'), candidate(CAL, '2027-07-11T00:00:00Z'), candidate(DEE, '2027-07-11T00:00:00Z')],
  })
  const summary = await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))
  assert.deepEqual(summary, { candidates: 3, scheduled: 2, created: 2 })
  const byUser = Object.fromEntries(store.state.notifications.map((n) => [n.user_id, n]))
  assert.equal(byUser[BEN].visible_at, '2027-07-09T22:00:00.000Z') // 6 PM Eastern the evening before
  assert.equal(byUser[CAL].visible_at, '2027-07-10T13:00:00.000Z') // 9 AM Eastern the morning of
  assert.equal(byUser[BEN].category, 'show_reminders')
  assert.equal(byUser[BEN].reason, 'You are going to this show and asked for a reminder.')
  assert.equal((await reminders.generateShowReminders(store, at('2027-07-09T16:00:00Z'))).created, 0, 'a second run adds nothing')

  // The show moves a day later: the change notice withdraws the hidden reminders; the next run creates new ones for the new start.
  store.state.shows.set(SHOW, showAt('2027-07-12T00:00:00Z'))
  store.state.events.push({ ...event(1, { date_time: '2027-07-11T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }), done: false, created_at: NOW.toISOString() })
  store.state.audience[SHOW] = []
  await changes.processShowChanges(store, at('2027-07-09T17:00:00Z'))
  assert.equal(store.state.notifications.filter((n) => n.cancelled_at).length, 2)
  store.state.candidates = [candidate(BEN, '2027-07-12T00:00:00Z'), candidate(CAL, '2027-07-12T00:00:00Z')]
  assert.equal((await reminders.generateShowReminders(store, at('2027-07-10T12:00:00Z'))).created, 2)
})

test('a member who never chose a timing is reminded at 9 AM on the morning of the show (the default)', async () => {
  const store = memoryStore({ members: { [BEN]: {} }, candidates: [candidate(BEN, '2027-07-11T00:00:00Z')] })
  assert.equal((await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))).created, 1)
  assert.equal(store.state.notifications[0].visible_at, '2027-07-10T13:00:00.000Z') // 9 AM Eastern on the 10th (the show is at 8 PM that evening)
})

test('a member who said Going after the reminder was due is not reminded; a show too soon or too far is skipped', async () => {
  const store = memoryStore({ members: { [BEN]: { settings: { reminder_lead: 'evening_before' } }, [CAL]: {}, [DEE]: {} }, candidates: [
    candidate(BEN, '2027-07-11T00:00:00Z', '2027-07-10T14:00:00Z'), // decided at 10 AM, reminder was due 6 PM the day before
    candidate(CAL, '2027-07-10T12:30:00Z'), // starts in 30 minutes
    candidate(DEE, '2027-07-14T00:00:00Z'), // days away
  ] })
  const summary = await reminders.generateShowReminders(store, at('2027-07-10T12:00:00Z'))
  assert.deepEqual([summary.candidates, summary.created], [3, 0])
})

const evening = { settings: { reminder_lead: 'evening_before' } }
const standing = (store) => store.state.notifications.filter((n) => n.kind === 'show.reminder' && !n.cancelled_at)

test('a venue change on the day before a show does not lose the reminder: it stands again, at its time, with the new venue', async () => {
  const store = memoryStore({ members: { [BEN]: evening }, shows: { [SHOW]: showAt('2027-07-11T00:00:00Z') }, audience: { [SHOW]: [{ user_id: BEN, status: 'going' }] }, candidates: [candidate(BEN, '2027-07-11T00:00:00Z')] })
  await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))
  const moved = showAt('2027-07-11T00:00:00Z', { venue: 'Annex', venue_time_zone: 'America/New_York' })
  store.state.shows.set(SHOW, moved)
  store.state.candidates = [{ ...candidate(BEN, '2027-07-11T00:00:00Z'), show: { id: SHOW, ...moved } }]
  store.state.events.push({ ...event(1, { venue: 'Main Hall' }), done: false, created_at: '2027-07-09T15:50:00Z' })
  const summary = await job.runNotificationJob(store, null, at('2027-07-09T16:00:00Z'))
  assert.equal(summary.counts.reminders_updated, 1)
  const [reminder, ...more] = standing(store)
  assert.equal(more.length, 0)
  assert.equal(new Date(reminder.visible_at).toISOString(), '2027-07-09T22:00:00.000Z')
  assert.match(reminder.body, /Annex/)
  await job.runNotificationJob(store, null, at('2027-07-09T22:05:00Z'))
  assert.ok(standing(store)[0].planned_at, 'it is delivered when it is due')
})

test('a show that is postponed or cancelled and then restored for the same day has its one reminder back; while it is off nobody is reminded', async () => {
  for (const status of ['postponed', 'cancelled']) {
    const show = showAt('2027-07-11T00:00:00Z', { venue_time_zone: 'America/New_York', lifecycle_status: null, lifecycle_changed_at: null })
    const going = [{ ...candidate(BEN, '2027-07-11T00:00:00Z'), show: { id: SHOW, ...show } }]
    const store = memoryStore({ members: { [BEN]: evening }, shows: { [SHOW]: show }, audience: { [SHOW]: [{ user_id: BEN, status: 'going' }] }, candidates: going })
    await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))
    const change = async (id, from, to, candidates, now) => {
      store.state.shows.set(SHOW, { ...show, ...to })
      store.state.candidates = candidates // the database leaves out a show that is off
      store.state.events.push({ ...event(id, { ...show, ...from }), done: false, created_at: now })
      return (await job.runNotificationJob(store, null, at(now))).counts
    }
    const off = { lifecycle_status: status, lifecycle_changed_at: '2027-07-09T15:40:00Z' }
    assert.equal((await change(1, {}, off, [], '2027-07-09T16:00:00Z')).changes_notified, 1)
    assert.equal(standing(store).length, 0, status)
    assert.equal((await change(2, off, { lifecycle_changed_at: '2027-07-09T16:40:00Z' }, going, '2027-07-09T17:00:00Z')).changes_notified, 1)
    assert.deepEqual(standing(store).map((n) => [new Date(n.visible_at).toISOString(), n.planned_at]), [['2027-07-09T22:00:00.000Z', null]], status)
    assert.equal(store.state.notifications.filter((n) => n.kind === 'show.reminder').length, 1, 'the same one, not a second')
  }
})

test('a show moved away and back keeps one reminder, and a delivered one is not given again', async () => {
  const store = memoryStore({ members: { [BEN]: evening }, candidates: [candidate(BEN, '2027-07-11T00:00:00Z')] })
  await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))
  store.state.candidates = [candidate(BEN, '2027-07-11T02:00:00Z')]
  assert.deepEqual(await reminders.generateShowReminders(store, at('2027-07-09T15:05:00Z')), { candidates: 1, scheduled: 1, created: 1, withdrawn: 1 })
  store.state.candidates = [candidate(BEN, '2027-07-11T00:00:00Z')]
  assert.deepEqual(await reminders.generateShowReminders(store, at('2027-07-09T15:10:00Z')), { candidates: 1, scheduled: 1, created: 0, updated: 1, withdrawn: 1 })
  assert.equal(standing(store).length, 1)
  assert.match(standing(store)[0].dedup_key, new RegExp(`:${at('2027-07-11T00:00:00Z').getTime()}$`))
  standing(store)[0].planned_at = '2027-07-09T22:00:00Z'
  const before = structuredClone(store.state.notifications)
  await reminders.generateShowReminders(store, at('2027-07-09T22:05:00Z'))
  assert.deepEqual(store.state.notifications, before)
})

test('a member who is no longer Going, or switched reminders off, is not reminded; Going again brings the reminder back', async () => {
  const store = memoryStore({ members: { [BEN]: evening, [CAL]: evening }, candidates: [candidate(BEN, '2027-07-11T00:00:00Z'), candidate(CAL, '2027-07-11T00:00:00Z')] })
  await reminders.generateShowReminders(store, at('2027-07-09T15:00:00Z'))
  store.state.candidates = [candidate(CAL, '2027-07-11T00:00:00Z')]
  store.state.members.set(CAL, { settings: { reminder_lead: 'off' } })
  assert.equal((await reminders.generateShowReminders(store, at('2027-07-09T15:05:00Z'))).withdrawn, 2)
  assert.equal(standing(store).length, 0)
  store.state.candidates = [candidate(BEN, '2027-07-11T00:00:00Z', '2027-07-09T16:00:00Z')]
  await reminders.generateShowReminders(store, at('2027-07-09T16:05:00Z'))
  assert.deepEqual(standing(store).map((n) => n.user_id), [BEN])
})

test('a show that returns to an earlier state is news again, also when the edits were hours apart; a second run over the same state is not', async () => {
  const first = { date_time: '2027-07-19T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }
  const other = { ...first, date_time: '2027-07-20T00:00:00Z' }
  const store = memoryStore({ ...base(), shows: {} })
  const edit = async (id, from, to) => {
    store.state.shows.set(SHOW, showAt(to.date_time))
    store.state.events.push({ ...event(id, from), done: false, created_at: NOW.toISOString() })
    return (await changes.processShowChanges(store, NOW)).notified
  }
  assert.equal(await edit(1, first, other), 3)
  assert.equal(await edit(2, other, first), 3)
  assert.equal(await edit(3, first, other), 3, 'the last thing they heard was the first date')
  store.state.events.at(-1).done = false
  assert.equal((await changes.processShowChanges(store, NOW)).notified, 0)
})

test('one show that fails does not hold back the notices of the others, and only its own events stay for the next run', async () => {
  const OTHER = synthetic(99)
  const seed = { ...base(), audience: { ...audience, [OTHER]: [{ user_id: BEN, status: 'going' }] }, shows: { [SHOW]: showAt('2027-07-19T00:00:00Z'), [OTHER]: showAt('2027-07-19T00:00:00Z') } }
  const store = memoryStore({ ...seed, events: [event(1, { venue: 'Old Hall' }), event(2, { venue: 'Old Hall' }, null, OTHER)] })
  const read = store.showAudience
  store.showAudience = async (id) => { if (id === SHOW) throw new Error('synthetic failure'); return read(id) }
  await assert.rejects(changes.processShowChanges(store, NOW), /synthetic failure/)
  assert.deepEqual(store.state.notifications.map((n) => n.topic), [`show:${OTHER}`])
  assert.deepEqual(store.state.events.map((e) => e.done), [false, true])
  store.showAudience = read
  assert.equal((await changes.processShowChanges(store, NOW)).notified, 3)
})

// ---- the job ---------------------------------------------------------------------------------------------------------

test('one run creates, plans and sends, and an overlapping call answers busy without touching anything', async () => {
  const store = memoryStore({
    ...base(), members: { [BEN]: { settings: noQuiet }, [CAL]: { settings: noQuiet }, [ADA]: {} }, devices: { [BEN]: ['phone'] },
    shows: { [SHOW]: showAt('2027-07-19T00:00:00Z') },
    events: [event(1, { venue: 'Old Hall' }, ADA)],
  })
  const sender = fakeSender()
  const now = new Date()
  const first = await job.runNotificationJob(store, sender, now)
  assert.equal(first.status, 'succeeded')
  assert.deepEqual([first.counts.changes_notified, first.counts.plan_deliveries, first.counts.send_sent], [2, 1, 1])
  assert.equal(sender.sent.length, 1)
  assert.deepEqual(store.state.runs.map((run) => run.status), ['succeeded'])
  assert.ok(Object.values(store.state.runs[0].summary).every((value) => typeof value === 'number'), 'the run summary holds counts only')

  store.state.runs.push({ id: 'live', job: 'notifications', status: 'running' })
  assert.deepEqual(await job.runNotificationJob(store, sender, now), { status: 'busy' })
  store.state.runs.pop()
  assert.equal((await job.runNotificationJob(store, sender, now)).counts.send_sent, 0, 'a second run sends nothing twice')
  assert.equal(sender.sent.length, 1)
})

test('without push keys the job still creates and plans, and says so; a failing step is recorded and does not stop the others', async () => {
  const store = memoryStore({ ...base(), devices: { [BEN]: ['phone'] }, shows: { [SHOW]: showAt('2027-07-19T00:00:00Z') }, events: [event(1, { venue: 'Old Hall' })] })
  const result = await job.runNotificationJob(store, null, NOW)
  assert.equal(result.status, 'succeeded')
  assert.deepEqual([result.counts.changes_notified, result.counts.send_unconfigured, result.counts.plan_deliveries], [3, 1, 0])

  const broken = memoryStore({ ...base(), shows: { [SHOW]: showAt('2027-07-19T00:00:00Z') }, events: [event(1, { venue: 'Old Hall' })] })
  broken.reminderCandidates = async () => { throw new TypeError('secret member detail') }
  const logged = []
  const original = console.error
  console.error = (...args) => logged.push(args.join(' '))
  try {
    const outcome = await job.runNotificationJob(broken, fakeSender(), NOW)
    assert.deepEqual([outcome.status, outcome.failedSteps], ['failed', ['reminders']])
    assert.equal(outcome.counts.changes_notified, 3)
  } finally { console.error = original }
  assert.equal(logged.some((line) => line.includes('secret member detail')), false)
  assert.equal(broken.state.runs[0].errorCode, 'step_failed')
  assert.deepEqual(broken.state.runs[0].summary.failed_step_names, ['reminders'], 'the step is named, never its error')
})

test('retention runs once in the quiet small hours (four times a day) and not on every run', async () => {
  const store = memoryStore({})
  await job.runNotificationJob(store, null, at('2027-07-09T03:02:00Z'))
  await job.runNotificationJob(store, null, at('2027-07-09T03:07:00Z'))
  await job.runNotificationJob(store, null, at('2027-07-09T09:01:00Z'))
  await job.runNotificationJob(store, null, at('2027-07-09T10:01:00Z'))
  assert.equal(store.state.maintenanceRuns, 2)
})

test('the counting is checked once an hour, after everything else, and a problem fails that step alone', async () => {
  const store = memoryStore({})
  let checks = 0
  const run = (when, check) => job.runNotificationJob(store, null, at(when), undefined, undefined, check)
  for (const when of ['2027-07-09T03:02:00Z', '2027-07-09T03:07:00Z', '2027-07-09T03:57:00Z', '2027-07-09T04:01:00Z']) await run(when, async () => { checks += 1; return { healthy: 1, verified_days: 2 } })
  assert.equal(checks, 2)
  const logged = console.error
  console.error = () => {}
  try {
    const outcome = await run('2027-07-09T05:00:00Z', async () => { throw new Error('found a problem') })
    assert.deepEqual([outcome.status, outcome.failedSteps], ['failed', ['counting']])
  } finally { console.error = logged }
})

// ---- the member's own test --------------------------------------------------------------------------------------------

test('a test notification reaches only the member who asked, once every thirty seconds, and removes a device the push service dropped', async () => {
  const store = memoryStore({ members: { [BEN]: {}, [CAL]: {} }, devices: { [BEN]: ['phone', 'old'], [CAL]: ['cal-phone'] } })
  const sender = fakeSender((target) => (target.endpoint.endsWith('/old') ? { status: 'gone' } : { status: 'sent' }))
  const result = await selfTest.sendSelfTest(store, sender, BEN, NOW)
  assert.deepEqual(result, { status: 'sent', devices: 2, delivered: 1, removed: 1, failed: 0 })
  assert.deepEqual(sender.sent.map((s) => s.target.endpoint.split('/').pop()).sort(), ['old', 'phone'])
  assert.deepEqual(store.state.removedDevices, ['old'])
  assert.equal(store.state.notifications.length, 1)
  assert.equal(store.state.notifications[0].user_id, BEN)
  assert.equal((await selfTest.sendSelfTest(store, sender, BEN, new Date(NOW.getTime() + 10_000))).status, 'rate_limited')
  assert.equal((await selfTest.sendSelfTest(store, sender, BEN, new Date(NOW.getTime() + 31_000))).status, 'sent')
  const nobody = memoryStore({ members: { [DEE]: {} } })
  assert.equal((await selfTest.sendSelfTest(nobody, sender, DEE, NOW)).status, 'no_devices')
})

// ---- achievements (the consumer that runs under the member's own session) -----------------------------------------------

const achievements = await import('../../lib/notifications/consumers/achievements.ts')

/** A Supabase session double: the member's stored choice for the category, and a record of what is inserted. */
const session = (preference, insertError = null) => {
  const inserted = []
  return {
    inserted,
    from(table) {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: preference, error: null }), insert: async (row) => { inserted.push([table, row]); return { error: insertError } } }
      return query
    },
  }
}
const unlocked = [{ id: 'first_show|', name: 'First Show', accomplishment: 'Attended your first show.' }]

test('an unlock is recorded in the member\'s own history under their own session, as an in-app entry only by default', async () => {
  const supabase = session(null)
  await achievements.recordAchievementNotifications(supabase, BEN, unlocked)
  assert.equal(supabase.inserted.length, 1)
  const [table, row] = supabase.inserted[0]
  assert.equal(table, 'notifications')
  assert.deepEqual([row.user_id, row.category, row.kind, row.url, row.dedup_key, row.in_app, row.topic], [BEN, 'achievements', 'achievement.unlocked', '/profile/badges?achievement=first_show', 'achievement:first_show|', true, null])
  assert.equal(row.title, 'You unlocked First Show')
  assert.equal('urgent' in row || 'visible_at' in row || 'planned_at' in row, false, 'a member session sets none of the engine\'s columns')
})

test('an unlock is not recorded when the member turned the category off, and a failure to record never fails the unlock', async () => {
  const off = session({ in_app: false, push: false })
  await achievements.recordAchievementNotifications(off, BEN, unlocked)
  assert.equal(off.inserted.length, 0)
  const pushOnly = session({ in_app: false, push: true })
  await achievements.recordAchievementNotifications(pushOnly, BEN, unlocked)
  assert.equal(pushOnly.inserted[0][1].in_app, false)
  const refused = session(null, { code: '23505' })
  await assert.doesNotReject(achievements.recordAchievementNotifications(refused, BEN, unlocked))
  const throwing = { from() { throw new Error('boom') } }
  await assert.doesNotReject(achievements.recordAchievementNotifications(throwing, BEN, unlocked))
  await achievements.recordAchievementNotifications(session(null), BEN, [])
})
