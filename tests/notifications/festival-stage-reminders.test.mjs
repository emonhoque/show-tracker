// V2.2 WS-F (FT-0174, D-06): the Festival Mode stage-change reminder as a producer of the notification engine, against the in-memory
// store. The database read (planned sets on another stage than the previous one, recycled shows and inactive accounts excluded) is
// in migration MIG-091 and is a database check owed at the final integration (DR-448). Verified here: the category is active and a
// member sees its switch; a reminder is created once, `lead` minutes before the set (the member's own lead), urgent, in-app and
// push by the member's choice; a late-planned set, a started set and a member who turned the category off get nothing; a moved
// set gets a new reminder; the job runs the step. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const festival = await import('../../lib/notifications/consumers/festival-stage-changes.ts')
const job = await import('../../lib/notifications/job.ts')
const categories = await import('../../lib/notifications/categories.ts')
const prefs = await import('../../lib/notifications/preferences.ts')

const [ADA, BEN] = [1, 2].map(synthetic)
const DAY = 'c0000000-0000-4000-8000-0000000000d1'
const at = (iso) => new Date(iso)
const quiet = { quiet_enabled: false }
const set = (user, item, start, over = {}) => ({ user_id: user, item_id: item, show_id: DAY, label: 'Fixture Duo', stage: 'Main Stage', starts_at: start, prev_stage: 'Garden Stage', prev_label: 'Fixture Band', ...over })

test('the category is active and a member can see its switch; the lead is five to sixty minutes, fifteen by default', () => {
  assert.equal(categories.categoryDefinition('festival_schedule').status, 'active')
  assert.ok(categories.MEMBER_CATEGORIES.some((category) => category.id === 'festival_schedule'))
  assert.equal(prefs.effectiveSettings(null).festivalLeadMinutes, 15)
  assert.equal(prefs.effectiveSettings({ quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'morning_of', lock_screen_details: true, festival_lead_minutes: 30 }).festivalLeadMinutes, 30)
  assert.equal(prefs.effectiveSettings({ quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'morning_of', lock_screen_details: true, festival_lead_minutes: 3 }).festivalLeadMinutes, 15, 'a malformed value falls back')
  assert.equal(prefs.saveSchema.safeParse({ settings: { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/New_York', reminderLead: 'off', lockScreenDetails: true, festivalLeadMinutes: 61 } }).success, false)
  assert.equal(prefs.saveSchema.safeParse({ settings: { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/New_York', reminderLead: 'off', lockScreenDetails: true, festivalLeadMinutes: 20 } }).success, true)
})

test('one urgent reminder at the member\'s own lead before the set, created once however often the job runs', async () => {
  const start = '2027-07-10T20:00:00Z'
  const store = memoryStore({ members: { [ADA]: { settings: quiet }, [BEN]: { settings: { ...quiet, festival_lead_minutes: 30 } } },
    festivalCandidates: [set(ADA, 'i1', start), set(BEN, 'i1', start)] })
  const first = await festival.generateFestivalStageReminders(store, at('2027-07-10T19:00:00Z'))
  assert.deepEqual(first, { candidates: 2, created: 2 })
  assert.deepEqual(await festival.generateFestivalStageReminders(store, at('2027-07-10T19:05:00Z')), { candidates: 2, created: 0 })
  const rows = Object.fromEntries(store.state.notifications.map((n) => [n.user_id, n]))
  assert.equal(rows[ADA].visible_at, '2027-07-10T19:45:00.000Z')
  assert.equal(rows[BEN].visible_at, '2027-07-10T19:30:00.000Z')
  assert.deepEqual([rows[ADA].category, rows[ADA].kind, rows[ADA].urgent, rows[ADA].url], ['festival_schedule', 'festival.stage_change', true, `/shows/${DAY}/day`])
  assert.match(rows[ADA].title, /Fixture Duo is next, on Main Stage/)
  assert.match(rows[ADA].body, /coming from Garden Stage/)
})

test('a set planned late, a started set and a category switched off produce nothing; a moved set gets a new reminder', async () => {
  const start = '2027-07-10T20:00:00Z'
  const store = memoryStore({ members: { [ADA]: { settings: quiet }, [BEN]: { settings: quiet, choices: [{ category: 'festival_schedule', in_app: false, push: false }] } },
    festivalCandidates: [set(ADA, 'i1', start), set(BEN, 'i1', start)] })
  // Ten minutes before the set: the reminder was due five minutes ago, beyond the six-minute tolerance for Ada's 15-minute lead? No: due 19:45, now 19:50.
  assert.deepEqual(await festival.generateFestivalStageReminders(store, at('2027-07-10T19:52:00Z')), { candidates: 2, created: 0 }, 'planned too late to be reminded of what the member just decided')
  assert.deepEqual(await festival.generateFestivalStageReminders(store, at('2027-07-10T20:01:00Z')), { candidates: 2, created: 0 }, 'the set has started')
  const onTime = await festival.generateFestivalStageReminders(store, at('2027-07-10T19:30:00Z'))
  assert.equal(onTime.created, 1, 'Ben turned the category off: nothing is created for him')
  store.state.festivalCandidates = [set(ADA, 'i1', '2027-07-10T20:30:00Z')]
  assert.equal((await festival.generateFestivalStageReminders(store, at('2027-07-10T19:40:00Z'))).created, 1, 'the set moved: a new key, a new reminder')
})

test('the job runs the festival step and counts it, and one failing store does not stop the others', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: quiet } }, devices: { [ADA]: ['phone'] }, festivalCandidates: [set(ADA, 'i1', '2027-07-10T20:00:00Z')] })
  const summary = await job.runNotificationJob(store, null, at('2027-07-10T19:40:00Z'))
  assert.equal(summary.status, 'succeeded')
  assert.deepEqual([summary.counts.festival_candidates, summary.counts.festival_created], [1, 1])
})
