// V2.1 Task 6 (FT-0074, DR-416): the post-show attendance review as a producer of the notification engine. It runs against the
// in-memory store (tests/helpers/fixtures/notification-store.mjs); the database functions that select the members, and the rule
// that an answered review is never selected, are in tests/db/features/performances-database.mjs and on real Auth (LR-146).
// What is verified: when a prompt becomes due (the Event Companion window, then the next 10:00 New York time), that it is
// created once per member and show, that it is in-app only by default, that a member's choice, an inactive account and the
// seven-day limit are respected, that a festival edition is one notification keyed on its first day, that a published timetable
// moves the closing time, and that the job runs the step without a second scheduler. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const engine = await import('../../lib/notifications/engine.ts')
const review = await import('../../lib/notifications/consumers/attendance-review.ts')
const job = await import('../../lib/notifications/job.ts')
const categories = await import('../../lib/notifications/categories.ts')
const trigger = await import('../../lib/attendance-review/trigger.ts')

const [ADA, BEN, CAL] = [1, 2, 3].map(synthetic)
const CLUB = 'c0000000-0000-4000-8000-000000000001'
const DAY1 = 'c0000000-0000-4000-8000-0000000000d1'
const DAY2 = 'c0000000-0000-4000-8000-0000000000d2'
const FEST = 'c0000000-0000-4000-8000-0000000000f1'
const at = (iso) => new Date(iso)
// 7:00 PM Eastern on a Friday. With no timetable the companion closes 6 hours later plus 2 hours of grace: 3:00 AM Saturday.
// The next 10:00 AM New York time is Saturday 10:00 EDT = 14:00 UTC.
const SHOW_START = '2027-07-09T23:00:00Z'
const DUE = at('2027-07-10T14:00:00Z')
const show = (id, start, over = {}) => ({ show_id: id, title: 'Fixture Night', date_time: start, venue: 'Fixture Hall', city: 'Fixtureville', festival_id: null, schedule: [], ...over })
const quiet = { quiet_enabled: false }

test('the category is active, in-app on and push off by default, and a member can see its switch', () => {
  const def = categories.categoryDefinition('attendance_review')
  assert.deepEqual([def.status, def.defaults], ['active', { inApp: true, push: false }])
  assert.ok(categories.MEMBER_CATEGORIES.some((category) => category.id === 'attendance_review'))
  assert.equal(categories.categoryDefinition('festival_schedule').status, 'reserved', 'only the category with a producer is switched on')
})

test('nothing before the show is over and the next 10:00 AM; then one in-app notification per member and show', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: quiet }, [BEN]: { settings: quiet } }, devices: { [ADA]: ['phone'] },
    reviewCandidates: [{ show_id: CLUB, user_id: ADA }, { show_id: CLUB, user_id: BEN }], reviewShows: [show(CLUB, SHOW_START)] })
  for (const early of ['2027-07-10T02:59:00Z', '2027-07-10T13:59:00Z']) {
    assert.deepEqual(await review.generateAttendanceReviews(store, at(early)), { candidates: 2, prompts: 0, created: 0 }, `not yet at ${early}`)
  }
  assert.equal(store.state.notifications.length, 0)
  const summary = await review.generateAttendanceReviews(store, at('2027-07-10T14:00:30Z'))
  assert.deepEqual(summary, { candidates: 2, prompts: 2, created: 2 })
  const rows = store.state.notifications
  assert.deepEqual(rows.map((n) => [n.user_id, n.category, n.kind, n.url, n.urgent, n.in_app]).sort(), [
    [ADA, 'attendance_review', 'attendance.review', '/', false, true], [BEN, 'attendance_review', 'attendance.review', '/', false, true]].sort())
  assert.equal(rows[0].dedup_key, `attendance-review:${CLUB}`, 'attendance-review:<show>, unique per member')
  assert.equal(rows[0].topic, `show:${CLUB}`)
  assert.equal(new Date(rows[0].visible_at).toISOString(), DUE.toISOString(), 'visible from 10:00 AM Eastern, not from when the job noticed')
  assert.match(rows[0].title, /Which sets did you see at Fixture Night\?/)
  assert.doesNotMatch(`${rows[0].title} ${rows[0].body} ${rows[0].reason}`, /Ada|Ben|ticket|plan|\$/i, 'no private detail')
  // Another run, an hour later and a day later: the same notification, never a second.
  for (const later of ['2027-07-10T15:00:00Z', '2027-07-11T09:00:00Z']) assert.equal((await review.generateAttendanceReviews(store, at(later))).created, 0)
  assert.equal(store.state.notifications.length, 2)
})

