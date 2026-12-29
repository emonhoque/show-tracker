import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'

/**
 * The festival's ticket line. One secured ticket among the days the member is Going to satisfies the requirement (a one-day pass is a ticket),
 * and the count still says how many of those days are covered, so an unsecured day is never reported as secured. A day that was postponed or cancelled needs no ticket now.
 */
export function festivalTicketLine(days: readonly { show: { myStatus?: string | null; myTicket?: { status: string | null } | null; lifecycle_status?: LifecycleStatus | null } }[]) {
  const planned = days.filter((day) => day.show.myStatus === 'going' && goesAhead(day.show))
  if (planned.length === 0) return null
  const secured = planned.filter((day) => day.show.myTicket?.status === 'secured').length
  if (secured === planned.length) return { done: true, label: planned.length === 1 ? 'Ticket secured' : `Tickets secured for all ${planned.length} days` }
  return { done: secured > 0, label: `Tickets secured for ${secured} of ${planned.length} days` }
}
