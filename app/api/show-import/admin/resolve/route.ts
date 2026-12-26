import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isMissingTableError, isSpotifyImageUrl } from '@/lib/entities'
import { IMPORT_LIMITS } from '@/lib/show-import/contract'
import {
  artistCandidates, groupCandidates, venueCandidates,
  type ExistingArtist, type ExistingGroup, type ExistingShow, type ExistingVenue, type ResolveResult, type SpotifyCheck,
} from '@/lib/show-import/review'
import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { shiftDay, showDay, venueDay } from '@/lib/show-calendar'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { bostonToUTC } from '@/lib/time'

/**
 * POST /api/show-import/admin/resolve (MAINT-17). Read only: for the venues, artists and groups a package names, the
 * existing records that match (exact Spotify ID, same name, similar name) and, for its dates, the shows already on
 * those dates (at their venue). Runs on the administrator's own session, so RLS applies. Unmatched Spotify IDs are checked with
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
  type Row = { id: string; slug: string | null; title: string; date_time: string; time_local: string; venue: string; city: string; venue_id: string | null
    series_id: string | null; lineup_revision: number; ticket_url: string | null; ticket_provider: string | null
    poster_url: string | null; show_artists: Array<{ artist?: string; artist_id?: string | null; position?: string }> | null; series: { name: string } | null; place: { time_zone: string | null } | null }
  // Limit reads to the requested days, including schedules spanning many years. A day wider on both sides: a package's Eastern date can be
  // the day before or after at the venue. The review compares the exact dates.
  const rows = new Map<string, Row>()
  for (let i = 0; i < sorted.length; i += 15) {
    const ranges = sorted.slice(i, i + 15).map((day) => {
      const start = bostonToUTC(shiftDay(day, -1), '00:00').toISOString()
      const end = bostonToUTC(shiftDay(day, 2), '00:00').toISOString()
      return `and(date_time.gte.${start},date_time.lt.${end})`
    })
    const found = await readAll<Row>((from, to) => supabase.from('shows')
      .select('id, slug, title, date_time, time_local, venue, city, venue_id, poster_url, show_artists, series_id, lineup_revision, ticket_url, ticket_provider, series:show_series(name), place:venues(time_zone)')
      .or(ranges.join(',')).order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>)
    for (const row of found) rows.set(row.id, row)
  }
  return [...rows.values()].map((row) => ({
    id: row.id, slug: row.slug, title: row.title, date: venueDay(row.date_time, row.place?.time_zone), time_local: row.time_local, venue: row.venue, city: row.city,
    venue_id: row.venue_id, poster_url: row.poster_url, group_name: row.series?.name ?? null,
    enrichment: { date_time: row.date_time, series_id: row.series_id, lineup_revision: row.lineup_revision, ticket_url: row.ticket_url, ticket_provider: row.ticket_provider },
    artists: (Array.isArray(row.show_artists) ? row.show_artists : []).filter((a) => typeof a?.artist === 'string')
      .map((a) => ({ name: a.artist as string, artist_id: a.artist_id ?? null, billing: a.position ?? null })),
  }))
}

/** What each candidate group holds now: show count, cities and first and last dates (MAINT-18A). Read only, the administrator's session. */
async function groupStats(supabase: SupabaseClient, ids: string[]): Promise<Map<string, NonNullable<ExistingGroup['stats']>>> {
  const stats = new Map<string, NonNullable<ExistingGroup['stats']>>()
  for (let i = 0; i < ids.length; i += 50) {
    const rows = await readAll<{ id: string; series_id: string; city: string; date_time: string }>((from, to) => supabase.from('shows')
      .select('id, series_id, city, date_time').in('series_id', ids.slice(i, i + 50)).order('id').range(from, to) as unknown as PromiseLike<{ data: Array<{ id: string; series_id: string; city: string; date_time: string }> | null; error: unknown }>)
    for (const row of rows) {
      const current = stats.get(row.series_id) ?? { count: 0, cities: [], first: null, last: null }
      const day = showDay(row.date_time)
      current.count += 1
      if (row.city && !current.cities.includes(row.city)) current.cities.push(row.city)
      if (!current.first || day < current.first) current.first = day
      if (!current.last || day > current.last) current.last = day
      stats.set(row.series_id, current)
    }
  }
  for (const id of ids) if (!stats.has(id)) stats.set(id, { count: 0, cities: [], first: null, last: null })
  return stats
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

/** Every venue with its alternative names (MAINT-22), for name, alias and similarity suggestions. The alternative names
 *  only add suggestions: when they cannot be read (for example before MIG-052 is applied) the review proceeds without
 *  them, as it did before MAINT-22. */
async function readVenues(supabase: SupabaseClient): Promise<ExistingVenue[]> {
  const [venues, aliases] = await Promise.all([
    readAll<ExistingVenue>((from, to) => supabase.from('venues').select('id, name, city, address, slug, time_zone').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingVenue[] | null; error: unknown }>),
    readAll<{ id: string; venue_id: string; alias: string }>((from, to) => supabase.from('venue_aliases').select('id, venue_id, alias').order('id').range(from, to) as unknown as PromiseLike<{ data: Array<{ id: string; venue_id: string; alias: string }> | null; error: unknown }>)
      .catch((error: unknown) => {
        if (!isMissingTableError(error, 'venue_aliases')) throw error
        console.error('Venue alternative names unavailable; suggesting by name only:', error)
        return [] as Array<{ id: string; venue_id: string; alias: string }>
      }),
  ])
  const byVenue = new Map<string, string[]>()
  for (const row of aliases) byVenue.set(row.venue_id, [...(byVenue.get(row.venue_id) ?? []), row.alias])
  return venues.map((venue) => (byVenue.has(venue.id) ? { ...venue, aliases: byVenue.get(venue.id) } : venue))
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
      venues.length ? readVenues(supabase) : [],
      artists.length ? readAll<ExistingArtist>((from, to) => supabase.from('artists').select('id, artist_name, disambiguation, spotify_id, slug, image_url').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingArtist[] | null; error: unknown }>) : [],
      groups.length ? readAll<ExistingGroup>((from, to) => supabase.from('show_series').select('id, name, type, slug').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingGroup[] | null; error: unknown }>) : [],
      existingShows(supabase, dates),
    ])

    const result: ResolveResult = { venues: {}, artists: {}, groups: {}, shows }
    for (const venue of venues) result.venues[venue.ref] = venueCandidates(venue, allVenues)
    for (const group of groups) result.groups[group.ref] = groupCandidates(group, allGroups)
    const groupIds = [...new Set(Object.values(result.groups).flatMap((list) => list.map((candidate) => candidate.id)))]
    if (groupIds.length) {
      const stats = await groupStats(supabase, groupIds)
      for (const list of Object.values(result.groups)) for (const candidate of list) candidate.stats = stats.get(candidate.id)
    }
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
