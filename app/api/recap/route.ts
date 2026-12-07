import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { idChunks as chunks, readAll, readLineups, readShowRsvps, readAttendanceMembers, readOverrides, rsvpsByShow, logStatisticsError } from '@/lib/statistics-read'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import {
  buildRecap,
  FIRST_RECAP_YEAR,
  showAttendees,
  type RecapArtistRow,
  type RecapMemberRow,
  type RecapShowRow,
  type RecapVenueRow,
} from '@/lib/recap-stats'

export type { RecapData } from '@/lib/recap-stats'

/**
 * GET /api/recap?year=YYYY — the signed-in member's Recap for one Eastern calendar year (Phase 8).
 *
 * Reads only through the member's session (RLS applies): the year's started shows with their RSVPs, then, for the
 * shows someone attended, their normalized lineup, the artist and venue identities those reference and the attendees'
 * profiles (display name, username, avatar). Every read is bounded by the year and batched (no per-show query).
 * Statistics are computed in lib/recap-stats.ts. Nothing financial, ticket- or badge-related is read or returned:
 * spending comes from the owner-only /api/costs/summary and badges from the owner-only /api/badges.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    const currentYear = showYear(now)
    const year = parseInt(new URL(request.url).searchParams.get('year') || currentYear.toString())
    if (isNaN(year) || year < FIRST_RECAP_YEAR || year > currentYear) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    // The Eastern calendar year as explicit instants, ended at `now`: an upcoming Going show is not attended (B-44).
    const { start: yearStart, end: yearEnd } = showYearBounds(year)
    const windowEnd = now < yearEnd ? now : yearEnd

    const shows = await readAll<RecapShowRow>((from, to) => supabase.from('shows')
      .select('id, title, date_time, venue, city, venue_id, show_artists, poster_url', { count: 'exact' })
      .gte('date_time', yearStart.toISOString()).lt('date_time', windowEnd.toISOString())
      .order('date_time').order('id').range(from, to), (row) => row.id)
    const showIds = shows.map((show) => show.id)
    const rsvps = await readShowRsvps(supabase, showIds)
    const byShow = rsvpsByShow(rsvps)
    for (const show of shows) show.rsvps = byShow.get(show.id) ?? []
    const attendedShows = shows.filter((show) => showAttendees(show, now).length > 0)
    const [lineup, overrides, venueRows, members] = await Promise.all([
      readLineups(supabase, attendedShows.map((show) => show.id)),
      readOverrides(supabase, attendedShows.map((show) => show.id)),
      (async () => {
        const venues: RecapVenueRow[] = []
        for (const ids of chunks([...new Set(attendedShows.flatMap((show) => show.venue_id ? [show.venue_id] : []))])) {
          const rows = await readAll<RecapVenueRow>((from, to) => supabase.from('venues')
            .select('id, name, city, image_url', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)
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

    const recap = buildRecap({
      year,
      viewerId: user.id,
      now,
      shows,
      lineup,
      overrides,
      artists: new Map(artistRows.map((row) => [row.id, row])),
      venues: new Map(venueRows.map((row) => [row.id, row])),
      members: members as ReadonlyMap<string, RecapMemberRow>,
    })

    // Fire-and-forget badge evaluation scoped to the recap year (insert-only; never revokes, B-47).
    evaluateAndUnlockBadges(user.id, [year], now, 'recap').catch((err) =>
      console.error('[badges] async eval in recap failed:', err),
    )

    const response = NextResponse.json(recap)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Recap API', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
