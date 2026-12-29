import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { TICKET_LINK_FLAGS, type TicketLinkFlag } from '@/lib/admin-directories'
import type { DiagnosticCheck } from '@/lib/data-diagnostics'
import { readAll } from '@/lib/statistics-read'
import { reviewTicketLinks, ticketLinkNote, type TicketLinkFinding, type TicketLinkShow } from '@/lib/ticket-link-review'

// FT-0239: the ticket links of every live show, reviewed on the administrator's own session. One review serves the count in Data
// Management and the list in Show Management, so the two cannot disagree. Read-only, and no request leaves for a ticketing site.

const COLUMNS = 'id, title, slug, date_time, venue, city, series_id, ticket_url, ticket_provider, lifecycle_status, venues(time_zone)'
/** Examples per check, as public.admin_data_overview returns them. */
const SAMPLES = 10

export interface TicketLinkReview { shows: Map<string, TicketLinkShow>; findings: Map<string, TicketLinkFinding> }

export async function readTicketLinks(db: SupabaseClient, now = new Date()): Promise<TicketLinkReview> {
  // The order says which shows Data Management names first: the ones that come next.
  const shows = await readAll<TicketLinkShow>((from, to) => db.from('shows').select(COLUMNS, { count: 'exact' })
    .is('recycled_at', null).order('date_time').order('id').range(from, to).overrideTypes<TicketLinkShow[], { merge: false }>(), (row) => row.id)
  return { shows: new Map(shows.map((show) => [show.id, show])), findings: reviewTicketLinks(shows, now) }
}

export function idsWithFlag({ findings }: TicketLinkReview, flag: TicketLinkFlag): string[] {
  return [...findings].filter(([, finding]) => finding.flag === flag).map(([id]) => id)
}

export function ticketLinkChecks(review: TicketLinkReview): Record<TicketLinkFlag, DiagnosticCheck> {
  return Object.fromEntries(TICKET_LINK_FLAGS.map((flag) => {
    const ids = idsWithFlag(review, flag)
    const samples = ids.slice(0, SAMPLES).map((id) => {
      const show = review.shows.get(id)!
      return { id, slug: show.slug, title: show.title, date_time: show.date_time, venue: show.venue, city: show.city, link: ticketLinkNote(show, review.findings.get(id)!) }
    })
    return [flag, { count: ids.length, samples }]
  })) as Record<TicketLinkFlag, DiagnosticCheck>
}
