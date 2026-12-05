import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { monthBounds, parseMonth } from '@/lib/show-calendar'

/**
 * Every show that starts in one show-time-zone calendar month (Phase 5B). The month view displays each performance
 * independently, so nothing here groups, filters or counts anything but shows. Member data (RSVPs, tickets,
 * expenses) is not part of this read.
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
      .select('*')
      .gte('date_time', start.toISOString())
      .lt('date_time', end.toISOString())
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Failed to fetch shows' }, { status: 500 })
    }

    return NextResponse.json({ month, shows: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
