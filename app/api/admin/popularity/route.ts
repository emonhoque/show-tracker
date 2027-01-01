import { adminReply, adminSession } from '@/lib/admin-session.server'
import { appYear } from '@/lib/show-calendar'
import { configuredSongstatsKey, fetchSongstatsPopularity } from '@/lib/popularity/songstats'
import { runPopularityBatch } from '@/lib/popularity/batch'
import { parsePopularityRequest } from '@/lib/popularity/request'

// WS-H (FT-0355): the administrator-only artist popularity import. GET reports progress for a chosen year and the request
// budget; POST runs one small resumable batch (at most 6 requests, 1.5 seconds apart, inside one function run) for an EXPLICIT
// year, either resuming (artists with no snapshot for that year) or refreshing (that year's stale snapshots). The year is
// never taken from the date of the request, and only the first batch of a run (begin) may start a new refresh, so an import begun in December and finished in January still writes the same
// year; the retrieval date is stored separately. Everything runs on the administrator's own session through the database
// functions of MIG-100: one batch at a time (a lease), every attempt counted before it is sent, a hard cap of 18 in 24 hours
// kept in the database, so overlapping calls and restarts cannot exceed it. No schedule exists. Artwork never calls this. The
// key stays on the server, is read only here and appears in no answer and no log.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BATCH = 6

export async function GET(request: Request) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const current = appYear(new Date())
    const asked = Number(new URL(request.url).searchParams.get('year'))
    const status = async (year: number) => {
      const { data, error } = await session.supabase.rpc('popularity_status', { p_year: year })
      if (error) throw error
      return data as { year: number; tracked: number; done: number }
    }
    const [before, now] = await Promise.all([status(current - 1), status(current)])
    // The default is the earlier year while its import is unfinished, otherwise the current one.
    const fallback = before.done > 0 && before.done < before.tracked ? current - 1 : current
    const year = asked === current - 1 || asked === current ? asked : fallback
    const full = year === current ? now : before
    return adminReply({ ...full, years: [current - 1, current], configured: Boolean(configuredSongstatsKey(process.env.SONGSTATS_API_KEY)) })
  } catch {
    return adminReply({ error: 'Could not read the popularity import' }, 500)
  }
}

export async function POST(request: Request) {
  const session = await adminSession()
  if (!session.ok) return session.response
  const { supabase } = session
  let leased = false
  try {
    const key = configuredSongstatsKey(process.env.SONGSTATS_API_KEY)
    if (!key) return adminReply({ error: 'The popularity provider is not configured' }, 409)
    const parsed = parsePopularityRequest(await request.json().catch(() => null), appYear(new Date()))
    if (!parsed) return adminReply({ error: 'Choose the year and whether to resume or refresh' }, 400)
    const { year, mode, begin } = parsed
    const lease = await supabase.rpc('begin_popularity_batch')
    if (lease.error) throw lease.error
    if (lease.data !== true) return adminReply({ error: 'Another batch is running. Try again in a minute.', stop: 'busy' }, 409)
    leased = true
    if (mode === 'refresh' && begin) {
      const started = await supabase.rpc('start_popularity_refresh', { p_year: year })
      if (started.error) throw started.error
    }
    const result = await runPopularityBatch({
      year,
      limit: BATCH,
      next: async (limit) => {
        const { data, error } = await supabase.rpc('next_popularity_artists', { p_year: year, p_limit: limit, p_refresh: mode === 'refresh' })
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
  } finally {
    if (leased) await supabase.rpc('end_popularity_batch')
  }
}
