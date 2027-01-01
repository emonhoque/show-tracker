import { cronRoute } from '@/lib/cron-route.server'
import { isSpotifyConfigured } from '@/lib/spotify'
import { runSpotifyRefresh } from '@/lib/spotify-refresh.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// FT-0414 (extends FT-0396): one bounded run of the weekly Spotify metadata refresh in daily parts (artists, releases,
// and Top Picks references). Called by the V2 project's own scheduler (pg_cron + pg_net, owner-activated only after the
// DR-543 terms review), never from the browser. Exactly `Authorization: Bearer <CRON_SECRET>`, failing closed; while the
// refresh switch is off (the default) it answers "disabled" and reads nothing from Spotify.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Retained elevation (E3): a scheduled job has no member session, and the refresh worker functions are service_role only.
const handle = cronRoute('the Spotify metadata refresh', 'failed', () =>
  runSpotifyRefresh(createSupabaseAdminClient(), { trigger: 'scheduled', configured: isSpotifyConfigured }),
)

export const GET = handle
export const POST = handle
