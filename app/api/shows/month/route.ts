import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { VENUE_PLACE_EMBED } from '@/lib/place-label'
import { monthBounds, parseMonth } from '@/lib/show-calendar'
import { idChunks, logStatisticsError, readAll } from '@/lib/statistics-read'

/**
 * Every show that starts in one show-time-zone calendar month (Phase 5B). The month view displays each performance
 * independently, so nothing here groups, filters or counts anything but shows. The only member data is the
 * signed-in member's own RSVP (`myStatus`, FT-0307), read by their own `user_id` through the session client; other
 * members' responses, tickets and expenses are not part of this read. A failed RSVP read leaves the shows unmarked.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const month = new URL(request.url).searchParams.get('month')
    if (!parseMonth(month)) return NextResponse.json({ error: 'Invalid month' }, { status: 400 })
    const { start, end } = monthBounds(month!)

    const { data, error } = await supabase
      .from('shows')
      .select(`*, ${VENUE_PLACE_EMBED}`)
      .gte('date_time', start.toISOString())
      .lt('date_time', end.toISOString())
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load shows' }, { status: 500 })
    }

    const shows = data ?? []
    const mine = new Map<string, string>()
    try {
      for (const ids of idChunks(shows.map((show) => show.id as string))) {
        const rows = await readAll<{ show_id: string; status: string }>((from, to) => supabase.from('rsvps')
          .select('show_id, status', { count: 'exact' }).eq('user_id', user.id).in('show_id', ids).order('show_id').range(from, to), (row) => row.show_id)
        for (const row of rows) mine.set(row.show_id, row.status)
      }
    } catch (rsvpError) {
      logStatisticsError('calendar RSVPs', rsvpError)
      mine.clear()
    }

    return NextResponse.json({ month, shows: shows.map((show) => ({ ...show, myStatus: mine.get(show.id as string) ?? null })) }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
