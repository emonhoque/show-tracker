import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { isSpotifyConfigured } from '@/lib/spotify'
import { ledgerRun } from '@/lib/job-runs'
import { spotifyRefreshPauseLabel, type SpotifyRefreshStatus } from '@/lib/spotify-refresh'
import { runSpotifyRefresh } from '@/lib/spotify-refresh.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// FT-0414: Spotify metadata refresh status and administrator controls (pause/resume, run next part, retry failed, end an unusual wait).
// Full administrators only (checked by adminSession() and again by each database function). No button bypasses the approval after the
// review of Spotify's terms (DR-543), the single-flight lease or a wait Spotify set within its usual limits.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const patchSchema = z.strictObject({ enabled: z.boolean() })
const postSchema = z.strictObject({ action: z.enum(['run', 'retry_failed', 'end_wait']) })

const NOT_APPROVED = 'Spotify’s terms are still to be reviewed. The refresh is not approved yet.'

const failed = (error: { code?: string; message?: string }, what: string) => {
  if (error.code === '42501') return adminReply({ error: 'Only administrators can manage Spotify refresh.' }, 403)
  if (error.code === '55000' && error.message === 'spotify_refresh_not_approved') return adminReply({ error: NOT_APPROVED, status: 'not_approved' }, 409)
  if (error.code === '55000' && error.message === 'spotify_wait_holds') return adminReply({ error: 'This wait holds. Only one far longer than Spotify’s usual limits can be ended, after its first seven days.' }, 409)
  console.error(`Error ${what}:`, error.code ?? 'unexpected')
  return adminReply({ error: 'Something went wrong. Try again.' }, 500)
}

export async function GET() {
  try {
    const restricted = demoRestriction('spotifyRefresh')
    if (restricted) return restricted
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('admin_spotify_refresh_status')
    if (error) return failed(error, 'reading Spotify refresh status')
    const raw = data as SpotifyRefreshStatus & { runs?: unknown }
    const runs = Array.isArray(raw.runs) ? raw.runs.flatMap((row) => ledgerRun(row) ?? []) : []
    return adminReply({ ...raw, runs })
  } catch (error) {
    console.error('Error in GET /api/admin/spotify-refresh:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const restricted = demoRestriction('spotifyRefresh')
    if (restricted) return restricted
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose on or off.' }, 400)
    const { data, error } = await session.supabase.rpc('set_spotify_refresh_enabled', { p_enabled: body.data.enabled })
    if (error) return failed(error, 'changing Spotify refresh')
    return adminReply(data)
  } catch (error) {
    console.error('Error in PATCH /api/admin/spotify-refresh:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const restricted = demoRestriction('spotifyRefresh')
    if (restricted) return restricted
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = postSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)

    // Asks nothing of Spotify: the next run does, once, and stops again if Spotify still refuses.
    if (body.data.action === 'end_wait') {
      const { data, error } = await session.supabase.rpc('end_spotify_refresh_wait')
      if (error) return failed(error, 'ending a Spotify wait')
      return adminReply(data)
    }

    // Retained elevation (E3): the refresh worker RPCs are service_role only after full administrator verification above.
    const summary = await runSpotifyRefresh(createSupabaseAdminClient(), {
      trigger: 'administrator',
      retryFailed: body.data.action === 'retry_failed',
      configured: isSpotifyConfigured,
    })

    if (summary.status === 'waiting') {
      const retryAfter = summary.pausedUntil
        ? Math.max(1, Math.ceil((Date.parse(summary.pausedUntil) - Date.now()) / 1000))
        : 60
      return NextResponse.json(
        {
          error: `${spotifyRefreshPauseLabel(summary.pauseReason ?? null)}: wait before sending more requests.`,
          status: 'waiting',
          pausedUntil: summary.pausedUntil ?? null,
          pauseReason: summary.pauseReason ?? null,
        },
        {
          status: 429,
          headers: { 'Cache-Control': 'private, no-store', 'Retry-After': String(retryAfter) },
        },
      )
    }
    if (summary.status === 'not_approved') return adminReply({ error: NOT_APPROVED, status: 'not_approved' }, 409)
    if (summary.status === 'skipped') {
      return adminReply({ error: 'Spotify credentials are not configured.', status: 'skipped' }, 503)
    }
    return adminReply(summary)
  } catch (error) {
    console.error('Error in POST /api/admin/spotify-refresh:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not run Spotify refresh. Try again.' }, 500)
  }
}
