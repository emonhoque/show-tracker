// The integration states and the read-only integrations route (no secret leaves it), and the data diagnostics (every check
// explained, classified and linked; aggregates only). Nothing here reaches Supabase or a provider: every one is stubbed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reset, t, root } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel, migrationRel } from '../helpers/database/migration-source.mjs'

const directories = await import('../../lib/admin-directories.ts')
const sections = await import('../../lib/settings-sections.ts')
const integrations = await import('../../lib/admin-integrations.ts')
const time = await import('../../lib/admin-time.ts')
const diagnostics = await import('../../lib/data-diagnostics.ts')
const runs = await import('../../lib/job-runs.ts')
const spotifyRefresh = await import('../../lib/spotify-refresh.ts')
const integrationsRoute = await import('../../app/api/admin/integrations/route.ts')
const dataRoute = await import('../../app/api/admin/data/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const MIGRATION = source(chainRel('20261209190000_administration_expansion.sql'))
// FT-0304 redefines the overview (live shows only, and the recycling bin as one more check). The diagnostics are the checks of both.
const RECYCLING = source(migrationRel('20261222100000_show_recycling_bin.sql'))

// ---- Integrations ------------------------------------------------------------------------------------------------------

test('states: each integration reports one honest state from existing facts', () => {
  const run = (fields) => ({ id: 1, trigger: 'scheduled', started_at: '2026-12-09T10:00:00Z', finished_at: '2026-12-09T10:01:00Z', claimed: 2, linked: 1, unmatched: 1, ambiguous: 0, failed: 0, stale: 0, released: 0, requests: 3, stop_reason: 'done', ...fields })
  const status = (fields) => ({ enabled: true, changed_at: null, changed_by: null, running: false, counts: {}, runs: [], budget: { total: 0, background: 0, paused: false }, ...fields })
  assert.equal(integrations.stateForReleaseMatching(null), 'unknown')
  assert.equal(integrations.stateForReleaseMatching(status({ enabled: false, runs: [run()] })), 'disabled')
  assert.equal(integrations.stateForReleaseMatching(status({ running: true })), 'running')
  assert.equal(integrations.stateForReleaseMatching(status({})), 'never_run')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run()] })), 'successful')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ failed: 2 })] })), 'failed')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ stop_reason: 'error' })] })), 'failed')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ finished_at: null, stop_reason: null })] })), 'unknown')
  // MIG-083: with the scheduler heartbeat, "on" is judged by the scheduler's own calls and runs, never by an administrator's batch.
  const now = '2026-12-09T12:00:00Z'
  const adminBatch = run({ trigger: 'administrator', started_at: '2026-12-09T11:58:00Z' })
  assert.equal(integrations.stateForReleaseMatching(status({ scheduler_called_at: null, last_scheduled_run: null, runs: [adminBatch] }), now), 'attention',
    'on, with a recent administrator batch but no scheduler ever calling, is not "succeeded"')
  assert.equal(integrations.stateForReleaseMatching(status({ scheduler_called_at: '2026-12-09T11:30:00Z', last_scheduled_run: run(), runs: [run()] }), now), 'attention',
    'on, with no scheduler call in the last 15 minutes')
  assert.equal(integrations.stateForReleaseMatching(status({ scheduler_called_at: '2026-12-09T11:57:00Z', last_scheduled_run: run(), runs: [adminBatch] }), now), 'successful')
  assert.equal(integrations.stateForReleaseMatching(status({ scheduler_called_at: '2026-12-09T11:57:00Z', last_scheduled_run: run({ failed: 1 }), runs: [adminBatch] }), now), 'failed',
    'the newest scheduled run decides, not the administrator batch after it')
  assert.equal(integrations.stateForReleaseMatching(status({ scheduler_called_at: '2026-12-09T11:57:00Z', last_scheduled_run: null }), now), 'never_run')
  assert.equal(integrations.stateForReleaseMatching(status({ enabled: false, scheduler_called_at: '2026-12-09T11:57:00Z' }), now), 'disabled')
  const spotify = { configured: true, artists: 10, tracked: 4, newest_check: '2026-12-01T00:00:00Z', oldest_check: '2026-11-01T00:00:00Z' }
  assert.equal(integrations.stateForSpotify({ ...spotify, configured: false }), 'not_configured')
  assert.equal(integrations.stateForSpotify({ ...spotify, tracked: 0 }), 'never_run')
  assert.equal(integrations.stateForSpotify(spotify), 'unmonitored', 'no run history is invented for Spotify sync')
  assert.equal(integrations.stateForBackfill({ last: null }, false), 'not_configured')
  assert.equal(integrations.stateForBackfill({ last: null }, true), 'never_run')
  assert.equal(integrations.stateForBackfill({ last: { at: 'x', by: null, summary: 'Ran the badge backfill: 3 members, 2 awards added' } }, true), 'successful')
  assert.equal(integrations.stateForBackfill({ last: { at: 'x', by: null, summary: 'Ran the badge backfill: 3 members, 0 awards added, 1 failure' } }, true), 'failed')
  const sr = (over = {}) => ({
    enabled: false, approved: true, paused_until: null, paused_at: null, pause_reason: null, changed_at: null, changed_by: null, running: false,
    last_success_at: null, bot_last_claim_at: null,
    coverage: { artists: { total: 5, fresh_7d: 5, overdue: 0, failed: 0, gone: 0, name_mismatches: 0 }, releases: { total: 5, fresh_7d: 5, overdue: 0, failed: 0, gone: 0, from_bot_7d: 0 }, references: { total: 0, fresh_7d: 0, overdue: 0, failed: 0, gone: 0 } },
    name_mismatches: [], runs: [], requests: { today: 0, last_7d: 0, taken_from_bot_today: 0, taken_from_bot_7d: 0, daily: [] }, ...over,
  })
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(null, true, now), 'unknown')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr({ running: true }), true, now), 'running')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr(), false, now), 'not_configured')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr(), true, now), 'disabled')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr({ approved: false, enabled: true, last_success_at: '2026-12-09T11:00:00Z' }), true, now), 'disabled', 'nothing runs before the refresh is approved')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr({ enabled: true, last_success_at: '2026-12-09T11:00:00Z' }), true, now), 'successful')
  assert.equal(spotifyRefresh.stateForSpotifyRefresh(sr({ enabled: true, paused_until: '2026-12-09T13:00:00Z', pause_reason: 'quota_exceeded' }), true, now), 'attention')
  assert.equal(spotifyRefresh.spotifyRefreshFlag(sr({ runs: [{ job: 'artist-pictures', status: 'failed', started_at: now, finished_at: now, error_code: 'spotify_busy', counts: {}, failed_steps: [] }] }), true, now).tone, 'danger')
  for (const state of integrations.INTEGRATION_STATES) assert.ok(integrations.INTEGRATION_STATE_LABELS[state])
})

