'use client'

import { ExternalLink, Map as MapIcon, Navigation } from 'lucide-react'
import { ShowRsvp } from '@/components/ShowRsvp'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowGuests } from '@/components/ShowGuests'
import { TicketQuestion } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { Button } from '@/components/ui/button'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { appleMapsUrl, mapsSearchUrl } from '@/lib/maps'
import { ticketAction, type MyTicket } from '@/lib/tickets'
import type { Show } from '@/lib/types'

/*
 * The member's own plan for one show inside a companion (FT-0172): the same RSVP control, one-time ticket question, private
 * ticket line and ticket editor as the show card (lib/hooks/use-show-interactions.ts), plus the ticket button. Once the show
 * has started the RSVP control is the existing "I went" toggle: confirming attendance is the RSVP, nothing new (DEC-117).
 */
export function CompanionPlan({ show, isPast, onRsvp, onTicket, onGuests }: {
  show: Show
  /** Whether the show has started, on the page's own minute clock, so the heading and the control always agree. */
  isPast: boolean
  onRsvp: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onTicket: (ticket: MyTicket) => void | Promise<void>
  /** Called with the member's saved guest count (FT-0315) so the page keeps it. */
  onGuests: (guests: number) => void | Promise<void>
}) {
  const mobile = useIsMobileDevice()
  const {
    loading, userStatus, ticket, showQuestion, guests, showGuestQuestion, answerGuestQuestion, saveGuestQuestion, communityRef, handleRSVP, answerTicketQuestion,
    ticketEditorOpen, setTicketEditorOpen, openTicketEditor, restoreTicketFocus,
  } = useShowInteractions({ show, isPast, onRSVPUpdate: onRsvp, onTicketUpdate: onTicket, onGuestsUpdate: onGuests })
  const action = userStatus && userStatus !== 'not_going' ? ticketAction(show, ticket, { mobile }) : null

  return (
    <div className="grid gap-3" ref={communityRef}>
      <ShowRsvp title={show.title} isPast={isPast} status={userStatus} loading={loading} onChange={(status) => void handleRSVP(status)}>
        {!isPast && (
          <div className="show-ticket" aria-live="polite">
            {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
            {showGuestQuestion && <GuestQuestion onAnswer={answerGuestQuestion} onSave={saveGuestQuestion} />}
            {!showQuestion && <TicketStatusLine show={show} ticket={ticket} onEdit={() => openTicketEditor('line')} />}
          </div>
        )}
        {guests && userStatus === 'going' && !showGuestQuestion && <ShowGuests title={show.title} {...guests} />}
      </ShowRsvp>
      {(action || (!isPast && userStatus && userStatus !== 'not_going' && !ticket.status)) && (
        <div className="flex flex-wrap gap-2">
          {action && (
            <Button asChild variant={action.kind === 'access' ? 'default' : 'outline'}>
              <a href={action.href} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />{action.label}<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
          )}
          {!isPast && userStatus && userStatus !== 'not_going' && !ticket.status && !showQuestion && (
            <Button type="button" variant="ghost" onClick={() => openTicketEditor('line')}>Add your ticket status</Button>
          )}
        </div>
      )}
      {isPast && userStatus !== 'going' && (
        <p className="text-sm text-muted-foreground">Were you there? Mark “I went” and it counts in your history.</p>
      )}
      {!isPast && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={restoreTicketFocus} onSaved={async (saved) => { await onTicket(saved) }} />
      )}
    </div>
  )
}

/**
 * Directions to the venue (FT-0172): its address and one-tap links to Google Maps and Apple Maps, built from the venue's own
 * text. No live transit data and no location access (PL-24 stays a separate feature).
 */
export function GettingThere({ venue, fallback }: {
  venue: { name: string; address: string | null; city: string | null } | null
  /** The show's own venue text, when it is not linked to a venue. */
  fallback: { name: string; city: string | null }
}) {
  const place = venue ?? { name: fallback.name, address: null, city: fallback.city }
  return (
    <div className="grid gap-3">
      <address className="not-italic">
        <span className="block font-semibold">{place.name}</span>
        {place.address && <span className="block text-sm text-muted-foreground">{place.address}</span>}
        {place.city && place.city !== place.address && <span className="block text-sm text-muted-foreground">{place.city}</span>}
      </address>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href={mapsSearchUrl(place)} target="_blank" rel="noopener noreferrer">
            <Navigation aria-hidden="true" />Google Maps<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={appleMapsUrl(place)} target="_blank" rel="noopener noreferrer">
            <MapIcon aria-hidden="true" />Apple Maps<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
      </div>
      {!place.address && <p className="text-sm text-muted-foreground">No street address is saved for this venue, so the maps search by its name.</p>}
    </div>
  )
}
