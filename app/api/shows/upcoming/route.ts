import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps, type RawRsvpRow } from '@/lib/rsvp-display'

export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Get shows where date_time >= now (using current timestamp)
    const now = new Date()
    const { data: shows, error: showsError } = await supabase
      .from('shows')
      .select(`
        *,
        rsvps(name, status, user_id)
      `)
      .gte('date_time', now.toISOString())
      .order('date_time', { ascending: true })

    if (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json(
        { error: 'Failed to fetch upcoming shows' },
        { status: 500 }
      )
    }

    const rows = shows ?? []
    const profiles = await fetchRsvpMemberIdentities(supabase, rows.flatMap((show) => show.rsvps ?? []))
    const processedShows = rows.map(({ rsvps, ...show }) => ({
      ...show,
      ...summarizeRsvps((rsvps ?? []) as RawRsvpRow[], profiles, user.id),
    }))

    const response = NextResponse.json(processedShows)

    // No caching for upcoming shows to ensure real-time updates
    response.headers.set('Cache-Control', 'private, no-store')

    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
