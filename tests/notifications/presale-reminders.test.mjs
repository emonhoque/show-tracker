// FT-0314: the presale reminder in Show Tracker as a producer of the notification engine, against the in-memory store. Who is asked for is decided by the
// database (tests/db/features/show-presales-database.mjs). Verified here: one notice 15 minutes before the start however often the job runs; nothing early or
// late; a moved presale gets a notice of its own; a cancelled one none; push only for those who chose it, and then also in quiet hours; no code or link in the
// text. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const { generatePresaleReminders } = await import('../../lib/notifications/consumers/presales.ts')
const { runNotificationJob } = await import('../../lib/notifications/job.ts')
const { presaleReminderContent, pushText } = await import('../../lib/notifications/templates.ts')
const { categoryDefinition, MEMBER_CATEGORIES } = await import('../../lib/notifications/categories.ts')

const [ADA, BEN, CAL] = [1, 2, 3].map(synthetic)
const SHOW = 'c0000000-0000-4000-8000-0000000000e1'
const START = '2027-07-09T14:00:00Z'
const at = (iso) => new Date(iso)
const quiet = { quiet_enabled: false }
const presale = (user, over = {}) => ({ presale_id: 'p1', show_id: SHOW, title: 'Fixture Fest', presale_type: 'fan_club', provider: 'Ticketmaster', starts_at: START, time_zone: 'America/New_York', user_id: user, answer: 'going', ...over })

test('a member sees the category: in the Center from the start, pushed only when chosen', () => {
  assert.deepEqual(categoryDefinition('presales').defaults, { inApp: true, push: false })
  assert.ok(MEMBER_CATEGORIES.some((category) => category.id === 'presales'))
})

test('one notice fifteen minutes before the start, however often the job runs; nothing earlier, nothing after the start', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: quiet }, [BEN]: { settings: quiet } }, presaleCandidates: [presale(ADA), presale(BEN, { answer: 'maybe' })] })
  assert.deepEqual(await generatePresaleReminders(store, at('2027-07-09T13:40:00Z')), { candidates: 0, created: 0 })
  assert.deepEqual(await generatePresaleReminders(store, at('2027-07-09T13:45:02Z')), { candidates: 2, created: 2 })
  assert.deepEqual(await generatePresaleReminders(store, at('2027-07-09T13:50:01Z')), { candidates: 2, created: 0 })
  assert.deepEqual(await generatePresaleReminders(store, at('2027-07-09T14:00:01Z')), { candidates: 0, created: 0 })
  const rows = store.state.notifications
  assert.equal(rows.length, 2)
  assert.deepEqual([rows[0].category, rows[0].kind, rows[0].url, rows[0].topic, rows[0].urgent, rows[0].visible_at],
    ['presales', 'presale.reminder', `/shows/${SHOW}#presales`, `show:${SHOW}`, true, '2027-07-09T13:45:02.000Z'])
  assert.deepEqual(rows.map((row) => row.reason), ['You are going and have no ticket yet.', 'You answered Maybe for this show.'])
})

test('a run a moment before the fifteen minutes counts as on time, so nobody waits for the next one; a run that comes late still tells them before the start', async () => {
  const early = memoryStore({ members: { [ADA]: { settings: quiet } }, presaleCandidates: [presale(ADA)] })
  assert.equal((await generatePresaleReminders(early, at('2027-07-09T13:44:30Z'))).created, 1)
  const late = memoryStore({ members: { [ADA]: { settings: quiet } }, presaleCandidates: [presale(ADA)] })
  assert.equal((await generatePresaleReminders(late, at('2027-07-09T13:57:00Z'))).created, 1)
})

test('a presale that is moved gets a notice for its new time, also when the old one was already sent; a cancelled one gets none', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: quiet } }, presaleCandidates: [presale(ADA)] })
  await generatePresaleReminders(store, at('2027-07-09T13:46:00Z'))
  store.state.presaleCandidates = [presale(ADA, { starts_at: '2027-07-09T16:00:00Z' })]
  assert.equal((await generatePresaleReminders(store, at('2027-07-09T13:51:00Z'))).created, 0)
  assert.equal((await generatePresaleReminders(store, at('2027-07-09T15:46:00Z'))).created, 1)
  store.state.presaleCandidates = []
  assert.equal((await generatePresaleReminders(store, at('2027-07-09T15:51:00Z'))).created, 0)
})

test('two presales of one show that start together are two notices', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: quiet } }, presaleCandidates: [presale(ADA), presale(ADA, { presale_id: 'p2', presale_type: 'venue' })] })
  assert.equal((await generatePresaleReminders(store, at('2027-07-09T13:46:00Z'))).created, 2)
})

test('the job pushes only to a member who chose push, also in quiet hours, and creates nothing for one who switched the category off', async () => {
  const now = new Date() // what is due to be sent is judged on the real clock
  const night = { quiet_enabled: true, quiet_start: '00:00', quiet_end: '23:59', timezone: 'UTC', lock_screen_details: true }
  const store = memoryStore({
    members: {
      [ADA]: { settings: night, choices: [{ category: 'presales', in_app: true, push: true }] },
      [BEN]: { settings: night },
      [CAL]: { settings: night, choices: [{ category: 'presales', in_app: false, push: false }] },
    },
    devices: { [ADA]: ['ada-phone'], [BEN]: ['ben-phone'], [CAL]: ['cal-phone'] },
    presaleCandidates: [ADA, BEN, CAL].map((user) => presale(user, { starts_at: new Date(now.getTime() + 14 * 60_000).toISOString() })),
  })
  const sent = []
  const sender = { send: async (device, message) => { sent.push([device, message]); return { status: 'ok' } } }
  const summary = await runNotificationJob(store, sender, now)
  assert.equal(summary.status, 'succeeded')
  assert.deepEqual([summary.counts.presales_candidates, summary.counts.presales_created], [3, 2])
  assert.deepEqual(store.state.notifications.map((row) => row.user_id).sort(), [ADA, BEN].sort())
  assert.equal(store.state.deliveries.length, 1)
  assert.equal(sent.length, 1)
})

test('the text gives the show, the sale and its start on the clock of the presale, and is generic when the lock screen hides details', () => {
  assert.deepEqual(presaleReminderContent(presale(ADA)), { title: 'Fixture Fest: presale at 10:00 AM EDT', body: 'Fan club presale at Ticketmaster.', reason: 'You are going and have no ticket yet.' })
  assert.deepEqual(presaleReminderContent(presale(ADA, { presale_type: 'general_sale' })).title, 'Fixture Fest goes on sale at 10:00 AM EDT')
  assert.equal(presaleReminderContent(presale(ADA, { presale_type: 'general_sale' })).body, 'General sale at Ticketmaster.')
  assert.equal(presaleReminderContent(presale(ADA, { presale_type: 'other' })).body, 'Presale at Ticketmaster.')
  assert.ok(presaleReminderContent(presale(ADA, { title: 'T'.repeat(300) })).title.endsWith('presale at 10:00 AM EDT'), 'a long title never cuts the time off')
  assert.deepEqual(pushText({ category: 'presales', title: 'Fixture Fest', body: 'x' }, false), { title: 'Show Tracker', body: 'A presale is about to start.' })
})
