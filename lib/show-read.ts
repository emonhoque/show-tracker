import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { summarizeRsvps } from '@/lib/rsvp-display'
import { SERIES_EMBED } from '@/lib/series'
import { readAttendanceMembers, readAttendanceReviewShows, readShowRsvps, rsvpsByShow, type StatisticsRsvp } from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { myTicketFrom, ticketStatusByMember, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { RSVPSummary, Show } from '@/lib/types'

// The one place a show is read together with the signed-in member's own data: RSVPs, the community ticket
// indicators, and the member's private ticket record. Used by the upcoming list and the dedicated show page,
// always through the member's own session client, so RLS decides what is visible (never the service role).

/** A `shows` select that carries everything the card needs. */
export const SHOW_WITH_MEMBER_DATA = `*, ${SERIES_EMBED}, ${TICKET_EMBEDS}`

type Row = Record<string, unknown> & {
  id: string
  date_time: string
  show_ticket_status?: TicketStatusRow[] | null
  show_ticket_private?: TicketPrivateRow[] | null
}

export type ShowWithMemberData = Show & { rsvps: RSVPSummary }

/** Shapes rows read with SHOW_WITH_MEMBER_DATA (the private embed filtered to the viewer by the caller). */
export async function shapeShows(supabase: SupabaseClient, rows: Row[], viewerId: string, projectedRsvps?: StatisticsRsvp[]): Promise<ShowWithMemberData[]> {
  const rsvps = projectedRsvps ?? await readShowRsvps(supabase, rows.map((show) => show.id))
  const byShow = rsvpsByShow(rsvps)
  const now = new Date()
  const eligible = rows.filter((show) => isAttended(show.date_time,
    byShow.get(show.id)?.find((rsvp) => rsvp.user_id === viewerId)?.status ?? null, now))
  const [profiles, reviewShows] = await Promise.all([
    readAttendanceMembers(supabase, rsvps),
    readAttendanceReviewShows(supabase, eligible.map((show) => show.id)),
  ])
  return rows.map(({ show_ticket_status, show_ticket_private, ...show }) => ({
    ...show,
    ...summarizeRsvps(byShow.get(show.id) ?? [], profiles, viewerId, ticketStatusByMember(show_ticket_status)),
    myTicket: myTicketFrom(show_ticket_status, show_ticket_private, viewerId),
    ...(reviewShows.has(show.id) ? { artistsSeenReview: true } : {}),
  })) as unknown as ShowWithMemberData[]
}

export type ReadShowResult =
  | { status: 'ok'; show: ShowWithMemberData }
  | { status: 'missing' }
  | { status: 'error' }

export async function readShow(supabase: SupabaseClient, viewerId: string, id: string): Promise<ReadShowResult> {
  const { data, error } = await supabase
    .from('shows')
    .select(SHOW_WITH_MEMBER_DATA)
    // The private relation is owner-only by RLS; the filter states the same intent.
    .eq('show_ticket_private.user_id', viewerId)
    .eq('id', id)
    .maybeSingle()
  if (error) {
    console.error('Database error:', error)
    return { status: 'error' }
  }
  if (!data) return { status: 'missing' }
  try {
    const [show] = await shapeShows(supabase, [data as unknown as Row], viewerId)
    return { status: 'ok', show }
  } catch {
    return { status: 'error' }
  }
}
