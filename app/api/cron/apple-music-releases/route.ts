import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { runReleaseMatching } from '@/lib/release-apple-music.server'

// MAINT-21 (21C): one bounded run of automatic Apple Music release matching. Called by the V2 project's own scheduler
// (pg_cron + pg_net, activated by the owner; see docs/v2/MAINT-21-APPLE-MUSIC-RELEASE-LINKING.md §7) every few minutes.
// Exactly `Authorization: Bearer <CRON_SECRET>`, failing closed; without it nothing is read or written. While the matching
// switch is off (the default) the run answers "disabled" and does nothing. Only one run at a time (the database lease);
// an overlapping call answers "busy". The run stops itself after about 40 seconds and gives back what it did not reach.
// It never touches Spotify sync, releases' Spotify fields, notifications or Discord.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

async function handle(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) return reply({ error: 'Unauthorized' }, 401)
  try {
    // Retained elevation (E3): a scheduled job has no member session, and the worker functions are granted to the service
    // role only. Created only after the cron secret is verified.
    const summary = await runReleaseMatching(createSupabaseAdminClient(), 'scheduled', null)
    return reply(summary, summary.status === 'error' ? 500 : 200)
  } catch (error) {
    console.error('Error in Apple Music release matching:', error instanceof Error ? error.name : 'unexpected')
    return reply({ status: 'error' }, 500)
  }
}

export const GET = handle
export const POST = handle
