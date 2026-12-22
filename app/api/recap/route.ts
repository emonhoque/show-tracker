import { NextRequest, NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { evaluateAndUnlockBadges, recentEvaluations } from '@/lib/badges'
import { idChunks as chunks, readAll, readLineups, readShowRsvps, readAttendanceMembers, readOverrides, rsvpsByShow, logStatisticsError } from '@/lib/statistics-read'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import { readRecapComparison } from '@/lib/recap-comparison.server'
import { popularityByArtist, type PopularityRow } from '@/lib/popularity/order'
import {
  availableYears,
  buildLifetimeRecap,
  buildRecap,
  showAttendees,
  type RecapArtistRow,
  type RecapMemberRow,
  type RecapShowRow,
  type RecapVenueRow,
} from '@/lib/recap-stats'

export type { RecapData } from '@/lib/recap-stats'

type MemberClient = Awaited<ReturnType<typeof getActiveMember>>['supabase']

/** The Eastern years with a show that started before `now`, as the member's session sees the shows (MIG-086). */
async function readStartedYears(supabase: MemberClient, now: Date): Promise<number[]> {
  const { data, error } = await supabase.rpc('started_show_years', { p_before: now.toISOString() })
  if (error || !Array.isArray(data)) throw new Error('Could not read the Recap years', { cause: error ?? undefined })
  return data.map(Number).filter(Number.isInteger)
}

/** The period list: the started years and the current one, newest first (as availableYears). */
const withCurrentYear = (years: readonly number[], now: Date) => [...new Set([showYear(now), ...years])].sort((a, b) => b - a)

/**
 * WS-H: the stored Spotify listeners of each ranked artist, for the Festival Lineup artwork only. A stored snapshot is read,
 * never a provider. A failed read leaves every artist unknown: the artwork then keeps the Recap's own order and Recap never fails.
 */
async function attachPopularity(supabase: MemberClient, ranking: Array<{ artistId: string | null; popularity?: number | null }>, period: number | 'all') {
  try {
    const ids = [...new Set(ranking.flatMap((artist) => artist.artistId ? [artist.artistId] : []))]
    const rows: PopularityRow[] = []
    for (const part of chunks(ids)) {
      const { data, error } = await supabase.from('artist_popularity').select('artist_id, year, spotify_listeners').in('artist_id', part)
      if (error) throw error
      rows.push(...(data as PopularityRow[]))
    }
    const byArtist = popularityByArtist(rows, period)
    for (const artist of ranking) artist.popularity = artist.artistId ? byArtist.get(artist.artistId) ?? null : null
  } catch (error) {
    logStatisticsError('Recap popularity', error)
  }
}

/**
 * GET /api/recap?year=YYYY|all — the signed-in member's Recap for one Eastern calendar year (Phase 8), or for every
 * show recorded (MAINT-14).
 *
 * Reads only through the member's session (RLS applies): the period's started shows with their RSVPs, then, for the
 * shows someone attended, their normalized lineup, the artist and venue identities those reference and the attendees'
 * profiles (display name, username, avatar). Every read is paged and batched (no per-show query). `availableYears`
 * lists the years that have a started show, plus the current one (MIG-086 for one year). Statistics are computed in lib/recap-stats.ts.
 * Nothing financial, ticket- or badge-related is read or returned: spending comes from the owner-only
 * /api/costs/summary and badges from the owner-only /api/badges.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    const currentYear = showYear(now)
    const param = new URL(request.url).searchParams.get('year') || currentYear.toString()
    const year = param === 'all' ? param : Number(param)
    // The bounds only reject malformed input; no recorded year is excluded.
    if (year !== 'all' && !(Number.isInteger(year) && year >= 1900 && year <= currentYear)) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    // The Eastern calendar year as explicit instants, ended at `now`: an upcoming Going show is not attended (B-44).
    // All time has no lower bound.
    const bounds = year === 'all' ? null : showYearBounds(year)
    const windowEnd = bounds && bounds.end < now ? bounds.end : now

    // FT-0197: the earlier year's own figures for the comparison line, read beside the Recap (annual only). A failed
    // read leaves the comparison out; it never fails the Recap.
    const comparison = year === 'all' ? Promise.resolve(null) : readRecapComparison(supabase, user.id, year, now).catch((error) => {
      logStatisticsError('Recap comparison', error)
      return null
    })

    const [shows, startedYears] = await Promise.all([
      readAll<RecapShowRow>((from, to) => {
        const query = supabase.from('shows')
          .select('id, title, date_time, venue, city, venue_id, show_artists, poster_url, series:show_series(type)', { count: 'exact' })
        const bounded = bounds ? query.gte('date_time', bounds.start.toISOString()) : query
        return bounded.lt('date_time', windowEnd.toISOString()).order('date_time').order('id').range(from, to)
      }, (row) => row.id),
      // The years of every started show, for the period list, as one small read (MIG-086). All time has the shows already.
      bounds ? readStartedYears(supabase, now) : null,
    ])
    const showIds = shows.map((show) => show.id)
    const rsvps = await readShowRsvps(supabase, showIds)
    const byShow = rsvpsByShow(rsvps)
    for (const show of shows) {
      show.rsvps = byShow.get(show.id) ?? []
      // A Festival group makes a show a festival day (V2.1 Task 6); the group itself is not returned.
      const series = Array.isArray(show.series) ? show.series[0] : show.series
      show.festival = series?.type === 'festival'
    }
    const attendedShows = shows.filter((show) => showAttendees(show, now).length > 0)
    const [lineup, overrides, venueRows, members] = await Promise.all([
      readLineups(supabase, attendedShows.map((show) => show.id)),
      readOverrides(supabase, attendedShows.map((show) => show.id)),
      (async () => {
        const venues: RecapVenueRow[] = []
        for (const ids of chunks([...new Set(attendedShows.flatMap((show) => show.venue_id ? [show.venue_id] : []))])) {
          const rows = await readAll<RecapVenueRow>((from, to) => supabase.from('venues')
            .select('id, name, city, image_url, region, country', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)
          if (rows.length !== ids.length) throw new Error('Incomplete venues')
          venues.push(...rows)
        }
        return venues
      })(),
      readAttendanceMembers(supabase, rsvps.filter((rsvp) => rsvp.status === 'going')),
    ])
    const artistRows: RecapArtistRow[] = []
    for (const ids of chunks([...new Set(lineup.flatMap((row) => row.artist_id ? [row.artist_id] : []))])) {
      const rows = await readAll<RecapArtistRow>((from, to) => supabase.from('artists')
        .select('id, artist_name, disambiguation, image_url', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)
      if (rows.length !== ids.length) throw new Error('Incomplete artists')
      artistRows.push(...rows)
    }

    const input = {
      viewerId: user.id,
      now,
      shows,
      lineup,
      overrides,
      artists: new Map(artistRows.map((row) => [row.id, row])),
      venues: new Map(venueRows.map((row) => [row.id, row])),
      members: members as ReadonlyMap<string, RecapMemberRow>,
    }
    const recap = year === 'all' ? buildLifetimeRecap(input) : buildRecap({ ...input, year })
    await attachPopularity(supabase, recap.personal.artists.ranking, year)

    // Fire-and-forget badge evaluation scoped to the recap year (insert-only; never revokes, B-47). All time starts
    // none: the page's own /api/badges load already evaluates every year (MAINT-14, DEC-260). Switching between years repeats
    // this request: a year an evaluation on this instance covered a minute ago is not evaluated again (every real change
    // evaluates by itself).
    if (year !== 'all' && !recentEvaluations.covered(user.id, year)) {
      evaluateAndUnlockBadges(user.id, [year], now, 'recap').catch((err) =>
        console.error('[badges] async eval in recap failed:', err),
      )
    }

    const response = NextResponse.json({
      ...recap, availableYears: startedYears ? withCurrentYear(startedYears, now) : availableYears(shows, now),
      ...(year === 'all' ? {} : { comparison: await comparison }),
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Recap API', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
