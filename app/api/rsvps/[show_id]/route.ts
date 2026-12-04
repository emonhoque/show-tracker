import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps } from '@/lib/rsvp-display'

export async function GET(
  _request: NextRequest,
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

    const rows = data ?? []
    const profiles = await fetchRsvpMemberIdentities(supabase, rows)
    const { rsvps } = summarizeRsvps(rows, profiles, user.id)
    return NextResponse.json(rsvps, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
