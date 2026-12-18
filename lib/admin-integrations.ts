// MAINT-22 (22C): the Integrations & Jobs model. Pure and client-safe. The route (GET /api/admin/integrations) gathers
// facts that already exist (configuration as booleans only, existing run records, the audit log, record counts); this
// module turns them into one honest state per integration or job. Nothing here runs anything, and no secret, token,
// header or provider error is ever part of these types.
import { matchingScheduler, type MatchingRun, type MatchingStatus } from '@/lib/release-apple-music'

export const INTEGRATION_STATES = ['not_configured', 'disabled', 'never_run', 'running', 'successful', 'failed', 'unknown', 'on_demand', 'configured', 'delivered', 'verified', 'attention'] as const
export type IntegrationState = (typeof INTEGRATION_STATES)[number]

export const INTEGRATION_STATE_LABELS: Record<IntegrationState, string> = {
  not_configured: 'Not configured',
  disabled: 'Disabled',
  never_run: 'Never run',
  running: 'Running',
  successful: 'Last run succeeded',
  failed: 'Last run had failures',
  unknown: 'Unknown',
  on_demand: 'On demand',
  configured: 'Configured, not verified',
  delivered: 'Sent before, health not confirmed',
  verified: 'Verified working',
  attention: 'Needs attention',
}

export type StateTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'outline'
export const INTEGRATION_STATE_TONES: Record<IntegrationState, StateTone> = {
  not_configured: 'warning',
  disabled: 'outline',
  never_run: 'neutral',
  running: 'info',
  successful: 'success',
  failed: 'danger',
  unknown: 'warning',
  on_demand: 'outline',
  configured: 'info',
  delivered: 'info',
  verified: 'success',
  attention: 'warning',
}

/** One recorded run of a job, from the audit log or a run table. Counts only: no member is named. */
export interface JobRun { at: string; by: string | null; summary: string }

export interface IntegrationFacts {
  generated_at: string
  /** VERCEL_ENV, or "local" outside Vercel. Not a secret: it names the deployment kind. */
  environment: string
  spotify: {
    configured: boolean
    artists: number
    tracked: number
    /** The newest and oldest last_checked of tracked artists. Also set when an artist is added, so it is a hint, not proof of a run. */
    newest_check: string | null
    oldest_check: string | null
  }
  /** Whether the scheduled endpoints' shared secret is set (a boolean; the value is never read here). */
  cron_secret_configured: boolean
  apple_music: { artists: number; linked: number }
  release_matching: MatchingStatus | null
  discord: { production: boolean; configured: boolean }
  badge_backfill: { last: JobRun | null }
  bulk_import: { recent: JobRun[] }
  notifications: NotificationFacts
}

/** The newest recorded run of the notification job (public.job_runs, readable by administrators only). */
export interface SchedulerRun { status: 'running' | 'succeeded' | 'failed' | 'skipped'; started_at: string; finished_at: string | null; error_code: string | null }

/**
 * Notification engine, Web Push and calendar feed, read only (V2.1 acceptance C-5). Booleans and timestamps from records
 * Show Tracker already keeps; nothing is run, nothing is switched, and no key, address, token or member is read.
 * `readable` is false when the record could not be read, so a read failure is never reported as "off".
 */
export interface NotificationFacts {
  scheduler: { told_active: boolean; readable: boolean; last_run: SchedulerRun | null; last_success_at: string | null }
  push: { configured: boolean; readable: boolean; last_sent_at: string | null }
  calendar: { configured: boolean }
}

/** The notification job is meant to run every five minutes; three missed runs is no longer "working". */
export const SCHEDULER_FRESH_MINUTES = 15

/**
 * disabled    no run is recorded (or the last success is old and members are told it is off)
 * configured  members are told it runs, but no successful run has been recorded yet
 * verified    a run succeeded within the last 15 minutes and the newest run did not fail
 * attention   the newest run failed, or runs are recent but none succeeded lately, or members are told it runs and none has
 */
