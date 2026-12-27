import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { VENUE_PLACE_EMBED } from '@/lib/place-label'
import { parseMonth, showDay, showMonthSpan } from '@/lib/show-calendar'

/**
 * Every show dated, at its venue, in one calendar month (Phase 5B). The month view displays each performance
 * independently, so nothing here groups, filters or counts anything but shows. The only member data is the
 * signed-in member's own RSVP (`myStatus`, FT-0307), read by their own `user_id` through the session client; other
 * members' responses, tickets and expenses are not part of this read. A failed RSVP read leaves the shows unmarked.
 */
export const GET = memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const month = new URL(request.url).searchParams.get('month')
    if (!parseMonth(month)) return NextResponse.json({ error: 'Invalid month' }, { status: 400 })
    const { start, end } = showMonthSpan(month!)

    const read = (columns: string) => supabase
      .from('shows')
      .select(columns)
      .gte('date_time', start.toISOString())
      .lt('date_time', end.toISOString())
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
    let { data, error } = await read(`*, ${VENUE_PLACE_EMBED}, zone:venues(time_zone), mine:rsvps(status)`).eq('mine.user_id', user.id)
    if (error) {
      console.error('Month RSVP read failed:', error)
      ;({ data, error } = await read(`*, ${VENUE_PLACE_EMBED}, zone:venues(time_zone)`))
    }
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load shows' }, { status: 500 })
    }

    type Row = Record<string, unknown> & { date_time: string; zone: { time_zone: string | null } | null; mine?: Array<{ status: string }> | null }
    const shows = ((data ?? []) as unknown as Row[]).filter((show) => showDay(show.date_time, show.zone?.time_zone).startsWith(month!))

    return NextResponse.json({ month, shows: shows.map(({ mine, zone, ...show }) => ({ ...show, ...(zone?.time_zone ? { venue_time_zone: zone.time_zone } : {}), myStatus: mine?.[0]?.status ?? null })) }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
