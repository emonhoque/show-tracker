import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities } from '@/lib/rsvp-display'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import {
  buildRecap,
  FIRST_RECAP_YEAR,
  showAttendees,
  type RecapArtistRow,
  type RecapLineupRow,
  type RecapMemberRow,
  type RecapShowRow,
  type RecapVenueRow,
} from '@/lib/recap-stats'

export type { RecapData } from '@/lib/recap-stats'

// PostgREST `in` filters travel in the URL: 100 ids keep each request well under URL limits.
const CHUNK = 100
const chunks = <T,>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK))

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

    const { data: showData, error: showsError } = await supabase
      .from('shows')
      .select('id, title, date_time, venue, city, venue_id, show_artists, poster_url, rsvps(name, status, user_id)')
      .gte('date_time', yearStart.toISOString())
      .lt('date_time', windowEnd.toISOString())
      .order('date_time', { ascending: true })
    if (showsError) {
      console.error('Recap shows error:', showsError)
      return NextResponse.json({ error: 'Could not load recap data' }, { status: 500 })
    }
    const shows = (showData ?? []) as RecapShowRow[]

    // Only shows with at least one attendee contribute artist and venue figures.
    const attendedShows = shows.filter((show) => showAttendees(show, now).length > 0)
    const attendedIds = attendedShows.map((show) => show.id)
    const venueIds = [...new Set(attendedShows.map((show) => show.venue_id).filter((id): id is string => !!id))]
    const attendeeRows = shows.flatMap((show) => (show.rsvps ?? []).filter((rsvp) => rsvp.status === 'going'))

    const [lineupResults, venueResults, members] = await Promise.all([
      Promise.all(chunks(attendedIds).map((ids) =>
        supabase.from('show_lineup').select('show_id, slot, billed_name, billing, artist_id').in('show_id', ids))),
      Promise.all(chunks(venueIds).map((ids) =>
        supabase.from('venues').select('id, name, city, image_url').in('id', ids))),
      fetchRsvpMemberIdentities(supabase, attendeeRows.map((rsvp) => ({
        name: rsvp.name, user_id: rsvp.user_id, status: rsvp.status as 'going',
      }))),
    ])
    const failed = [...lineupResults, ...venueResults].find((result) => result.error)
    if (failed) {
      console.error('Recap lineup or venue error:', failed.error)
      return NextResponse.json({ error: 'Could not load recap data' }, { status: 500 })
    }
    const lineup = lineupResults.flatMap((result) => (result.data ?? []) as RecapLineupRow[])

    const artistIds = [...new Set(lineup.map((row) => row.artist_id).filter((id): id is string => !!id))]
    const artistResults = await Promise.all(chunks(artistIds).map((ids) =>
      supabase.from('artists').select('id, artist_name, disambiguation, image_url').in('id', ids)))
    const artistFailed = artistResults.find((result) => result.error)
    if (artistFailed) {
      console.error('Recap artist error:', artistFailed.error)
      return NextResponse.json({ error: 'Could not load recap data' }, { status: 500 })
    }

    const recap = buildRecap({
      year,
      viewerId: user.id,
      now,
      shows,
      lineup,
      artists: new Map(artistResults.flatMap((result) => (result.data ?? []) as RecapArtistRow[]).map((row) => [row.id, row])),
      venues: new Map(venueResults.flatMap((result) => (result.data ?? []) as RecapVenueRow[]).map((row) => [row.id, row])),
      members: members as ReadonlyMap<string, RecapMemberRow>,
    })

    // Fire-and-forget badge evaluation scoped to the recap year (insert-only; never revokes, B-47).
    evaluateAndUnlockBadges(user.id, [year], now).catch((err) =>
      console.error('[badges] async eval in recap failed:', err),
    )

    const response = NextResponse.json(recap)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
