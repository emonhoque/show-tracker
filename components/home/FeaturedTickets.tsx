'use client'

import { ExternalLink } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import type { TicketAction } from '@/lib/tickets'

/** The featured show's Tickets button. The server cannot know the device, so it sends both destinations. */
export function FeaturedTickets({ desktop, mobile }: { desktop: TicketAction; mobile: TicketAction }) {
  const tickets = useIsMobileDevice() ? mobile : desktop
  return (
    <ActionButton asChild>
      <a href={tickets.href} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{tickets.label}</a>
    </ActionButton>
  )
}
