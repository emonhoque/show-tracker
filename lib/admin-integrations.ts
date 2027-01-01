// MAINT-22 (22C): the Integrations & Jobs model. Pure and client-safe. The route (GET /api/admin/integrations) gathers
// facts that already exist (configuration as booleans only, existing run records, the audit log, record counts); this
// module turns them into one honest state per integration or job. Nothing here runs anything, and no secret, token,
// header or provider error is ever part of these types.
import type { FrequentJob, LedgerRun } from '@/lib/job-runs'
import { matchingAttention, matchingScheduler, type MatchingRun, type MatchingStatus } from '@/lib/release-apple-music'
import type { SpotifyRefreshStatus } from '@/lib/spotify-refresh'

export const INTEGRATION_STATES = ['not_configured', 'disabled', 'never_run', 'running', 'successful', 'failed', 'unknown', 'on_demand', 'configured', 'delivered', 'verified', 'attention', 'unmonitored'] as const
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
  unmonitored: 'Not monitored: no run history is kept',
}

/**
 * V2.2 UI audit: a label is for something to look at. Red is a recorded failure and nothing else; amber is a warning to act
 * on, an overdue job, or a record that could not be read. Every other state is ordinary text on the card, healthy or not
 * known alike, so a page with nothing to do has no labels and an unmonitored service is never dressed up as working.
 */
export type StateTone = 'danger' | 'warning'
export const INTEGRATION_STATE_TONES: Partial<Record<IntegrationState, StateTone>> = {
  failed: 'danger',
  attention: 'warning',
  not_configured: 'warning',
  unknown: 'warning',
}

/** The label of a card, or null when there is nothing to look at. */
export interface StateFlag { tone: StateTone; label: string }
export function flagFor(state: IntegrationState): StateFlag | null {
  const tone = INTEGRATION_STATE_TONES[state]
  return tone ? { tone, label: state === 'unknown' ? 'Could not be read' : INTEGRATION_STATE_LABELS[state] } : null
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
  spotify_refresh?: SpotifyRefreshStatus | null
  apple_music: { artists: number; linked: number }
  release_matching: MatchingStatus | null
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
  /** The shared list of scheduled runs. Null when it could not be read, or where there is no scheduler (the demo). */
  jobs: {
    /** Runs listed in the last 24 hours, and how many of them failed. */
    last_day: Record<FrequentJob, number>
    failed_last_day: number
    /** The newest runs, with the newest failures of the last 24 hours and the last run of the daily job. */
    runs: LedgerRun[]
    /** Push deliveries of the last 7 days by outcome. */
    push_week: Record<string, number>
  } | null
}

/** The notification job is meant to run every five minutes; three missed runs is no longer "working". */
export const SCHEDULER_FRESH_MINUTES = 15

/**
 * disabled    no run is recorded (or the last success is old and members are told it is off)
 * verified    a run succeeded within the last 15 minutes and the newest run did not fail
 * failed      the newest run failed, and it is recent or members are told the job runs
 * attention   overdue: runs are recent but none succeeded lately, or members are told it runs and none has
 */
