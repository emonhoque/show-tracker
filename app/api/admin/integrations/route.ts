import type { SupabaseClient } from '@supabase/supabase-js'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import type { IntegrationFacts, JobRun } from '@/lib/admin-integrations'
import { auditHeadline, type AuditPage } from '@/lib/audit'
import type { MatchingStatus } from '@/lib/release-apple-music'
import { ledgerRun, mergeRuns, type FrequentJob, type LedgerRun } from '@/lib/job-runs'
import { isSpotifyConfigured } from '@/lib/spotify'
import type { SpotifyRefreshStatus } from '@/lib/spotify-refresh'
import { calendarFeedBaseUrl } from '@/lib/calendar-feed'
import { scheduledNotificationsActive } from '@/lib/notifications/availability.server'
import { readVapidConfig } from '@/lib/notifications/push.server'
import { isDemoMode } from '@/lib/supabase/project-guard'

// MAINT-22 (22C): GET /api/admin/integrations, the facts behind Integrations & Jobs. Administrators only (checked here,
// and again by each database function or row-level security on the administrator's own session). Read only: it runs no
// job and calls no provider. Configuration is reported as booleans; no secret, token, URL, header or provider error is
// read into the response. History comes from what already exists: the Apple Music matching runs (MIG-051) and the audit
// log (badge backfill and Bulk Import events). Spotify sync keeps no run history in V2, so none is invented.
// The notification job's run ledger and the push delivery record are read on the administrator's own session (row-level
// security admits administrators only); a failure to read either is reported as "could not be read", never as "off".

export const dynamic = 'force-dynamic'

type Reader = SupabaseClient

// Field by field, so nothing but these four values can reach the answer whatever the query returns.
function pickRun(row: unknown): IntegrationFacts['notifications']['scheduler']['last_run'] {
  if (!row || typeof row !== 'object') return null
  const { status, started_at, finished_at, error_code } = row as Record<string, unknown>
  if (status !== 'running' && status !== 'succeeded' && status !== 'failed' && status !== 'skipped') return null
  if (typeof started_at !== 'string') return null
  return { status, started_at, finished_at: typeof finished_at === 'string' ? finished_at : null, error_code: typeof error_code === 'string' ? error_code : null }
}

const listed = (rows: unknown): LedgerRun[] => (Array.isArray(rows) ? rows.flatMap((row) => ledgerRun(row) ?? []) : [])

function normalizeSpotifyRefresh(data: unknown): SpotifyRefreshStatus | null {
  if (!data || typeof data !== 'object') return null
  const raw = data as SpotifyRefreshStatus & { runs?: unknown }
  return { ...raw, runs: listed(raw.runs) }
}

