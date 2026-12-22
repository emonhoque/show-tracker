import { NextRequest, NextResponse } from 'next/server'
import { fromZonedTime } from 'date-fns-tz'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { VENUE_PLACE_EMBED } from '@/lib/place-label'
import { SHOW_TIME_ZONE, isCalendarDay } from '@/lib/show-calendar'

/**
 * The shows that start on one show-time-zone calendar day, for the duplicate notice in Add Show (FT-0056). Shows are
 * readable by every active member (RLS `shows_select_members`), so this read adds no visibility: it is the member's own
 * session, and the columns are only what the notice names (no notes, ticket links, posters, RSVPs or who added the
 * show). Bounded to one day; nothing here decides what is a duplicate.
 */
export const dynamic = 'force-dynamic'

const MAX_SHOWS = 100

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const date = new URL(request.url).searchParams.get('date')
    if (!isCalendarDay(date)) return NextResponse.json({ error: 'Invalid date' }, { status: 400 })
    const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1))
    const start = fromZonedTime(`${date}T00:00:00`, SHOW_TIME_ZONE)
    const end = fromZonedTime(`${next.toISOString().slice(0, 10)}T00:00:00`, SHOW_TIME_ZONE)

    const { data, error } = await supabase
      .from('shows')
      .select(`id, slug, title, date_time, time_local, venue, city, venue_id, show_artists, ${VENUE_PLACE_EMBED}`)
      .gte('date_time', start.toISOString())
      .lt('date_time', end.toISOString())
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .limit(MAX_SHOWS)
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load shows' }, { status: 500 })
    }

    // Only what the notice names of each lineup entry: who is billed, and the identity when one is linked.
    const shows = (data ?? []).map((show) => ({
      ...show,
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
}