test('it is in-app only by default: a member with a device gets no push; push is planned only for a member who chose it', async () => {
  const store = memoryStore({
    members: { [ADA]: { settings: quiet }, [BEN]: { settings: quiet, choices: [{ category: 'attendance_review', in_app: true, push: true }] } },
    devices: { [ADA]: ['phone'], [BEN]: ['tablet'] },
    reviewCandidates: [{ show_id: CLUB, user_id: ADA }, { show_id: CLUB, user_id: BEN }], reviewShows: [show(CLUB, SHOW_START)] })
  await review.generateAttendanceReviews(store, at('2027-07-10T14:05:00Z'))
  const plan = await engine.planDeliveries(store, at('2027-07-10T14:06:00Z'), 200, true)
  assert.deepEqual([plan.notifications, plan.deliveries], [2, 1])
  assert.deepEqual(store.state.deliveries.map((d) => [d.user_id, d.subscription_id]), [[BEN, 'tablet']])
})

test('a member who turned the category off, and an account that is not an active member, get nothing; others are unaffected', async () => {
  const store = memoryStore({
    members: { [ADA]: { settings: quiet }, [BEN]: { choices: [{ category: 'attendance_review', in_app: false, push: false }] } }, // Cal is not active
    reviewCandidates: [{ show_id: CLUB, user_id: ADA }, { show_id: CLUB, user_id: BEN }, { show_id: CLUB, user_id: CAL }], reviewShows: [show(CLUB, SHOW_START)] })
  const summary = await review.generateAttendanceReviews(store, at('2027-07-10T14:05:00Z'))
  assert.deepEqual([summary.prompts, summary.created], [2, 1], 'Cal is not a member and is never prompted; Ben is prompted and then dropped by the engine on his own choice')
  assert.deepEqual(store.state.notifications.map((n) => n.user_id), [ADA])
})

test('the notification stops seven days after it was due: a scheduler that was off announces nothing stale', async () => {
  const store = memoryStore({ members: { [ADA]: {} }, reviewCandidates: [{ show_id: CLUB, user_id: ADA }], reviewShows: [show(CLUB, SHOW_START)] })
  assert.deepEqual(await review.generateAttendanceReviews(store, at('2027-07-17T13:59:00Z')), { candidates: 1, prompts: 1, created: 1 }, 'the last minute of the window')
  const late = memoryStore({ members: { [ADA]: {} }, reviewCandidates: [{ show_id: CLUB, user_id: ADA }], reviewShows: [show(CLUB, SHOW_START)] })
  assert.deepEqual(await review.generateAttendanceReviews(late, at('2027-07-17T14:01:00Z')), { candidates: 1, prompts: 0, created: 0 })
})

test('a published timetable moves the closing time: the show is over when its last set ends, plus the grace', async () => {
  // The last set ends at 4:30 AM Eastern Saturday, so the companion closes at 6:30 AM; 10:00 AM is still the next review hour.
  // A set that ends at 11:30 AM Saturday closes at 1:30 PM, so the next review hour is Sunday 10:00 AM.
  const late = show(CLUB, SHOW_START, { schedule: [{ kind: 'set', starts_at: '2027-07-10T14:30:00Z', ends_at: '2027-07-10T15:30:00Z' }] })
  const store = memoryStore({ members: { [ADA]: {} }, reviewCandidates: [{ show_id: CLUB, user_id: ADA }], reviewShows: [late] })
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-10T14:00:30Z'))).created, 0)
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-10T18:00:00Z'))).created, 0, 'the show is only over at 1:30 PM Eastern, and 10:00 AM has passed')
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-11T14:00:30Z'))).created, 1)
  assert.equal(new Date(store.state.notifications[0].visible_at).toISOString(), '2027-07-11T14:00:00.000Z')
})