test('labels: red is a recorded failure, amber a warning or an unreadable record, and every other state is plain text', () => {
  const tones = Object.fromEntries(integrations.INTEGRATION_STATES.map((state) => [state, integrations.flagFor(state)?.tone ?? null]))
  assert.deepEqual(tones, {
    not_configured: 'warning', disabled: null, never_run: null, running: null, successful: null, failed: 'danger', unknown: 'warning', on_demand: null,
    configured: null, delivered: null, verified: null, attention: 'warning', unmonitored: null,
  })
  assert.equal(integrations.flagFor('unknown').label, 'Could not be read')
  assert.match(integrations.INTEGRATION_STATE_LABELS.unmonitored, /^Not monitored/, 'an unmonitored service says so and never reads as working')
})

test('matching: one notice per cause, the label follows the notices, and the words never repeat the label', () => {
  const now = '2026-12-09T12:00:00Z'
  const run = (fields) => ({ id: 1, trigger: 'scheduled', started_at: '2026-12-09T11:56:00Z', finished_at: '2026-12-09T11:57:00Z', claimed: 2, linked: 1, unmatched: 1, ambiguous: 0, failed: 0, stale: 0, released: 0, requests: 3, stop_reason: 'done', ...fields })
  const status = ({ failed = 0, ...fields } = {}) => ({ enabled: true, changed_at: null, changed_by: null, running: false, counts: { all: 9, linked: 5, failed }, runs: [], budget: { total: 0, background: 0, paused: false }, scheduler_called_at: '2026-12-09T11:57:00Z', last_scheduled_run: run(), ...fields })
  const check = (value, tones, label, words) => {
    assert.deepEqual(integrations.matchingNotices(value, now).map((notice) => notice.tone), tones)
    assert.equal(integrations.matchingFlag(value, now)?.label ?? null, label)
    if (words) assert.equal(integrations.matchingWords(value, now), words)
  }
  check(status(), [], null, 'Matching on, last run succeeded')
  check(status({ last_scheduled_run: null }), [], null, 'Matching on, no run recorded yet')
  check(status({ enabled: false, scheduler_called_at: null, last_scheduled_run: null }), [], null, 'Matching off')
  check(status({ running: true }), [], null, 'Matching on, a batch is running now')
  check(status({ failed: 6, last_scheduled_run: run({ failed: 6 }) }), ['danger'], 'Last run had failures', 'Matching on')
  assert.equal(integrations.matchingNotices(status({ failed: 6, last_scheduled_run: run({ failed: 6 }) }), now)[0].text, '6 Apple Music searches failed and can be retried.', 'a failed run and its failed searches are one notice')
  assert.match(integrations.matchingNotices(status({ failed: 1, last_scheduled_run: run({ stop_reason: 'error' }) }), now)[0].text, /stopped by an error\. 1 Apple Music search failed/)
  check(status({ failed: 2 }), ['danger'], 'Searches failed', 'Matching on, last run succeeded')
  check(status({ scheduler_called_at: '2026-12-09T11:00:00Z' }), ['warning'], 'Needs attention', 'Matching on, but the scheduler is not calling')
  check(status({ enabled: false }), ['warning'], 'Needs attention', 'Matching off')
  check(status({ last_scheduled_run: run({ finished_at: null, stop_reason: null }) }), ['warning'], 'Needs attention', 'Matching on')
  check(null, ['warning'], 'Could not be read')
})

