import type { IntegrationNotice, IntegrationState, StateFlag } from '@/lib/admin-integrations'
import { flagFor } from '@/lib/admin-integrations'
import type { LedgerRun } from '@/lib/job-runs'

// FT-0414: pure, client-safe shapes and status logic for the unified Spotify metadata refresh
// (artists, releases, and Top Picks music_references, about once every 7 days in daily parts).

export interface SpotifyRefreshCategoryCount {
  total: number
  fresh_7d: number
  overdue: number
  failed: number
  gone: number
}

export interface SpotifyNameMismatch {
  artist_id: string
  slug: string | null
  artist_name: string
  spotify_name: string
}

export interface SpotifyRefreshDailyPoint {
  day: string
  requests: number
  taken_from_bot: number
  failed_count: number
}

export interface SpotifyRefreshStatus {
  enabled: boolean
  /** The owner approved the refresh after the review of Spotify's terms (DR-543). Until then no run starts, by hand neither. */
  approved: boolean
  paused_until: string | null
  /** When the current wait began. */
  paused_at: string | null
  pause_reason: 'rate_limited' | 'quota_exceeded' | null
  changed_at: string | null
  changed_by: string | null
  running: boolean
  last_success_at: string | null
  bot_last_claim_at: string | null
  coverage: {
    artists: SpotifyRefreshCategoryCount & { name_mismatches: number }
    releases: SpotifyRefreshCategoryCount & { from_bot_7d: number }
    references: SpotifyRefreshCategoryCount
  }
  name_mismatches: SpotifyNameMismatch[]
  runs: LedgerRun[]
  requests: {
    today: number
    last_7d: number
    taken_from_bot_today: number
    taken_from_bot_7d: number
    daily: SpotifyRefreshDailyPoint[]
  }
}

export interface SpotifyRefreshDailyTotals {
  days: number
  requests: number
  taken_from_bot: number
  daily: Array<{ day: string; requests: number; taken_from_bot: number }>
}

export function isSpotifyRefreshWaiting(status: Pick<SpotifyRefreshStatus, 'paused_until'>, now: string): boolean {
  if (!status.paused_until) return false
  const until = Date.parse(status.paused_until)
  return Number.isFinite(until) && until > Date.parse(now)
}

const DAY_MS = 86_400_000
/** Spotify counts requests over 30 seconds and its quota over a day. A longer wait than this is kept too, but it is not one of its usual ones. */
const USUAL_WAIT_DAYS = 7

/**
 * A wait far beyond Spotify's usual limits, which may be a mistake in its answer. An administrator can end it after its first seven days
 * (`endable`), and not before: the database holds to the same rule (public.end_spotify_refresh_wait). Null for every usual wait.
 */
export function unusualSpotifyWait(status: Pick<SpotifyRefreshStatus, 'paused_until' | 'paused_at'>, now: string): { days: number; from: string; endable: boolean } | null {
  if (!isSpotifyRefreshWaiting(status, now) || !status.paused_at) return null
  const began = Date.parse(status.paused_at), length = Date.parse(status.paused_until!) - began
  if (!(length > USUAL_WAIT_DAYS * DAY_MS)) return null
  const from = began + USUAL_WAIT_DAYS * DAY_MS
  return { days: Math.round(length / DAY_MS), from: new Date(from).toISOString(), endable: Date.parse(now) >= from }
}

export function spotifyRefreshTotals(status: SpotifyRefreshStatus) {
  const { artists, releases, references } = status.coverage
  return {
    covered: artists.total + releases.total + references.total,
    fresh: artists.fresh_7d + releases.fresh_7d + references.fresh_7d,
    overdue: artists.overdue + releases.overdue + references.overdue,
    failed: artists.failed + releases.failed + references.failed,
    gone: artists.gone + releases.gone + references.gone,
  }
}

export function spotifyRefreshPauseLabel(reason: SpotifyRefreshStatus['pause_reason']): string {
  if (reason === 'quota_exceeded') return 'Spotify daily developer quota exceeded'
  if (reason === 'rate_limited') return 'Spotify rate limit'
  return 'Spotify asked to wait'
}

export function stateForSpotifyRefresh(status: SpotifyRefreshStatus | null, configured: boolean, now: string = new Date().toISOString()): IntegrationState {
  if (!status) return 'unknown'
  if (status.running) return 'running'
  if (!configured) return 'not_configured'
  if (!status.approved) return 'disabled'
  if (status.runs[0]?.status === 'failed') return 'failed'
  if (isSpotifyRefreshWaiting(status, now)) return 'attention'
  if (!status.enabled) return 'disabled'
  const totals = spotifyRefreshTotals(status)
  if (totals.failed > 0) return 'failed'
  if (totals.overdue > 0) return 'attention'
  if (!status.last_success_at) return 'never_run'
  return 'successful'
}

