import { Ticket, TicketCheck } from 'lucide-react'
import { communityTicketLabel, type TicketStatus } from '@/lib/tickets'
import { cn } from '@/lib/utils'

/**
 * The community ticket-status mark beside a member's name in the attendance list (Phase 4A, P4A-10). It shows
 * the status only: a green ticket-check for Secured, a neutral ticket for Not yet secured. The two differ by
 * icon as well as colour, and the status is also its accessible name and hover text, so colour is never the
 * only signal. Personal details (provider, access method, question state) are never available to render here.
 */
export function TicketIndicator({ status, className }: { status: TicketStatus; className?: string }) {
  const label = communityTicketLabel[status]
  const Icon = status === 'secured' ? TicketCheck : Ticket
  return (
    <span
      data-slot="ticket-indicator"
      data-status={status}
      role="img"
      aria-label={label}
      title={label}
      className={cn('ticket-indicator', className)}
    >
      <Icon aria-hidden="true" />
    </span>
  )
}