test('how long ago: calendar days in New York, minutes for what just happened, and never an invented time', () => {
  const now = '2026-12-17T14:00:00Z' // 9:00 AM in New York
  for (const [value, words] of [
    ['2026-12-17T13:59:40Z', 'just now'], ['2026-12-17T13:59:00Z', '1 minute ago'], ['2026-12-17T13:55:00Z', '5 minutes ago'], ['2026-12-17T06:00:00Z', 'today'],
    ['2026-12-17T04:30:00Z', 'yesterday'], ['2026-12-05T18:00:00Z', '12 days ago'], [null, 'never'], ['not a time', 'at an unknown time'],
  ]) assert.equal(time.adminAgo(value, now), words, String(value))
})

test('states: the notification engine, Web Push and calendar feed separate disabled, configured and verified', () => {
  const now = '2026-12-08T10:00:00Z'
  const run = (status, startedAt = '2026-12-08T09:58:00Z') => ({ status, started_at: startedAt, finished_at: startedAt, error_code: status === 'failed' ? 'step_failed' : null })
  const job = (fields) => ({ told_active: false, readable: true, last_run: null, last_success_at: null, ...fields })
  assert.equal(integrations.stateForScheduler(job({}), now), 'disabled', 'nothing recorded and members are told it is off')
  assert.equal(integrations.stateForScheduler(job({ told_active: true }), now), 'attention', 'members are told it runs, but nothing is recorded yet')
  assert.equal(integrations.stateForScheduler(job({ told_active: true, last_run: run('succeeded'), last_success_at: '2026-12-08T09:58:00Z' }), now), 'verified')
  assert.equal(integrations.stateForScheduler(job({ last_run: run('succeeded'), last_success_at: '2026-12-08T09:58:00Z' }), now), 'verified', 'verified by the record, whatever members are told')
  assert.equal(integrations.stateForScheduler(job({ told_active: true, last_run: run('failed'), last_success_at: '2026-12-08T09:30:00Z' }), now), 'failed', 'a recorded failure, not only an overdue job')
  assert.equal(integrations.stateForScheduler(job({ told_active: true, last_run: run('succeeded', '2026-12-08T09:30:00Z'), last_success_at: '2026-12-08T09:30:00Z' }), now), 'attention', 'overdue: the last success is older than 15 minutes')
  assert.equal(integrations.stateForScheduler(job({ told_active: true, last_run: run('failed', '2026-12-08T09:59:00Z'), last_success_at: '2026-12-08T09:50:00Z' }), now), 'failed')
  assert.equal(integrations.stateForScheduler(job({ last_run: run('succeeded', '2026-12-01T00:00:00Z'), last_success_at: '2026-12-01T00:00:00Z' }), now), 'disabled', 'an old history of a job that members are told is off')
  assert.equal(integrations.stateForScheduler(job({ readable: false }), now), 'unknown', 'a failed read is never reported as off')
  assert.equal(integrations.stateForScheduler(job({ last_success_at: '2026-12-08T09:45:00Z', last_run: run('succeeded', '2026-12-08T09:45:00Z') }), now), 'verified', 'exactly 15 minutes old is fresh')
  assert.equal(integrations.stateForPush({ configured: false, readable: true, last_sent_at: null }), 'disabled')
  assert.equal(integrations.stateForPush({ configured: true, readable: true, last_sent_at: null }), 'configured')
  assert.equal(integrations.stateForPush({ configured: true, readable: true, last_sent_at: '2026-12-08T09:00:00Z' }), 'delivered')
  // History is not health: a past send never reads as verified working.
  assert.notEqual(integrations.stateForPush({ configured: true, readable: true, last_sent_at: '2026-12-08T09:00:00Z' }), 'verified')
  assert.equal(integrations.stateForPush({ configured: true, readable: false, last_sent_at: null }), 'unknown')
  assert.equal(integrations.stateForCalendarFeed({ configured: false }), 'disabled')
  assert.equal(integrations.stateForCalendarFeed({ configured: true }), 'configured', 'never verified from here: the fetch record is private to each member')
  const facts = (scheduler) => ({ scheduler, push: { configured: false, readable: true, last_sent_at: null }, calendar: { configured: false } })
  assert.deepEqual(integrations.notificationAttention(facts(job({})), now), [])
  assert.match(integrations.notificationAttention(facts(job({ last_run: run('succeeded'), last_success_at: '2026-12-08T09:58:00Z' })), now)[0].text, /running, but members are told they are not/)
  assert.match(integrations.notificationAttention(facts(job({ told_active: true })), now)[0].text, /no run has been recorded yet/)
  assert.match(integrations.notificationAttention(facts(job({ told_active: true, last_run: run('failed'), last_success_at: null })), now)[0].text, /last scheduled notification run failed/)
  assert.equal(integrations.notificationAttention(facts(job({ told_active: true, last_run: run('failed'), last_success_at: null })), now)[0].tone, 'danger')
  assert.match(integrations.notificationAttention(facts(job({ readable: false })), now)[0].text, /could not be read/, 'an unreadable record is listed, never silent')
  assert.match(integrations.notificationAttention(facts(job({ told_active: true, last_run: run('succeeded', '2026-12-08T09:00:00Z'), last_success_at: '2026-12-08T09:00:00Z' })), now)[0].text, /no run has succeeded in the last 15 minutes/)
  assert.equal(integrations.INTEGRATION_STATE_LABELS.verified, 'Verified working')
  assert.equal(integrations.INTEGRATION_STATE_LABELS.configured, 'Configured, not verified')
  assert.equal(integrations.INTEGRATION_STATE_LABELS.delivered, 'Sent before, health not confirmed')
})

