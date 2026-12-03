import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchProfileDisplayNames, rsvpDisplayName } from '@/lib/rsvp-display'
import { RSVPSummary } from '@/lib/types'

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

    const allRsvps = (shows || []).flatMap((show) => show.rsvps || [])
    const profileNames = await fetchProfileDisplayNames(supabase, allRsvps)

    // Process shows and organize RSVPs
    const processedShows = (shows || []).map(show => {
      const rsvps: RSVPSummary = {
        going: [],
        maybe: [],
        not_going: []
      }
      let myStatus: 'going' | 'maybe' | 'not_going' | null = null

      // Group RSVPs by status
      if (show.rsvps && Array.isArray(show.rsvps)) {
        show.rsvps.forEach((rsvp: { name: string | null; status: 'going' | 'maybe' | 'not_going'; user_id: string | null }) => {
          const name = rsvpDisplayName(rsvp, profileNames)
          if (rsvp.status === 'going') {
            rsvps.going.push(name)
          } else if (rsvp.status === 'maybe') {
            rsvps.maybe.push(name)
          } else if (rsvp.status === 'not_going') {
            rsvps.not_going.push(name)
          }
          if (rsvp.user_id === user.id) {
            myStatus = rsvp.status
          }
        })
      }

      // Remove rsvps from the show object and add processed rsvps
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { rsvps: _rsvps, ...showWithoutRsvps } = show
      return {
        ...showWithoutRsvps,
        rsvps,
        myStatus
      }
    })

    const response = NextResponse.json(processedShows)

    // No caching for upcoming shows to ensure real-time updates
    response.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')

    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
