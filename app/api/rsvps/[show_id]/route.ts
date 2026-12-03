import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchProfileDisplayNames, rsvpDisplayName } from '@/lib/rsvp-display'
import type { RSVPSummary } from '@/lib/types'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ show_id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).show_id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const show_id = parsedId.data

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
