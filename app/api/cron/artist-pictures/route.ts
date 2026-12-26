import { refreshArtistPictures } from '@/lib/artist-pictures.server'
import { cronRoute } from '@/lib/cron-route.server'
import { isSpotifyConfigured } from '@/lib/spotify'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// FT-0396: one bounded run that reads the Spotify pictures that are due, each artist about once a week. Called once a day by the V2 project's
// own scheduler (pg_cron + pg_net, a job the owner creates), never from the browser. Exactly `Authorization: Bearer <CRON_SECRET>`, failing
// closed; without it nothing is read or written. One run at a time (the job ledger's lease): an overlapping call answers "busy".

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Retained elevation (E3): a scheduled job has no member session, and both picture functions are granted to the service role only.
const handle = cronRoute('the artist picture refresh', 'failed', () => refreshArtistPictures(createSupabaseAdminClient(), { configured: isSpotifyConfigured }))

export const GET = handle
export const POST = handle