export function stateForScheduler(facts: NotificationFacts['scheduler'], now: string): IntegrationState {
  if (!facts.readable) return 'unknown'
  const limit = SCHEDULER_FRESH_MINUTES * 60_000
  const fresh = facts.last_success_at !== null && Date.parse(now) - Date.parse(facts.last_success_at) <= limit
  // A success in the last 15 minutes proves the job works; a newer failed run means it is not working cleanly now.
  if (fresh && facts.last_run?.status !== 'failed') return 'verified'
  if (!facts.last_run) return facts.told_active ? 'configured' : 'disabled'
  const recent = Date.parse(now) - Date.parse(facts.last_run.started_at) <= limit
  if (!facts.told_active && !recent) return 'disabled'
  return 'attention'
}

/**
 * disabled: no push keys. configured: keys set, no push ever recorded as sent. delivered: at least one push was recorded as
 * sent, at last_sent_at. That is history, not current health: a push is only sent when a member has something to be told, so
 * a quiet spell proves nothing, and a device or the scheduler may have stopped since. It is never reported as "verified".
 */
export function stateForPush(facts: NotificationFacts['push']): IntegrationState {
  if (!facts.configured) return 'disabled'
  if (!facts.readable) return 'unknown'
  return facts.last_sent_at ? 'delivered' : 'configured'
}

/**
 * disabled: no gateway address. configured: an address is set. It is never "verified" here: the record that a calendar
 * application fetched a feed is private to each member (Settings > Calendar shows it to them), so administrators cannot see it.
 */
export const stateForCalendarFeed = (facts: NotificationFacts['calendar']): IntegrationState => (facts.configured ? 'configured' : 'disabled')

/** What administrators should look at: a setting that disagrees with the recorded runs, or a failing job. */
export function notificationAttention(facts: NotificationFacts, now: string): string[] {
  const out: string[] = []
  const state = stateForScheduler(facts.scheduler, now)
  if (state === 'verified' && !facts.scheduler.told_active) out.push('Scheduled notifications are running, but members are told they are not. Set NOTIFICATIONS_SCHEDULER_ACTIVE to 1.')
  if (state === 'configured') out.push('Members are told scheduled notifications run, but no run has been recorded yet.')
  if (state === 'attention') out.push(facts.scheduler.last_run?.status === 'failed'
    ? 'The last scheduled notification run failed.'
    : 'Members are told scheduled notifications run, but no run has succeeded in the last 15 minutes.')
  return out
}

/**
 * On is not proof of running: with MIG-083 the state rests on the scheduler's own calls and runs. On while no scheduler has
 * called in the last 15 minutes needs attention (new releases are not searched); otherwise the newest scheduled run decides,
 * not an administrator's batch. Without MIG-083 (no heartbeat recorded) the newest run of any kind decides, as before.
 */
export const stateForReleaseMatching = (status: MatchingStatus | null, now: string = new Date().toISOString()): IntegrationState => {
  if (!status) return 'unknown'
  if (status.running) return 'running'
  // Off: the scheduled runs do nothing (an administrator may still run a batch); the last run is listed separately.
  if (!status.enabled) return 'disabled'
  const scheduler = matchingScheduler(status, now)
  if (scheduler === 'never' || scheduler === 'silent') return 'attention'
  const last: MatchingRun | null | undefined = scheduler === 'unrecorded' ? status.runs[0] : status.last_scheduled_run
  if (!last) return 'never_run'
  return runState(last)
}

export const runState = (run: MatchingRun): IntegrationState =>
  run.stop_reason === 'error' || run.failed > 0 ? 'failed' : run.finished_at ? 'successful' : 'unknown'

export function stateForSpotify(facts: IntegrationFacts['spotify']): IntegrationState {
  if (!facts.configured) return 'not_configured'
  if (facts.tracked === 0) return 'never_run'
  // V2 keeps no run history for Spotify sync; the newest check time is the only evidence, so the state is honest.
  return 'unknown'
}

export function stateForDiscord(facts: IntegrationFacts['discord']): IntegrationState {
  if (!facts.production) return 'disabled'
  return facts.configured ? 'on_demand' : 'not_configured'
}

export function stateForBackfill(facts: IntegrationFacts['badge_backfill'], cronSecret: boolean): IntegrationState {
  if (!cronSecret) return 'not_configured'
  if (!facts.last) return 'never_run'
  return /failure/.test(facts.last.summary) ? 'failed' : 'successful'
}

/** Days between two instants, whole days, for "checked 3 days ago" wording. */
export function daysBetween(from: string | null, to: string): number | null {
  if (!from) return null
  const ms = Date.parse(to) - Date.parse(from)
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : null
}
