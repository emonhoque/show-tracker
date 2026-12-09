import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isSpotifyImageUrl } from '@/lib/entities'
import { IMPORT_LIMITS } from '@/lib/show-import/contract'
import {
  artistCandidates, groupCandidates, venueCandidates,
  type ExistingArtist, type ExistingGroup, type ExistingShow, type ExistingVenue, type ResolveResult, type SpotifyCheck,
} from '@/lib/show-import/review'
import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { showDay } from '@/lib/show-calendar'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { bostonToUTC } from '@/lib/time'

/**
 * POST /api/show-import/admin/resolve (MAINT-17). Read only: for the venues, artists and groups a package names, the
 * existing records that match (exact Spotify ID, same name, similar name) and, for its dates, the shows already on
 * those Eastern dates. Runs on the administrator's own session, so RLS applies. Unmatched Spotify IDs are checked with
 * the existing Spotify client. Nothing is written.
 */
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
const requestSchema = z.strictObject({
  venues: z.array(z.strictObject({ ref, name: z.string().max(300), city: z.string().max(100) })).max(IMPORT_LIMITS.venues),
  artists: z.array(z.strictObject({ ref, name: z.string().max(300), spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable() })).max(IMPORT_LIMITS.artists),
  groups: z.array(z.strictObject({ ref, name: z.string().max(200) })).max(IMPORT_LIMITS.groups),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(IMPORT_LIMITS.shows),
})

const PAGE = 1000
const MAX_ROWS = 20_000

/** Every row of a read, page by page (the Data API returns at most 1,000 rows per request). */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

async function existingShows(supabase: SupabaseClient, dates: string[]): Promise<ExistingShow[]> {
  if (!dates.length) return []
  const sorted = [...new Set(dates)].sort()
  const start = bostonToUTC(sorted[0], '00:00').toISOString()
  const last = new Date(sorted.at(-1)! + 'T00:00:00Z')
  last.setUTCDate(last.getUTCDate() + 1)
  const end = bostonToUTC(last.toISOString().slice(0, 10), '00:00').toISOString()
  const wanted = new Set(sorted)
  type Row = { id: string; slug: string | null; title: string; date_time: string; time_local: string; venue: string; city: string; venue_id: string | null
    poster_url: string | null; show_artists: Array<{ artist?: string; artist_id?: string | null }> | null; series: { name: string } | null }
  const rows = await readAll<Row>((from, to) => supabase.from('shows')
    .select('id, slug, title, date_time, time_local, venue, city, venue_id, poster_url, show_artists, series:show_series(name)')
    .gte('date_time', start).lt('date_time', end).order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>)
  return rows.filter((row) => wanted.has(showDay(row.date_time))).map((row) => ({
    id: row.id, slug: row.slug, title: row.title, date: showDay(row.date_time), time_local: row.time_local, venue: row.venue, city: row.city,
    venue_id: row.venue_id, poster_url: row.poster_url, group_name: row.series?.name ?? null,
    artists: (Array.isArray(row.show_artists) ? row.show_artists : []).filter((a) => typeof a?.artist === 'string')
      .map((a) => ({ name: a.artist as string, artist_id: a.artist_id ?? null })),
  }))
}

async function checkSpotify(ids: string[]): Promise<Map<string, SpotifyCheck>> {
  const checks = new Map<string, SpotifyCheck>()
  if (!isSpotifyConfigured) {
    for (const id of ids) checks.set(id, { state: 'unchecked' })
    return checks
  }
  const queue = [...new Set(ids)]
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const artist = await getArtist(id, AbortSignal.timeout(8000))
        const image = artist.images?.[0]?.url
        checks.set(id, { state: 'verified', name: artist.name, image_url: isSpotifyImageUrl(image) ? image : null })
      } catch (error) {
        const status = (error as { status?: number }).status
        checks.set(id, status === 404 || status === 400 ? { state: 'missing' } : { state: 'unchecked' })
      }
    }
  }))
  return checks
}

export async function POST(request: NextRequest) {
  try {
    const session = await importAdminSession()
    if (!session.ok) return session.response
    const parsed = requestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
    const { venues, artists, groups, dates } = parsed.data
    const { supabase } = session

    const [allVenues, allArtists, allGroups, shows] = await Promise.all([
      venues.length ? readAll<ExistingVenue>((from, to) => supabase.from('venues').select('id, name, city, address, slug').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingVenue[] | null; error: unknown }>) : [],
      artists.length ? readAll<ExistingArtist>((from, to) => supabase.from('artists').select('id, artist_name, disambiguation, spotify_id, slug, image_url').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingArtist[] | null; error: unknown }>) : [],
      groups.length ? readAll<ExistingGroup>((from, to) => supabase.from('show_series').select('id, name, type, slug').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingGroup[] | null; error: unknown }>) : [],
      existingShows(supabase, dates),
    ])

    const result: ResolveResult = { venues: {}, artists: {}, groups: {}, shows }
    for (const venue of venues) result.venues[venue.ref] = venueCandidates(venue, allVenues)
    for (const group of groups) result.groups[group.ref] = groupCandidates(group, allGroups)
    const unmatched: string[] = []
    for (const artist of artists) {
      const candidates = artistCandidates(artist, allArtists)
      result.artists[artist.ref] = { candidates, spotify: null }
      if (artist.spotify_id && !candidates.some((c) => c.reason === 'spotify')) unmatched.push(artist.spotify_id)
    }
    const checks = await checkSpotify(unmatched)
    for (const artist of artists) {
      if (artist.spotify_id && checks.has(artist.spotify_id)) result.artists[artist.ref].spotify = checks.get(artist.spotify_id)!
    }
    return reply(result)
  } catch (error) {
    console.error('Error in POST /api/show-import/admin/resolve:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not check the package against Show Tracker' }, 500)
  }
}