/** The scheduled jobs from their shared list, and what became of push deliveries. */
async function jobFacts(supabase: Reader): Promise<IntegrationFacts['notifications']['jobs']> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const day = (job: FrequentJob) => supabase.from('job_runs').select('id', { count: 'exact', head: true }).eq('job', job).gte('started_at', since)
  const ledger = 'job, status, started_at, finished_at, error_code, summary'
  const [summary, notifications, matching, failures, pictures] = await Promise.all([
    supabase.rpc('admin_notification_summary'),
    day('notifications'), day('apple-music-releases'),
    supabase.from('job_runs').select(ledger, { count: 'exact' })
      .eq('status', 'failed').gte('started_at', since).order('started_at', { ascending: false }).limit(5),
    // Once a day, so it is never among the newest runs the summary lists.
    supabase.from('job_runs').select(ledger).eq('job', 'artist-pictures').order('started_at', { ascending: false }).limit(1),
  ])
  if (summary.error || notifications.error || matching.error || failures.error || pictures.error) return null
  const { runs, deliveries } = (summary.data ?? {}) as { runs?: unknown; deliveries?: Record<string, unknown> }
  return {
    last_day: { notifications: notifications.count ?? 0, 'apple-music-releases': matching.count ?? 0 },
    failed_last_day: failures.count ?? 0,
    runs: mergeRuns(listed(runs), listed(failures.data), listed(pictures.data)),
    push_week: Object.fromEntries(Object.entries(deliveries ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number')),
  }
}

async function notificationFacts(supabase: Reader, request: { host: string }): Promise<IntegrationFacts['notifications']> {
  const calendar = { configured: calendarFeedBaseUrl(request.host) !== null }
  const pushConfigured = readVapidConfig() !== null
  const toldActive = scheduledNotificationsActive()
  // Demo Mode has no scheduler, keys or gateway, and its translator is not asked a query nobody else asks.
  if (isDemoMode()) return { scheduler: { told_active: false, readable: true, last_run: null, last_success_at: null }, push: { configured: false, readable: true, last_sent_at: null }, calendar, jobs: null }
  const [jobs, last, success, sent] = await Promise.all([
    jobFacts(supabase),
    supabase.from('job_runs').select('status, started_at, finished_at, error_code').eq('job', 'notifications').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('job_runs').select('finished_at').eq('job', 'notifications').eq('status', 'succeeded').order('finished_at', { ascending: false }).limit(1).maybeSingle(),
    pushConfigured
      ? supabase.from('notification_deliveries').select('sent_at').eq('channel', 'push').eq('status', 'sent').order('sent_at', { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  return {
    scheduler: {
      told_active: toldActive,
      readable: !last.error && !success.error,
      last_run: pickRun(last.data),
      last_success_at: (success.data as { finished_at: string | null } | null)?.finished_at ?? null,
    },
    push: { configured: pushConfigured, readable: !sent.error, last_sent_at: (sent.data as { sent_at: string | null } | null)?.sent_at ?? null },
    calendar,
    jobs,
  }
}

export async function GET(request?: Request) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { supabase } = session
    const count = (query: PromiseLike<{ count: number | null; error: { code?: string } | null }>) =>
      Promise.resolve(query).then(({ count: n, error }) => { if (error) throw error; return n ?? 0 })
    const head = { count: 'exact' as const, head: true }

    const demo = isDemoMode()
    const [artists, tracked, appleLinked, newest, oldest, matching, spotifyRefresh, backfill, imports] = await Promise.all([
      count(supabase.from('artists').select('id', head)),
      count(supabase.from('artists').select('id', head).eq('is_active', true).not('spotify_id', 'is', null)),
      count(supabase.from('artists').select('id', head).not('apple_music_artist_id', 'is', null)),
      supabase.from('artists').select('last_checked').eq('is_active', true).not('spotify_id', 'is', null).not('last_checked', 'is', null)
        .order('last_checked', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('artists').select('last_checked').eq('is_active', true).not('spotify_id', 'is', null).not('last_checked', 'is', null)
        .order('last_checked', { ascending: true }).limit(1).maybeSingle(),
      supabase.rpc('admin_apple_music_release_status'),
      demo ? Promise.resolve({ data: null, error: null }) : supabase.rpc('admin_spotify_refresh_status'),
      supabase.rpc('admin_audit_log', { p_filter: { record: 'badge_backfill' } }),
      supabase.rpc('admin_audit_log', { p_filter: { record: 'show_import' } }),
    ])
    const failure = newest.error ?? oldest.error ?? matching.error ?? spotifyRefresh.error ?? backfill.error ?? imports.error
    if (failure) {
      if (failure.code === '42501') return adminReply({ error: 'Only administrators can see integrations.' }, 403)
      console.error('Error reading integrations:', failure.code ?? 'unexpected')
      return adminReply({ error: 'Could not load integrations' }, 500)
    }

    const run = (event: AuditPage['events'][number]): JobRun => {
      const headline = auditHeadline(event)
      return { at: event.occurred_at, by: event.actor_name, summary: [headline.title, headline.detail].filter(Boolean).join(': ') }
    }
    const facts: IntegrationFacts = {
      generated_at: new Date().toISOString(),
      environment: process.env.VERCEL_ENV || 'local',
      spotify: {
        configured: isSpotifyConfigured,
        artists,
        tracked,
        newest_check: (newest.data as { last_checked: string | null } | null)?.last_checked ?? null,
        oldest_check: (oldest.data as { last_checked: string | null } | null)?.last_checked ?? null,
      },
      cron_secret_configured: Boolean(process.env.CRON_SECRET),
      spotify_refresh: normalizeSpotifyRefresh(spotifyRefresh.data),
      apple_music: { artists, linked: appleLinked },
      release_matching: (matching.data as MatchingStatus | null) ?? null,
      badge_backfill: { last: ((backfill.data as AuditPage | null)?.events ?? []).slice(0, 1).map(run)[0] ?? null },
      bulk_import: { recent: ((imports.data as AuditPage | null)?.events ?? []).slice(0, 5).map(run) },
      notifications: await notificationFacts(supabase, { host: request?.headers.get('host') ?? '' }),
    }
    return adminReply(facts)
  } catch (error) {
    console.error('Error in GET /api/admin/integrations:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
