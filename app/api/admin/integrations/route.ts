import { adminReply, adminSession } from '@/lib/admin-session.server'
import type { IntegrationFacts, JobRun } from '@/lib/admin-integrations'
import { auditHeadline, type AuditPage } from '@/lib/audit'
import type { MatchingStatus } from '@/lib/release-apple-music'
import { isSpotifyConfigured } from '@/lib/spotify'

// MAINT-22 (22C): GET /api/admin/integrations, the facts behind Integrations & Jobs. Administrators only (checked here,
// and again by each database function or row-level security on the administrator's own session). Read only: it runs no
// job and calls no provider. Configuration is reported as booleans; no secret, token, URL, header or provider error is
// read into the response. History comes from what already exists: the Apple Music matching runs (MIG-051) and the audit
// log (badge backfill and Bulk Import events). Spotify sync keeps no run history in V2, so none is invented.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { supabase } = session
    const count = (query: PromiseLike<{ count: number | null; error: { code?: string } | null }>) =>
      Promise.resolve(query).then(({ count: n, error }) => { if (error) throw error; return n ?? 0 })
    const head = { count: 'exact' as const, head: true }

    const [artists, tracked, appleLinked, newest, oldest, matching, backfill, imports] = await Promise.all([
      count(supabase.from('artists').select('id', head)),
      count(supabase.from('artists').select('id', head).eq('is_active', true).not('spotify_id', 'is', null)),
      count(supabase.from('artists').select('id', head).not('apple_music_artist_id', 'is', null)),
      supabase.from('artists').select('last_checked').eq('is_active', true).not('spotify_id', 'is', null).not('last_checked', 'is', null)
        .order('last_checked', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('artists').select('last_checked').eq('is_active', true).not('spotify_id', 'is', null).not('last_checked', 'is', null)
        .order('last_checked', { ascending: true }).limit(1).maybeSingle(),
      supabase.rpc('admin_apple_music_release_status'),
      supabase.rpc('admin_audit_log', { p_filter: { record: 'badge_backfill' } }),
      supabase.rpc('admin_audit_log', { p_filter: { record: 'show_import' } }),
    ])
    const failure = newest.error ?? oldest.error ?? matching.error ?? backfill.error ?? imports.error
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
      apple_music: { artists, linked: appleLinked },
      release_matching: (matching.data as MatchingStatus | null) ?? null,
      discord: { production: process.env.VERCEL_ENV === 'production', configured: Boolean(process.env.DISCORD_BOT_API_URL) },
      badge_backfill: { last: ((backfill.data as AuditPage | null)?.events ?? []).slice(0, 1).map(run)[0] ?? null },
      bulk_import: { recent: ((imports.data as AuditPage | null)?.events ?? []).slice(0, 5).map(run) },
    }
    return adminReply(facts)
  } catch (error) {
    console.error('Error in GET /api/admin/integrations:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