export function spotifyRefreshNotices(status: SpotifyRefreshStatus | null, configured: boolean, now: string): IntegrationNotice[] {
  if (!status) return [{ tone: 'warning', text: 'The Spotify metadata refresh status could not be read.' }]
  const out: IntegrationNotice[] = []
  if (!configured) out.push({ tone: 'warning', text: 'Spotify credentials are not set, so metadata refresh cannot run.' })

  const totals = spotifyRefreshTotals(status)
  const latest = status.runs[0]
  if (latest?.status === 'failed') {
    const why = latest.error_code ? ` (${latest.error_code.replaceAll('_', ' ')})` : ''
    out.push({ tone: 'danger', text: `The last Spotify refresh run failed${why}.` })
  }
  if (totals.failed > 0) {
    out.push({ tone: 'danger', text: `${totals.failed} Spotify ${totals.failed === 1 ? 'item' : 'items'} failed to refresh and can be retried.` })
  }
  if (isSpotifyRefreshWaiting(status, now)) {
    const unusual = unusualSpotifyWait(status, now)
    out.push(unusual
      ? { tone: 'danger', text: `${spotifyRefreshPauseLabel(status.pause_reason)}: Spotify asked for a wait of ${unusual.days.toLocaleString('en-US')} days. That is far longer than its usual limits and may be a mistake in its answer. The refresh keeps to it; a full administrator can end the wait after its first seven days.` }
      : { tone: 'warning', text: `${spotifyRefreshPauseLabel(status.pause_reason)}: refresh is paused until Spotify allows requests again.` })
  } else if (status.enabled && totals.overdue > 0) {
    out.push({ tone: 'warning', text: `${totals.overdue} covered ${totals.overdue === 1 ? 'item is' : 'items are'} overdue (more than 8 days since last refresh).` })
  }
  return out
}

export function spotifyRefreshFlag(status: SpotifyRefreshStatus | null, configured: boolean, now: string): StateFlag | null {
  if (!status) return flagFor('unknown')
  const notices = spotifyRefreshNotices(status, configured, now)
  if (notices.some((notice) => notice.tone === 'danger')) {
    if (status.runs[0]?.status === 'failed') return flagFor('failed')
    return { tone: 'danger', label: spotifyRefreshTotals(status).failed > 0 ? 'Items failed' : 'Unusual wait' }
  }
  if (notices.some((notice) => notice.tone === 'warning')) {
    return !configured ? flagFor('not_configured') : flagFor('attention')
  }
  return null
}

export function spotifyRefreshWords(status: SpotifyRefreshStatus, configured: boolean, now: string): string {
  if (status.running) return `Refresh ${status.enabled ? 'on' : 'off'}, a run is active now`
  if (!configured) return 'Credentials not set'
  if (isSpotifyRefreshWaiting(status, now)) return `Waiting (${spotifyRefreshPauseLabel(status.pause_reason).toLowerCase()})`
  if (!status.approved) return 'Off, not approved yet'
  if (!status.enabled) return 'Paused (off)'
  if (!status.last_success_at) return 'On, no run recorded yet'
  return 'On, last run succeeded'
}

export function spotifyRefreshRunSentence(run: { checked?: number; changed?: number; gone?: number; failed?: number; left?: number; status?: string; error?: string }): string {
  if (run.status === 'disabled') return 'Scheduled refresh is off.'
  if (run.status === 'not_approved') return 'The refresh is not approved yet.'
  if (run.status === 'busy') return 'Another refresh run is already in progress.'
  if (run.status === 'waiting') return 'Spotify asked to wait before making more requests.'
  if (run.status === 'skipped') return 'Skipped: Spotify credentials are not configured.'
  const checked = run.checked ?? 0
  const changed = run.changed ?? 0
  const gone = run.gone ?? 0
  const failed = run.failed ?? 0
  const parts = [`${checked} checked`]
  if (changed > 0) parts.push(`${changed} updated`)
  if (gone > 0) parts.push(`${gone} no longer at Spotify`)
  if (failed > 0) parts.push(`${failed} failed`)
  if (run.error) parts.push(`stopped: ${run.error.replaceAll('_', ' ')}`)
  return `${parts.join(', ')}.`
}
