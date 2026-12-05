import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps } from '@/lib/rsvp-display'
import { ticketStatusByMember } from '@/lib/tickets'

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

    // Community-visible status only (the shared relation holds nothing private).
    const { data: statuses } = await supabase.from('show_ticket_status').select('user_id, status').eq('show_id', show_id)

    const rows = data ?? []
    const profiles = await fetchRsvpMemberIdentities(supabase, rows)
    const { rsvps } = summarizeRsvps(rows, profiles, user.id, ticketStatusByMember(statuses))
    return NextResponse.json(rsvps, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