test('a festival is one notification for the whole edition, keyed on its first day, due after its last day is over', async () => {
  const days = [show(DAY1, '2027-07-09T16:00:00Z', { festival_id: FEST, title: 'Fixture Fest Day 1' }), show(DAY2, '2027-07-10T16:00:00Z', { festival_id: FEST, title: 'Fixture Fest Day 2' })]
  // Day 2 starts 12:00 PM Eastern Saturday, ends 6 hours later and closes 8 hours after the start: 8:00 PM Eastern. Due Sunday 10:00 AM.
  const store = memoryStore({ members: { [ADA]: {}, [BEN]: {} },
    reviewCandidates: [{ show_id: DAY1, user_id: ADA }, { show_id: DAY2, user_id: ADA }, { show_id: DAY2, user_id: BEN }], reviewShows: days })
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-10T14:00:00Z'))).created, 0, 'day 1 is over, the edition is not')
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-10T23:00:00Z'))).created, 0, 'the edition is over but 10:00 AM has not come')
  const summary = await review.generateAttendanceReviews(store, at('2027-07-11T14:00:30Z'))
  assert.deepEqual([summary.prompts, summary.created], [2, 2])
  const byUser = Object.fromEntries(store.state.notifications.map((n) => [n.user_id, n]))
  assert.equal(byUser[ADA].dedup_key, `attendance-review:${DAY1}`, "the edition's first day, even for Ben, who only went to day 2")
  assert.equal(byUser[BEN].dedup_key, `attendance-review:${DAY1}`)
  assert.match(byUser[ADA].title, /and 1 more day\?$/)
  assert.doesNotMatch(byUser[BEN].title, /more day/)
  assert.equal((await review.generateAttendanceReviews(store, at('2027-07-11T20:00:00Z'))).created, 0)
})

test('the job runs the step on the existing run ledger: an idle run asks once, a busy one creates, and a failing step is isolated', async () => {
  const idle = memoryStore({ members: { [ADA]: {} } })
  const first = await job.runNotificationJob(idle, null, at('2027-07-10T14:05:00Z'))
  assert.equal(first.status, 'succeeded')
  assert.deepEqual([first.counts.reviews_candidates, first.counts.reviews_prompts, first.counts.reviews_created], [0, 0, 0])
  assert.deepEqual(idle.state.calls.filter(([name]) => name.startsWith('review')), [['reviewCandidates']], 'an idle run costs one database call for this step')

  const store = memoryStore({ members: { [ADA]: {} }, reviewCandidates: [{ show_id: CLUB, user_id: ADA }], reviewShows: [show(CLUB, SHOW_START)] })
  const result = await job.runNotificationJob(store, null, at('2027-07-10T14:05:00Z'))
  assert.deepEqual([result.status, result.counts.reviews_created, result.counts.plan_notifications], ['succeeded', 1, 1])
  assert.ok(Object.values(store.state.runs[0].summary).every((value) => typeof value === 'number'))

  const broken = memoryStore({ members: { [ADA]: {} } })
  broken.reviewCandidates = async () => { throw new TypeError('private detail') }
  const logged = []
  const original = console.error
  console.error = (...args) => logged.push(args.join(' '))
  try {
    const outcome = await job.runNotificationJob(broken, null, at('2027-07-10T14:05:00Z'))
    assert.deepEqual([outcome.status, outcome.failedSteps], ['failed', ['reviews']])
  } finally { console.error = original }
  assert.equal(logged.some((line) => line.includes('private detail')), false)
})

test('the producer and the Home card share one rule: the notification is due exactly when the card is open, until the notification expires', () => {
  const club = { id: CLUB, date_time: SHOW_START, festivalId: null, schedule: [] }
  const [prompt] = trigger.reviewPrompts([club], new Set(), [club], at('2027-07-10T14:00:30Z'))
  assert.equal(prompt.dedupeKey, `attendance-review:${CLUB}`)
  assert.equal(prompt.editionKey, CLUB)
  assert.equal(trigger.isReviewDue(prompt, at('2027-07-10T14:00:30Z')), true)
  assert.equal(trigger.isReviewOpen(prompt, at('2027-07-10T08:00:00Z')), true, 'the card opens when the show closes (3:00 AM Eastern), before the 10:00 AM notification')
  assert.equal(trigger.isReviewDue(prompt, at('2027-07-10T08:00:00Z')), false)
  assert.equal(trigger.isReviewDue(prompt, at('2027-07-17T14:00:00Z')), false)
  assert.equal(trigger.isReviewOpen(prompt, at('2027-07-17T14:00:00Z')), true, 'the card outlives the notification')
})
