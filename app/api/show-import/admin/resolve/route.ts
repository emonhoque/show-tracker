import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isMissingTableError } from '@/lib/entities'
import { IMPORT_LIMITS } from '@/lib/show-import/contract'
import {
  artistCandidates, groupCandidates, venueCandidates,
  type ExistingArtist, type ExistingGroup, type ExistingShow, type ExistingVenue, type ResolveResult,
} from '@/lib/show-import/review'
import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { shiftDay, showDay } from '@/lib/show-calendar'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { checkSpotifyArtists } from '@/lib/spotify-check.server'
import { hasShowStarted } from '@/lib/attendance'
import { bostonToUTC, showClockOf } from '@/lib/time'

/**
 * POST /api/show-import/admin/resolve (MAINT-17). Read only: for the venues, artists and groups a package names, the
 * existing records that match (exact Spotify ID, same name, similar name) and, for its dates, the shows already on
 * those dates (at their venue). Runs on the administrator's own session, so RLS applies. Unmatched Spotify IDs are checked with
 * the existing Spotify client. Nothing is written.
 */
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
const requestSchema = z.strictObject({
  venues: z.array(z.strictObject({ ref, name: z.string().max(300), city: z.string().max(100) })).max(IMPORT_LIMITS.venues),
  artists: z.array(z.strictObject({ ref, name: z.string().max(300), spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable(),
    apple_music_url: z.string().max(500).nullable(), soundcloud_url: z.string().max(500).nullable() })).max(IMPORT_LIMITS.artists),
  groups: z.array(z.strictObject({ ref, name: z.string().max(200) })).max(IMPORT_LIMITS.groups),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(IMPORT_LIMITS.shows),
  /** The dates on which the package has a presale: only their shows are asked for the presales they have. */
  presale_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(IMPORT_LIMITS.shows),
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

type Presale = { starts_at: string; provider: string }

/** The presales of the upcoming shows on these dates, so that the same one is not added twice. */
async function savedPresales(supabase: SupabaseClient, shows: ReadonlyArray<{ id: string; date_time: string; day: string }>, dates: readonly string[]): Promise<Map<string, Presale[]>> {
  const near = new Set(dates.flatMap((day) => [shiftDay(day, -1), day, shiftDay(day, 1)]))
  const asked = shows.filter((show) => near.has(show.day) && !hasShowStarted(show.date_time))
  const found = new Map<string, Presale[]>()
  for (let i = 0; i < asked.length; i += 10) {
    await Promise.all(asked.slice(i, i + 10).map(async ({ id }) => {
      const { data, error } = await supabase.rpc('list_show_presales', { p_show_id: id })
      if (error) throw error
      found.set(id, ((data ?? []) as Presale[]).map(({ starts_at, provider }) => ({ starts_at, provider })))
    }))
  }
  return found
}

/** Shows in the recycling bin on these dates: a hint in the review, never in the way of a new show. */
async function recycledShows(supabase: SupabaseClient, dates: readonly string[]): Promise<ExistingShow[]> {
  if (!dates.length) return []
  type Row = { id: string; slug: string | null; title: string; date_time: string; venue: string; city: string; lineup: string[] | null }
  const days = new Set(dates)
  const rows: Row[] = []
  for (let offset = 0; offset < MAX_ROWS; offset += 100) {
    const { data, error } = await supabase.rpc('admin_recycled_shows', { p: { offset, limit: 100 } })
    if (error) throw error
    const page = data as { total: number; shows: Row[] }
    rows.push(...page.shows)
    if (!page.shows.length || offset + 100 >= page.total) break
  }
  // The bin does not carry the venue's zone, so the date here is the Eastern one: enough for a hint.
  return rows.flatMap((row) => {
    const { date, time } = showClockOf(row.date_time, null)
    return days.has(date) ? [{ id: row.id, slug: row.slug, title: row.title, date, time_local: time, venue: row.venue, city: row.city, venue_id: null,
      poster_url: null, group_name: null, recycled: true as const, artists: (row.lineup ?? []).map((name) => ({ name, artist_id: null })) }] : []
  })
}

async function existingShows(supabase: SupabaseClient, dates: string[], presaleDates: string[]): Promise<ExistingShow[]> {
  if (!dates.length) return []
  const sorted = [...new Set(dates)].sort()
  type Row = { id: string; slug: string | null; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; time_local: string; venue: string; city: string; venue_id: string | null
    series_id: string | null; lineup_revision: number; ticket_url: string | null; ticket_provider: string | null; google_photos_url: string | null
    schedule: NonNullable<NonNullable<ExistingShow['enrichment']>['schedule']> | null
    poster_url: string | null; show_artists: Array<{ artist?: string; artist_id?: string | null; position?: string; entry_id?: string | null; b2b_group?: number | null }> | null; series: { name: string } | null; place: { time_zone: string | null } | null }
  // Limit reads to the requested days, including schedules spanning many years. A day wider on both sides: a package's Eastern date can be
  // the day before or after at the venue. The review compares the exact dates. Postponed shows come along whatever their old date: the package
  // may bring the new one.
  const rows = new Map<string, Row>()
  for (let i = 0; i < sorted.length; i += 15) {
    const ranges = sorted.slice(i, i + 15).map((day) => {
      const start = bostonToUTC(shiftDay(day, -1), '00:00').toISOString()
      const end = bostonToUTC(shiftDay(day, 2), '00:00').toISOString()
      return `and(date_time.gte.${start},date_time.lt.${end})`
    })
    const found = await readAll<Row>((from, to) => supabase.from('shows')
      .select('id, slug, title, date_time, lifecycle_status, time_local, venue, city, venue_id, poster_url, show_artists, series_id, lineup_revision, ticket_url, ticket_provider, google_photos_url, series:show_series(name), place:venues(time_zone), schedule:show_schedule_items(id, kind, label, entry_id, stage, starts_at, ends_at)')
      .or([...ranges, 'lifecycle_status.eq.postponed'].join(',')).order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>)
    for (const row of found) rows.set(row.id, row)
  }
  const presales = await savedPresales(supabase, [...rows.values()].map((row) => ({ id: row.id, date_time: row.date_time, day: showDay(row.date_time, row.place?.time_zone) })), presaleDates)
  return [...rows.values()].map((row) => ({
    id: row.id, slug: row.slug, title: row.title, date: showDay(row.date_time, row.place?.time_zone), time_local: row.time_local, venue: row.venue, city: row.city,
    venue_id: row.venue_id, poster_url: row.poster_url, group_name: row.series?.name ?? null,
    enrichment: { date_time: row.date_time, lifecycle_status: row.lifecycle_status, series_id: row.series_id, lineup_revision: row.lineup_revision, ticket_url: row.ticket_url, ticket_provider: row.ticket_provider,
      google_photos_url: row.google_photos_url, zone: row.place?.time_zone ?? null, schedule: row.schedule ?? [], presales: presales.get(row.id) ?? [] },
    artists: (Array.isArray(row.show_artists) ? row.show_artists : []).filter((a) => typeof a?.artist === 'string')
      .map((a) => ({ name: a.artist as string, artist_id: a.artist_id ?? null, billing: a.position ?? null, entry_id: a.entry_id ?? null, ...(a.b2b_group ? { b2b: a.b2b_group } : {}) })),
  }))
}

/** What each candidate group holds now: show count, cities and first and last dates (MAINT-18A). Read only, the administrator's session. */
async function groupStats(supabase: SupabaseClient, ids: string[]): Promise<Map<string, NonNullable<ExistingGroup['stats']>>> {
  const stats = new Map<string, NonNullable<ExistingGroup['stats']>>()
  for (let i = 0; i < ids.length; i += 50) {
    const rows = await readAll<{ id: string; series_id: string; city: string; date_time: string; place: { time_zone: string | null } | null }>((from, to) => supabase.from('shows')
      .select('id, series_id, city, date_time, place:venues(time_zone)').in('series_id', ids.slice(i, i + 50)).order('id').range(from, to) as unknown as PromiseLike<{ data: Array<{ id: string; series_id: string; city: string; date_time: string; place: { time_zone: string | null } | null }> | null; error: unknown }>)
    for (const row of rows) {
      const current = stats.get(row.series_id) ?? { count: 0, cities: [], first: null, last: null }
      const day = showDay(row.date_time, row.place?.time_zone)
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

/** Every venue with its alternative names (MAINT-22), for name, alias and similarity suggestions. The alternative names
 *  only add suggestions: when they cannot be read (for example before MIG-052 is applied) the review proceeds without
 *  them, as it did before MAINT-22. */
async function readVenues(supabase: SupabaseClient): Promise<ExistingVenue[]> {
  const [venues, aliases] = await Promise.all([
    readAll<ExistingVenue>((from, to) => supabase.from('venues').select('id, name, city, address, slug, region, country, time_zone').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingVenue[] | null; error: unknown }>),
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
    const { venues, artists, groups, dates, presale_dates } = parsed.data
    const { supabase } = session

    const [allVenues, allArtists, allGroups, shows, recycled] = await Promise.all([
      venues.length ? readVenues(supabase) : [],
      artists.length ? readAll<ExistingArtist>((from, to) => supabase.from('artists').select('id, artist_name, disambiguation, spotify_id, slug, image_url, apple_music_url, soundcloud_url, apple_music_absent, soundcloud_absent').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingArtist[] | null; error: unknown }>) : [],
      groups.length ? readAll<ExistingGroup>((from, to) => supabase.from('show_series').select('id, name, type, slug').order('id').range(from, to) as unknown as PromiseLike<{ data: ExistingGroup[] | null; error: unknown }>) : [],
      existingShows(supabase, dates, presale_dates),
      recycledShows(supabase, dates),
    ])

    const result: ResolveResult = { venues: {}, artists: {}, groups: {}, shows: [...shows, ...recycled] }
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
    const checks = await checkSpotifyArtists(unmatched)
    for (const artist of artists) {
      if (artist.spotify_id && checks.has(artist.spotify_id)) result.artists[artist.ref].spotify = checks.get(artist.spotify_id)!
    }
    return reply(result)
  } catch (error) {
    console.error('Error in POST /api/show-import/admin/resolve:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not check the package against Show Tracker' }, 500)
  }
}
