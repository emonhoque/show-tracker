import { Pencil, Ticket, TicketCheck } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { ticketHolding, ticketStatusLabel, type MyTicket } from '@/lib/tickets'
import type { Show } from '@/lib/types'

/**
 * The member's own, private ticket status on a show card (Phase 4A): a compact editable line, present only once
 * a status is set, so a card without one gains nothing. It names the status and, privately, where the ticket is
 * ("Ticketmaster", "Email"). It is visually and textually distinct from the community indicator, which shows
 * the status alone.
 */
export function TicketStatusLine({ show, ticket, onEdit }: {
  show: Pick<Show, 'title' | 'ticket_provider'>
  ticket: MyTicket
  onEdit: () => void
}) {
  if (!ticket.status) return null
  const holding = ticketHolding(show, ticket)
  const Icon = ticket.status === 'secured' ? TicketCheck : Ticket
  const text = `Your ticket: ${ticket.status === 'secured' ? 'secured' : 'not yet secured'}${holding ? ` (${holding})` : ''}`
  return (
    <ActionButton type="button" variant="ghost" className="show-ticket-status" data-status={ticket.status}
      aria-label={`${ticketStatusLabel[ticket.status]}${holding ? `, ${holding}` : ''}. Edit your ticket for ${show.title}`}
      onClick={onEdit}>
      <Icon aria-hidden="true" />
      <span className="show-ticket-status-text">{text}</span>
      <Pencil aria-hidden="true" className="show-ticket-status-edit" />
    </ActionButton>
  )
}
