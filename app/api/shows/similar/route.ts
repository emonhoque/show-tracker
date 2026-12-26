import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { isCalendarDay, shiftDay, venueDay } from '@/lib/show-calendar'

/**
 * The shows that start on one calendar day at their venue, for the duplicate notice in Add Show (FT-0056). Shows are
 * readable by every active member (RLS `shows_select_members`), so this read adds no visibility: it is the member's own
 * session, and the columns are only what the notice names (no notes, ticket links, posters, RSVPs or who added the
 * show). Bounded to one day (read a day wider on both sides, because a day begins at another moment in another zone); nothing here decides what is a duplicate.
 */
export const dynamic = 'force-dynamic'

const MAX_SHOWS = 300

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  try {
    const date = new URL(request.url).searchParams.get('date')
    if (!isCalendarDay(date)) return NextResponse.json({ error: 'Invalid date' }, { status: 400 })

    const { data, error } = await supabase
      .from('shows')
      .select(`id, slug, title, date_time, time_local, venue, city, venue_id, show_artists, venue_place:venues(region, country, time_zone)`)
      .gte('date_time', `${shiftDay(date, -1)}T00:00:00Z`)
      .lt('date_time', `${shiftDay(date, 2)}T00:00:00Z`)
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .limit(MAX_SHOWS)
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load shows' }, { status: 500 })
    }

    // Only what the notice names of each lineup entry: who is billed, and the identity when one is linked.
    const onDay = (data ?? []).filter((show) => venueDay(show.date_time, (show.venue_place as { time_zone?: string | null } | null)?.time_zone) === date)
    const shows = onDay.map(({ venue_place, ...show }) => ({
      ...show,
      time_zone: (venue_place as { time_zone?: string | null } | null)?.time_zone ?? null,
      venue_place: venue_place && { region: (venue_place as { region?: string | null }).region ?? null, country: (venue_place as { country?: string | null }).country ?? null },
      show_artists: (Array.isArray(show.show_artists) ? show.show_artists : []).map((entry: { artist?: unknown; artist_id?: unknown }) => ({
        artist: typeof entry.artist === 'string' ? entry.artist : '',
        artist_id: typeof entry.artist_id === 'string' ? entry.artist_id : null,
      })),
    }))
    return NextResponse.json({ date, shows }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
