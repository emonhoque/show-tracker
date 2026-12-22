import { adminReply, adminSession } from '@/lib/admin-session.server'
import { showYear } from '@/lib/show-calendar'
import { fetchSongstatsPopularity } from '@/lib/popularity/songstats'
import { runPopularityBatch } from '@/lib/popularity/batch'

// WS-H (FT-0355): the administrator-only artist popularity import. GET reports progress and the request budget; POST runs one
// small resumable batch (at most 6 requests, 1.5 seconds apart, inside one function run). Everything runs on the
// administrator's own session through the database functions of MIG-100, which count every attempt before it is sent and
// refuse after 18 in a 24 hour period. No schedule exists: an administrator starts each batch, the first import and then
// the yearly refresh (a new year starts a new snapshot). Artwork never calls this. The key stays on the server, is read only
// here and appears in no answer and no log.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BATCH = 6

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const year = showYear(new Date())
    const { data, error } = await session.supabase.rpc('popularity_status', { p_year: year })
    if (error) throw error
    return adminReply({ ...(data as object), configured: Boolean(process.env.SONGSTATS_API_KEY) })
  } catch {
    return adminReply({ error: 'Could not read the popularity import' }, 500)
  }
}

export async function POST() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const key = process.env.SONGSTATS_API_KEY
    if (!key) return adminReply({ error: 'The popularity provider is not configured' }, 409)
    const { supabase } = session
    const year = showYear(new Date())
    const result = await runPopularityBatch({
      year,
      limit: BATCH,
      next: async (limit) => {
        const { data, error } = await supabase.rpc('next_popularity_artists', { p_year: year, p_limit: limit })
        if (error) throw error
        return data as Array<{ artist_id: string; spotify_id: string }>
      },
      claim: async () => {
        const { data, error } = await supabase.rpc('claim_popularity_request')
        if (error) throw error
        return typeof data === 'number' && data >= 0
      },
      fetchOne: (spotifyId) => fetchSongstatsPopularity(spotifyId, key),
      record: async (artistId, spotifyId, values) => {
        const { error } = await supabase.rpc('record_artist_popularity', {
          p_artist_id: artistId, p_year: year, p_spotify_id: spotifyId, p_values: values ?? {},
        })
        if (error) throw error
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
    return adminReply(result)
  } catch {
    return adminReply({ error: 'The popularity batch could not run' }, 500)
  }
}
