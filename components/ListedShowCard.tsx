'use client'

import { memo } from 'react'
import { ShowCard } from '@/components/ShowCard'
import { showPath } from '@/lib/show-share'
import type { MyTicket } from '@/lib/tickets'
import type { RSVPSummary, Show } from '@/lib/types'

/** What a card on the Shows list can do. The same functions on every render (`useStableActions`), or every card would be drawn again. */
export type ListedShowActions = {
  edit: (show: Show) => void
  remove: (show: Show) => void
  changeStatus: (show: Show) => void
  updateRsvp: (showId: string, status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  updateTicket: (showId: string, ticket: MyTicket) => void | Promise<void>
  updateGuests: (showId: string, guests: number) => void | Promise<void>
  duplicated: (show: Show) => void
  addMerch: (show: Show) => void
}

/** One show of the Shows list. It is drawn again only when this show, its answers or the way the list is shown changes. */
export const ListedShowCard = memo(function ListedShowCard({ show, rsvps, isPast, isAdmin, mayRecycle, compact, inSeries, wide, actions }: {
  show: Show
  rsvps: RSVPSummary
  isPast: boolean
  isAdmin: boolean
  mayRecycle: boolean
  compact: boolean
  /** Inside a tour or festival's group, which names it and can stand under another month. */
  inSeries: boolean
  wide: boolean
  actions: ListedShowActions
}) {
  return (
    <ShowCard show={show} isPast={isPast} rsvps={rsvps} isAdmin={isAdmin} mayRecycle={mayRecycle}
      onEdit={actions.edit}
      onDelete={() => actions.remove(show)}
      onChangeStatus={actions.changeStatus}
      onRSVPUpdate={(status) => actions.updateRsvp(show.id, status)}
      onTicketUpdate={(ticket) => actions.updateTicket(show.id, ticket)}
      onGuestsUpdate={(guests) => actions.updateGuests(show.id, guests)}
      onDuplicate={actions.duplicated}
      onAddMerch={isPast ? actions.addMerch : undefined}
      compact={compact}
      detailHref={showPath(show)}
      // Under the list's month heading (h2); a date inside a tour or festival card stands under that card's title (h3).
      headingLevel={inSeries ? 'h4' : 'h3'}
      hideSeries={inSeries}
      dateColumn={inSeries ? 'month' : 'day'}
      menuPlace={wide ? 'row' : 'top'}
    />
  )
})