test('route: read only, built from existing records, configuration as booleans, and no secret in the answer', async () => {
  reset()
  t().tables.artists = [
    { id: 'a1', is_active: true, spotify_id: 'S1', apple_music_artist_id: '1', last_checked: '2026-12-01T00:00:00Z' },
    { id: 'a2', is_active: true, spotify_id: 'S2', apple_music_artist_id: null, last_checked: '2026-11-01T00:00:00Z' },
    { id: 'a3', is_active: false, spotify_id: null, apple_music_artist_id: null, last_checked: null },
  ]
  // The notification job's ledger and the push delivery record, read on the administrator's own session.
  t().tables.job_runs = [
    { id: 'r1', job: 'notifications', status: 'succeeded', started_at: '2026-12-08T09:55:00Z', finished_at: '2026-12-08T09:55:20Z', error_code: null },
    { id: 'r2', job: 'notifications', status: 'failed', started_at: '2026-12-08T10:00:00Z', finished_at: '2026-12-08T10:00:10Z', error_code: 'step_failed' },
    { id: 'r3', job: 'other', status: 'succeeded', started_at: '2026-12-08T11:00:00Z', finished_at: '2026-12-08T11:00:10Z', error_code: null },
  ]
  t().tables.notification_deliveries = [{ id: 'd1', channel: 'push', status: 'sent', sent_at: '2026-12-08T09:56:00Z' }, { id: 'd2', channel: 'push', status: 'failed', sent_at: null }]
  const event = (id, entity_type, changes) => ({ id, occurred_at: '2026-12-08T12:00:00Z', actor_kind: entity_type === 'badge_backfill' ? 'operator' : 'member', actor_id: null, actor_name: entity_type === 'badge_backfill' ? null : 'Ada', actor_username: null, actor_is_admin: true, summary: null,
    changes: [{ entity_type, entity_id: 'e', entity_label: 'x', entity_detail: null, operation: 'created', replaced: null, changes }] })
  t().rpc = (name, args) => {
    if (name === 'admin_apple_music_release_status') return { data: { enabled: false, changed_at: null, changed_by: null, running: false, counts: { all: 0 }, runs: [], budget: { total: 1, background: 0, paused: false } }, error: null }
    if (name === 'admin_spotify_refresh_status') return { data: { enabled: false, approved: true, paused_until: null, paused_at: null, pause_reason: null, changed_at: null, changed_by: null, running: false, last_success_at: null, bot_last_claim_at: null, coverage: { artists: { total: 3, fresh_7d: 1, overdue: 2, failed: 0, gone: 0, name_mismatches: 0 }, releases: { total: 0, fresh_7d: 0, overdue: 0, failed: 0, gone: 0, from_bot_7d: 0 }, references: { total: 0, fresh_7d: 0, overdue: 0, failed: 0, gone: 0 } }, name_mismatches: [], runs: [], requests: { today: 0, last_7d: 0, taken_from_bot_today: 0, taken_from_bot_7d: 0, daily: [] } }, error: null }
    if (name === 'admin_audit_log' && args.p_filter.record === 'badge_backfill') return { data: { events: [event(1, 'badge_backfill', { members: { to: 3 }, awards: { to: 2 }, failures: { to: 0 } })], more: false }, error: null }
    if (name === 'admin_audit_log' && args.p_filter.record === 'show_import') return { data: { events: [event(2, 'show_import', { shows: { to: 5 } })], more: false }, error: null }
    if (name === 'admin_notification_summary') return { data: { deliveries: {}, errors: {}, members_reached: 0, runs: [] }, error: null }
    return assert.fail(`unexpected ${name}`)
  }
  const response = await integrationsRoute.GET()
  assert.equal(response.status, 200)
  const raw = await response.text()
  const facts = JSON.parse(raw)
  assert.deepEqual(facts.spotify, { configured: facts.spotify.configured, artists: 3, tracked: 2, newest_check: '2026-12-01T00:00:00Z', oldest_check: '2026-11-01T00:00:00Z' })
  assert.deepEqual(facts.apple_music, { artists: 3, linked: 1 })
  assert.equal(facts.cron_secret_configured, true)
  assert.equal('discord' in facts, false, 'the retired web-to-Discord notice is no longer reported (V2.2 UI audit)')
  assert.equal(facts.environment, 'local')
  // Notification engine, Web Push and calendar feed: facts only, booleans and timestamps.
  assert.equal(facts.notifications.scheduler.told_active, false, 'members are told it is off unless NOTIFICATIONS_SCHEDULER_ACTIVE is 1')
  assert.equal(facts.notifications.scheduler.readable, true)
  assert.deepEqual(facts.notifications.scheduler.last_run, { status: 'failed', started_at: '2026-12-08T10:00:00Z', finished_at: '2026-12-08T10:00:10Z', error_code: 'step_failed' })
  assert.equal(facts.notifications.scheduler.last_success_at, '2026-12-08T09:55:20Z')
  assert.equal(facts.notifications.push.configured, false, 'no push keys in the test environment')
  assert.equal(facts.notifications.calendar.configured, false, 'no gateway address in the test environment')
  assert.equal(facts.badge_backfill.last.summary, 'Ran the badge backfill: 3 members, 2 awards added')
  assert.equal(facts.bulk_import.recent[0].summary, 'Bulk imported 5 shows: No new venues, artists or groups')
  assert.equal(facts.spotify_refresh.enabled, false)
  assert.deepEqual(t().rpcCalls.map(([name]) => name).sort(), ['admin_apple_music_release_status', 'admin_audit_log', 'admin_audit_log', 'admin_notification_summary', 'admin_spotify_refresh_status'])
  for (const secret of [process.env.CRON_SECRET, process.env.DISCORD_BOT_API_URL, 'hook-value', 'maint22-test']) assert.ok(!raw.includes(secret), `the answer never contains ${secret}`)
  // The route reads configuration only as booleans and never names a credential variable it would print.
  const code = source('app/api/admin/integrations/route.ts')
  assert.doesNotMatch(code, /SPOTIFY_CLIENT_SECRET|SPOTIFY_CLIENT_ID|SERVICE_ROLE|authorization/i)
  assert.match(code, /Boolean\(process\.env\.CRON_SECRET\)/)
  // No runner, schedule or backfill is started from Integrations & Jobs: the only actions are the existing Apple matching ones.
  const page = source('components/admin/IntegrationsJobs.tsx')
  assert.doesNotMatch(page, /\/api\/cron\/|\/api\/badges\/backfill|cron\.schedule/)
  const matching = source('components/admin/ReleaseMatchingCard.tsx') + source('lib/hooks/use-release-matching.ts')
  assert.match(matching, /'\/api\/releases\/apple-music\/matching'/)
  assert.doesNotMatch(matching, /\/api\/cron\/|\/api\/badges\/backfill|cron\.schedule/)
})

