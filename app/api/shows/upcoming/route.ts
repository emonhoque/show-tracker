import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps, type RawRsvpRow } from '@/lib/rsvp-display'
import { myTicketFrom, ticketStatusByMember, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'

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
        rsvps(name, status, user_id),
        ${TICKET_EMBEDS}
      `)
      // The private relation is owner-only by RLS; the filter states the same intent.
      .eq('show_ticket_private.user_id', user.id)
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
    const processedShows = rows.map(({ rsvps, show_ticket_status, show_ticket_private, ...show }) => ({
      ...show,
      ...summarizeRsvps((rsvps ?? []) as RawRsvpRow[], profiles, user.id, ticketStatusByMember(show_ticket_status as TicketStatusRow[])),
      myTicket: myTicketFrom(show_ticket_status as TicketStatusRow[], show_ticket_private as TicketPrivateRow[], user.id),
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
