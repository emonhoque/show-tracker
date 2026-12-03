import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchProfileDisplayNames, rsvpDisplayName } from '@/lib/rsvp-display'
import { RSVPSummary } from '@/lib/types'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ show_id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { show_id } = await params

    // Fetch all RSVPs for this show
    const { data, error } = await supabase
      .from('rsvps')
      .select('name, status, user_id')
      .eq('show_id', show_id)

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Failed to fetch RSVPs' },
        { status: 500 }
      )
    }

    const rows = data || []
    const profileNames = await fetchProfileDisplayNames(supabase, rows)

    // Organize RSVPs by status
    const summary: RSVPSummary = {
      going: [],
      maybe: [],
      not_going: []
    }

    rows.forEach((rsvp) => {
      const name = rsvpDisplayName(rsvp, profileNames)
      if (rsvp.status === 'going') {
        summary.going.push(name)
      } else if (rsvp.status === 'maybe') {
        summary.maybe.push(name)
      } else if (rsvp.status === 'not_going') {
        summary.not_going.push(name)
      }
    })

    return NextResponse.json(summary)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
