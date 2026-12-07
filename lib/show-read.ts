import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchRsvpMemberIdentities, summarizeRsvps, type RawRsvpRow } from '@/lib/rsvp-display'
import { SERIES_EMBED } from '@/lib/series'
import { myTicketFrom, ticketStatusByMember, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { RSVPSummary, Show } from '@/lib/types'

// The one place a show is read together with the signed-in member's own data: RSVPs, the community ticket
// indicators, and the member's private ticket record. Used by the upcoming list and the dedicated show page,
// always through the member's own session client, so RLS decides what is visible (never the service role).

/** A `shows` select that carries everything the card needs. */
export const SHOW_WITH_MEMBER_DATA = `*, ${SERIES_EMBED}, rsvps(name, status, user_id), ${TICKET_EMBEDS}`
/** Artist statistics load complete RSVPs separately, avoiding the capped embedded copy. */
export const SHOW_WITH_TICKET_DATA = `*, ${SERIES_EMBED}, ${TICKET_EMBEDS}`

type Row = Record<string, unknown> & {
  rsvps?: RawRsvpRow[] | null
  show_ticket_status?: TicketStatusRow[] | null
  show_ticket_private?: TicketPrivateRow[] | null
}

export type ShowWithMemberData = Show & { rsvps: RSVPSummary }

/** Shapes rows read with SHOW_WITH_MEMBER_DATA (the private embed filtered to the viewer by the caller). */
export async function shapeShows(supabase: SupabaseClient, rows: Row[], viewerId: string, memberProfiles?: Awaited<ReturnType<typeof fetchRsvpMemberIdentities>>): Promise<ShowWithMemberData[]> {
  const profiles = memberProfiles ?? await fetchRsvpMemberIdentities(supabase, rows.flatMap((show) => show.rsvps ?? []))
  return rows.map(({ rsvps, show_ticket_status, show_ticket_private, ...show }) => ({
    ...show,
    ...summarizeRsvps(rsvps ?? [], profiles, viewerId, ticketStatusByMember(show_ticket_status)),
    myTicket: myTicketFrom(show_ticket_status, show_ticket_private, viewerId),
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
  const [show] = await shapeShows(supabase, [data as unknown as Row], viewerId)
  return { status: 'ok', show }
}