export function stateForScheduler(facts: NotificationFacts['scheduler'], now: string): IntegrationState {
  if (!facts.readable) return 'unknown'
  const limit = SCHEDULER_FRESH_MINUTES * 60_000
  const fresh = facts.last_success_at !== null && Date.parse(now) - Date.parse(facts.last_success_at) <= limit
  // A success in the last 15 minutes proves the job works; a newer failed run means it is not working cleanly now.
  if (fresh && facts.last_run?.status !== 'failed') return 'verified'
  if (!facts.last_run) return facts.told_active ? 'attention' : 'disabled'
  const recent = Date.parse(now) - Date.parse(facts.last_run.started_at) <= limit
  if (!facts.told_active && !recent) return 'disabled'
  return facts.last_run.status === 'failed' ? 'failed' : 'attention'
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

export interface IntegrationNotice { text: string; tone: StateTone }

/** What administrators should look at: a failing job (red), or a setting that disagrees with the recorded runs (amber). */
export function notificationAttention(facts: NotificationFacts, now: string): IntegrationNotice[] {
  const { scheduler, push } = facts
  const out: IntegrationNotice[] = []
  const state = stateForScheduler(scheduler, now)
  if (state === 'failed') out.push({ tone: 'danger', text: 'The last scheduled notification run failed.' })
  if (state === 'verified' && !scheduler.told_active) out.push({ tone: 'warning', text: 'Scheduled notifications are running, but members are told they are not. Set NOTIFICATIONS_SCHEDULER_ACTIVE to 1.' })
  if (state === 'attention') out.push({
    tone: 'warning',
    text: !scheduler.last_run
      ? 'Members are told scheduled notifications run, but no run has been recorded yet.'
      : scheduler.told_active
        ? 'Members are told scheduled notifications run, but no run has succeeded in the last 15 minutes.'
        : 'Scheduled notifications started recently, but no run has succeeded in the last 15 minutes.',
  })
  if (state === 'unknown') out.push({ tone: 'warning', text: 'The record of scheduled notification runs could not be read.' })
  if (stateForPush(push) === 'unknown') out.push({ tone: 'warning', text: 'The record of sent push notifications could not be read.' })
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

/**
 * What administrators should look at in the matching, as one notice per cause: a run stopped by an error and searches that
 * can be retried are one failure, not two. Off with nothing calling is a resting state, so it says nothing here.
 */
export function matchingNotices(status: MatchingStatus | null, now: string): IntegrationNotice[] {
  if (!status) return [{ tone: 'warning', text: 'The Apple Music matching status could not be read.' }]
  const out: IntegrationNotice[] = []
  const failed = status.counts.failed ?? 0
  const retry = failed > 0 ? `${failed} Apple Music ${failed === 1 ? 'search' : 'searches'} failed and can be retried.` : ''
  if (stateForReleaseMatching(status, now) === 'failed') {
    const last = matchingScheduler(status, now) === 'unrecorded' ? status.runs[0] : status.last_scheduled_run
    const stopped = last?.stop_reason === 'error' ? 'The last Apple Music matching run was stopped by an error.' : retry ? '' : 'The last Apple Music matching run had failures.'
    out.push({ tone: 'danger', text: [stopped, retry].filter(Boolean).join(' ') })
  } else if (retry) out.push({ tone: 'danger', text: retry })
  if (stateForReleaseMatching(status, now) === 'unknown') out.push({ tone: 'warning', text: 'The last Apple Music matching run never finished.' })
  for (const { tone, text } of matchingAttention(status, now)) if (tone === 'warning') out.push({ tone, text })
  return out
}

/** The label of the matching: the worst of its notices, so the card and the Overview always agree. */
export function matchingFlag(status: MatchingStatus | null, now: string): StateFlag | null {
  if (!status) return flagFor('unknown')
  const notices = matchingNotices(status, now)
  if (notices.some(({ tone }) => tone === 'danger')) return stateForReleaseMatching(status, now) === 'failed' ? flagFor('failed') : { tone: 'danger', label: 'Searches failed' }
  return notices.length ? flagFor('attention') : null
}

/** The matching in a few words, without repeating what a label beside it already says. */
export function matchingWords(status: MatchingStatus, now: string): string {
  if (status.running) return `Matching ${status.enabled ? 'on' : 'off'}, a batch is running now`
  if (!status.enabled) return 'Matching off'
  const state = stateForReleaseMatching(status, now)
  if (state === 'attention') return 'Matching on, but the scheduler is not calling'
  if (state === 'never_run') return 'Matching on, no run recorded yet'
  if (state === 'successful') return 'Matching on, last run succeeded'
  return 'Matching on'
}

export const runState = (run: MatchingRun): IntegrationState =>
  run.stop_reason === 'error' || run.failed > 0 ? 'failed' : run.finished_at ? 'successful' : 'unknown'

export function stateForSpotify(facts: IntegrationFacts['spotify']): IntegrationState {
  if (!facts.configured) return 'not_configured'
  if (facts.tracked === 0) return 'never_run'
  // V2 keeps no run history for Spotify sync: the newest check time is the only evidence, so it is never called working.
  return 'unmonitored'
}

export function stateForBackfill(facts: IntegrationFacts['badge_backfill'], cronSecret: boolean): IntegrationState {
  if (!cronSecret) return 'not_configured'
  if (!facts.last) return 'never_run'
  return /fail/i.test(facts.last.summary) ? 'failed' : 'successful'
}