test('the scheduled jobs come from one list: how many ran in a day, what they did and which step failed', async () => {
  reset()
  const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
  const row = (job, status, minutes, summary = {}, error_code = null) => ({ id: `${job}${minutes}`, job, status, started_at: at(minutes), finished_at: at(minutes), error_code, summary })
  t().tables.artists = []
  t().tables.job_runs = [
    row('notifications', 'succeeded', 5, { reminders_created: 3, changes_events: 0, note: 'never shown' }), row('apple-music-releases', 'skipped', 6, {}, 'switched_off'),
    row('notifications', 'failed', 400, { failed_steps: 1, failed_step_names: ['plan', 'Not A Step'], send_sent: 2 }, 'step_failed'), row('notifications', 'succeeded', 3000),
  ]
  // The daily job is never among the newest runs of the summary, so its last run is read on its own.
  t().tables.job_runs.push(row('artist-pictures', 'succeeded', 1200, { checked: 40, changed: 2, gone: 0 }), row('artist-pictures', 'succeeded', 2700, { checked: 39 }))
  let summaryError = null
  t().rpc = (name) => (name === 'admin_notification_summary'
    ? { data: summaryError ? null : { deliveries: { sent: 4, failed: 1 }, runs: t().tables.job_runs.slice(0, 2) }, error: summaryError }
    : { data: name === 'admin_audit_log' ? { events: [] } : null, error: null })
  const jobs = async () => (await (await integrationsRoute.GET()).json()).notifications.jobs
  const facts = await jobs()
  assert.deepEqual(facts.last_day, { notifications: 2, 'apple-music-releases': 1 })
  assert.equal(facts.failed_last_day, 1)
  assert.deepEqual(facts.push_week, { sent: 4, failed: 1 })
  assert.deepEqual(facts.runs.map(runs.runWords), ['reminders created 3', 'Skipped: switched off', 'Failed: plan · send sent 2', 'checked 40, changed 2'], 'newest first, an older failure and the last daily run included, nothing but known counts and steps')
  assert.doesNotMatch(JSON.stringify(facts), /never shown|Not A Step/)
  summaryError = { code: 'XX000' }
  assert.equal(await jobs(), null, 'a list that cannot be read is not an empty one')
})

