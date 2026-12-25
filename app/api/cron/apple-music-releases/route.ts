import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { cronRoute } from '@/lib/cron-route.server'
import { recordMatchingRun, runReleaseMatching } from '@/lib/release-apple-music.server'

// MAINT-21 (21C): one bounded run of automatic Apple Music release matching. Called by the V2 project's own scheduler
// (pg_cron + pg_net, activated by the owner; see docs/v2/MAINT-21-APPLE-MUSIC-RELEASE-LINKING.md §7) every few minutes.
// Exactly `Authorization: Bearer <CRON_SECRET>`, failing closed; without it nothing is read or written. While the matching
// switch is off (the default) the run answers "disabled" and does nothing. Only one run at a time (the database lease);
// an overlapping call answers "busy". The run stops itself after about 40 seconds and gives back what it did not reach.
// It never touches Spotify sync, releases' Spotify fields, notifications or Discord.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Retained elevation (E3): a scheduled job has no member session, and the worker functions are granted to the service role only.
const handle = cronRoute('Apple Music release matching', 'error', async () => {
  const db = createSupabaseAdminClient()
  const started = new Date()
  const summary = await runReleaseMatching(db, 'scheduled', null)
  await recordMatchingRun(db, started, summary)
  return summary
})

export const GET = handle
export const POST = handle
