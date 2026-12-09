// MAINT-22 (22C): the Integrations & Jobs model. Pure and client-safe. The route (GET /api/admin/integrations) gathers
// facts that already exist (configuration as booleans only, existing run records, the audit log, record counts); this
// module turns them into one honest state per integration or job. Nothing here runs anything, and no secret, token,
// header or provider error is ever part of these types.
import type { MatchingRun, MatchingStatus } from '@/lib/release-apple-music'

export const INTEGRATION_STATES = ['not_configured', 'disabled', 'never_run', 'running', 'successful', 'failed', 'unknown', 'on_demand'] as const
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
}

export const stateForReleaseMatching = (status: MatchingStatus | null): IntegrationState => {
  if (!status) return 'unknown'
  if (status.running) return 'running'
  const last: MatchingRun | undefined = status.runs[0]
  // Off: the scheduled runs do nothing (an administrator may still run a batch); the last run is listed separately.
  if (!status.enabled) return 'disabled'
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