// ---- Data management ---------------------------------------------------------------------------------------------------

test('diagnostics: every database check is explained, classified and linked to an existing page', () => {
  const ids = [...new Set([...MIGRATION.matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  // The recycling migration redefines the function and grants it much later: read only the function itself.
  const start = RECYCLING.indexOf('function public.admin_data_overview()')
  const redefined = [...new Set([...RECYCLING.slice(start, RECYCLING.indexOf('\n$$;', start)).matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  assert.deepEqual(redefined.filter((id) => !ids.includes(id)), ['recycled_shows'], 'the redefinition only adds the recycling bin check')
  ids.push('recycled_shows')
  // MIG-104 (FT-0358): the Spotify-only check became one that any of the three platforms satisfies; nothing else changed.
  const streaming = source(migrationRel('20261231210000_streaming_link_check.sql'))
  const latest = [...new Set([...streaming.matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  assert.deepEqual(latest.filter((id) => !ids.includes(id)), ['artists_without_streaming'])
  assert.deepEqual(ids.filter((id) => !latest.includes(id)), ['artists_without_spotify'])
  ids.splice(ids.indexOf('artists_without_spotify'), 1, 'artists_without_streaming')
  // MIG-142: the checks of venues, start times and marked artists; nothing was taken away.
  const quality = source(migrationRel('20270113000100_data_quality_checks.sql'))
  const current = [...new Set([...quality.slice(quality.indexOf('function public.admin_data_overview()'), quality.indexOf('function public.admin_show_directory')).matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  assert.deepEqual(ids.filter((id) => !current.includes(id)), [])
  ids.push(...current.filter((id) => !ids.includes(id)))
  // FT-0239: the ticket link checks are the application's own (tests/administration/ticket-links.test.mjs).
  ids.push(...directories.TICKET_LINK_FLAGS)
  assert.equal(ids.length, diagnostics.DIAGNOSTIC_IDS.length)
  assert.deepEqual([...ids].sort(), [...diagnostics.DIAGNOSTIC_IDS].sort(), 'the database checks and the explanations are the same set')
  const pages = new Set(sections.administrationSections.map((s) => s.href))
  for (const id of diagnostics.DIAGNOSTIC_IDS) {
    const d = diagnostics.DIAGNOSTICS[id]
    assert.ok(d.title && d.what && d.why && d.action, `${id} explains itself`)
    assert.ok(diagnostics.DIAGNOSTIC_CLASSES.includes(d.kind))
    if (d.where) assert.ok(pages.has(d.where.href.split('?')[0]), `${id} links to an existing page`)
    assert.doesNotMatch(d.action, /automatic(ally)? (repair|fix|delete)/i)
  }
  assert.equal(diagnostics.DIAGNOSTICS.artist_duplicates.kind, 'review')
  assert.match(diagnostics.DIAGNOSTICS.artist_duplicates.action, /Review only\. Nothing is merged here\./)
  assert.equal(diagnostics.DIAGNOSTICS.shows_without_poster.kind, 'optional')
  assert.equal(diagnostics.DIAGNOSTICS.lineup_mirror_mismatch.kind, 'issue')
  // Filters named by the links exist in Show Management.
  for (const id of diagnostics.DIAGNOSTIC_IDS) {
    const flag = /flag=([a-z_]+)/.exec(diagnostics.DIAGNOSTICS[id].where?.href ?? '')?.[1]
    if (flag) assert.ok(directories.SHOW_FLAGS.includes(flag), `${id}: ${flag}`)
  }
  const overview = { generated_at: '2026-12-09T12:00:00Z', counts: {}, checks: { shows_without_poster: { count: 3, samples: [] }, lineup_mirror_mismatch: { count: 1, samples: [] }, legacy_unclaimed: { count: 0, samples: [] }, venue_duplicates: { count: 2, samples: [] } } }
  assert.deepEqual(diagnostics.orderedDiagnostics(overview).map((f) => f.id), ['lineup_mirror_mismatch', 'venue_duplicates', 'shows_without_poster', 'legacy_unclaimed'])
  assert.deepEqual(diagnostics.diagnosticSummary(overview), { issue: 1, review: 1, optional: 1, info: 0 })
  const { attention, information } = diagnostics.findingsByNeed(overview)
  assert.deepEqual([attention, information].map((list) => list.map((f) => f.id)), [['lineup_mirror_mismatch', 'venue_duplicates'], ['shows_without_poster']], 'optional details are not among what needs attention, and a clear check is in neither')
  for (const id of ['show_clock_mismatch', 'venues_unknown_time_zone', 'show_time_irregular']) assert.equal(diagnostics.DIAGNOSTICS[id].kind, 'issue', id)
  for (const id of ['artists_marked_unavailable', 'venues_without_address', 'artists_without_streaming', 'shows_without_headliner', 'shows_placeholder_venue']) assert.ok(!diagnostics.ATTENTION_CLASSES.includes(diagnostics.DIAGNOSTICS[id].kind), id)
  assert.equal(diagnostics.DIAGNOSTICS.lineup_unlinked.related.text(2, 5), '5 names on 2 shows; the list has the shows.')
  assert.match(diagnostics.DIAGNOSTICS.shows_without_venue.related.text(1, 4), /^1 of them names a venue that already has a record and only needs linking/)
})

test('each finding opens a list that exists and marks what it lists in the same way', async () => {
  const { DIRECTORY_FILTERS } = await import('../../lib/artist-directory.ts')
  const { MISSING_FILTERS } = await import('../../lib/venue-details.ts')
  for (const { where, related } of Object.values(diagnostics.DIAGNOSTICS)) {
    for (const { href } of [where, related?.where].filter(Boolean)) {
      const [path, query = ''] = href.split('?')
      const params = new URLSearchParams(query)
      if (path.endsWith('/shows') && params.has('flag')) assert.ok(directories.SHOW_FLAGS.includes(params.get('flag')), href)
      if (path.endsWith('/artists')) for (const filter of params.getAll('filter')) assert.ok(DIRECTORY_FILTERS.includes(filter), href)
      if (params.has('missing')) assert.ok(MISSING_FILTERS.includes(params.get('missing')), href)
    }
  }
  const row = { poster_url: 'x', lineup_count: 1, unlinked_count: 0, venue_id: null, venue: 'Hall', time_irregular: false }
  assert.deepEqual(directories.showGaps(row), ['no_venue'])
  assert.deepEqual(directories.showGaps({ ...row, venue: ' tba ' }), ['placeholder'], 'a placeholder is not a venue whose record is missing')
  assert.deepEqual(directories.showGaps({ ...row, venue_id: 'v', clock_differs: true }), ['clock'])
  const optional = directories.showGaps({ ...row, venue: 'TBA', poster_url: null, unlinked_count: 2 })
  assert.deepEqual(optional.map((gap) => directories.SHOW_GAP_TONES[gap]), ['outline', 'outline', 'outline'], 'what is optional is not marked as a warning')
  for (const gap of ['time', 'clock']) assert.equal(directories.SHOW_GAP_TONES[gap], 'danger')
})

test('an artist marked as not being on the platforms is decided, not missing a link; all three marks are needed', async () => {
  const { filterArtists, isNowhere } = await import('../../lib/artist-directory.ts')
  const artist = (id, extra = {}) => ({ id, artist_name: id, disambiguation: null, spotify_id: null, apple_music_artist_id: null, soundcloud_url: null, apple_music_absent: false, soundcloud_absent: false, show_count: 1, release_count: 0, ...extra })
  const marked = { apple_music_absent: true, soundcloud_absent: true }
  const list = [artist('open'), artist('half', { apple_music_absent: true }), artist('marked', marked), artist('linked', { ...marked, spotify_id: 'x' }), artist('spotify-open', { ...marked, spotify_absent: false }), artist('spotify-marked', { ...marked, spotify_absent: true })]
  const ids = (filter) => filterArtists(list, { search: '', filters: new Set([filter, 'in-lineup']) }, new Map()).map((one) => one.id)
  assert.deepEqual(ids('no-streaming'), ['open', 'half', 'marked', 'spotify-open'])
  assert.deepEqual(ids('nowhere'), ['spotify-marked'])
  assert.equal(isNowhere(list[3]), false)
})

test('route and privacy: administrators only, one bounded read-only function, no member, email or expense data', async () => {
  reset()
  t().rpc = () => ({ data: { generated_at: 'now', counts: {}, checks: {} }, error: null })
  assert.equal((await dataRoute.GET()).status, 200)
  assert.deepEqual(t().rpcCalls, [['admin_data_overview', undefined]])
  const fn = MIGRATION.slice(MIGRATION.indexOf('create function public.admin_data_overview'), MIGRATION.indexOf('revoke all on function public.admin_data_overview'))
  assert.match(fn, /v_samples constant integer := 10/)
  assert.doesNotMatch(fn, /\b(insert|update|delete)\b/i, 'read only')
  assert.doesNotMatch(fn, /email|expense|ticket_price|display_name|username|auth\.users/i, 'no private member data')
  assert.doesNotMatch(source('components/admin/DataManagement.tsx'), /method: '(POST|PATCH|DELETE)'/, 'nothing is changed from Data Management')
})
