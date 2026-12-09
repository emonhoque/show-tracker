import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { runReleaseMatching } from '@/lib/release-apple-music.server'

// MAINT-21 (21C, 21F): automatic matching and the initial backfill, from Release Management. Administrators only.
//   GET    the switch, counts, whether a run holds the lease, the last runs and this minute's budget use
//   PATCH  { enabled } turns automatic matching on or off (audited)
//   POST   { action: 'run' } runs one bounded batch now; { action: 'retry_failed' } makes failed searches due again
// The status, switch and retry go through the administrator's own session (each database function checks the administrator).
// "Run a batch now" is the same worker the scheduler calls; its functions are granted to the service role only, so the
// service-role client is created here only after the administrator check, and the run records who started it.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const patchSchema = z.strictObject({ enabled: z.boolean() })
const postSchema = z.strictObject({ action: z.enum(['run', 'retry_failed']) })

const failed = (error: { code?: string }, what: string) => {
  if (error.code === '42501') return adminReply({ error: 'Only administrators can manage releases.' }, 403)
  console.error(`Error ${what}:`, error.code ?? 'unexpected')
  return adminReply({ error: 'Something went wrong. Try again.' }, 500)
}

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('admin_apple_music_release_status')
    if (error) return failed(error, 'reading Apple Music matching status')
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/releases/apple-music/matching:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose on or off.' }, 400)
    const { data, error } = await session.supabase.rpc('set_apple_music_release_matching', { p_enabled: body.data.enabled })
    if (error) return failed(error, 'changing Apple Music matching')
    return adminReply(data)
  } catch (error) {
    console.error('Error in PATCH /api/releases/apple-music/matching:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = postSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)
    if (body.data.action === 'retry_failed') {
      const { data, error } = await session.supabase.rpc('retry_failed_release_apple_music')
      if (error) return failed(error, 'retrying failed Apple Music searches')
      return adminReply({ retried: typeof data === 'number' ? data : 0 })
    }
    // Retained elevation (E3): the worker functions are service-role only. The administrator was verified above.
    const summary = await runReleaseMatching(createSupabaseAdminClient(), 'administrator', session.userId)
    if (summary.status === 'error') return adminReply({ error: 'The batch could not run. Try again.' }, 500)
    return adminReply(summary)
  } catch (error) {
    console.error('Error in POST /api/releases/apple-music/matching:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
