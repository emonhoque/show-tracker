'use client'

import { useEffect, useRef } from 'react'
import { ExternalLink, Plus, Ticket, TicketCheck } from 'lucide-react'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowGuests } from '@/components/ShowGuests'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { TicketQuestion } from '@/components/TicketQuestion'
import { ActionButton, Button } from '@/components/ui/button'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import { READ_ONLY_MESSAGE } from '@/lib/offline/mode'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { ticketAction, ticketHolding, ticketStatusLabel, type MyTicket } from '@/lib/tickets'
import type { Show } from '@/lib/types'

/*
 * The member's own strip along the foot of a companion's hero (FT-0172). A companion is for a show the member is Going to,
 * so there is no Going / Maybe / Not going here: the one thing the strip offers is the ticket, one tap from the page.
 * It uses the show card's own ticket pieces (lib/hooks/use-show-interactions.ts): the private ticket status, the
 * one-time ticket and guest questions and the ticket editor. Once the show has started the control is the existing
 * "I went" toggle: confirming attendance is the RSVP, nothing new (DEC-117). A member who opens the page without being
 * Going (a shared link) can still say so, so the page never leaves them stuck.
 */
export function TicketStrip({ show, isPast, ended, readOnly = false, onRsvp, onTicket, onGuests }: {
  show: Show
  /** Whether the show has started, on the page's own minute clock. */
  isPast: boolean
  /** Whether the companion's window has closed: a ticket link is no use after that. */
  ended: boolean
  /** Offline (FT-0275): the member's saved ticket state, with the ticket link but nothing that changes anything. */
  readOnly?: boolean
  onRsvp: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onTicket: (ticket: MyTicket) => void | Promise<void>
  onGuests: (guests: number) => void | Promise<void>
}) {
  const mobile = useIsMobileDevice()
  const editButton = useRef<HTMLButtonElement>(null)
  const {
    loading, userStatus, ticket, showQuestion, guests, showGuestQuestion, answerGuestQuestion, saveGuestQuestion, communityRef,
    handleRSVP, answerTicketQuestion, ticketEditorOpen, setTicketEditorOpen, openTicketEditor,
  } = useShowInteractions({ show, isPast, onRSVPUpdate: onRsvp, onTicketUpdate: onTicket, onGuestsUpdate: onGuests })
  const going = userStatus === 'going'
  // Answering replaces the pressed button: the keyboard goes to the one that takes its place. While it saves, it only ignores presses.
  const answered = useRef(false)
  const answer = () => { if (loading) return; answered.current = true; void handleRSVP('going') }
  useEffect(() => {
    if (!answered.current || !going) return
    answered.current = false
    communityRef.current?.querySelector<HTMLElement>('.companion-tickets-actions :is(a, button)')?.focus({ preventScroll: true })
  }, [going, communityRef])
  const action = going ? ticketAction(show, ticket, { mobile }) : null
  const holding = ticket.status ? ticketHolding(show, ticket) : null

  let info: { title: string; detail: string } | null
  let controls: React.ReactNode
  if (!going && !isPast) {
    info = {
      title: userStatus === 'maybe' ? 'You are marked Maybe' : 'You are not marked Going',
      detail: 'Mark Going to keep your ticket and guests here.',
    }
    controls = <ActionButton type="button" variant="default" className="companion-big-button" data-accent aria-disabled={loading || undefined} onClick={answer}>I’m going</ActionButton>
  } else if (isPast) {
    // V2.1.3: no "Thanks for coming" confirmation block. A member who was marked Going sees only their ticket (while it is of any
    // use) and a no Went button (it only repeated what the page already says); one who was not is asked once, with a compact "I went".
    info = going ? null : { title: 'Were you there?', detail: '' }
    controls = going
      ? (!ended && action ? <TicketLink action={action} /> : null)
      : (
        <ActionButton type="button" variant="outline" className="companion-went" aria-label="I went" aria-pressed={false} aria-disabled={loading || undefined}
          onClick={answer}>I went</ActionButton>
      )
  } else {
    info = {
      title: ticket.status ? ticketStatusLabel[ticket.status] : 'No ticket added yet',
      detail: ticket.status
        ? `Private to you${holding ? ` · ${holding}` : ''}${guests && guests.count > 0 ? ` · +${guests.count} ${guests.count === 1 ? 'guest' : 'guests'}` : ''}`
        : 'Add your ticket so it is one tap away on the day.',
    }
    controls = (
      <>
        {action
          ? <TicketLink action={action} />
          : <ActionButton type="button" variant="default" className="companion-big-button" data-accent onClick={() => openTicketEditor('line')}><Plus aria-hidden="true" />{ticket.status === 'secured' ? 'Add ticket link' : 'Add ticket'}</ActionButton>}
        {(ticket.status || action) && (
          <Button ref={editButton} type="button" variant="outline" className="companion-tickets-edit" onClick={() => openTicketEditor('line')}>
            {ticket.status ? 'Edit' : 'Add ticket status'}<span className="sr-only"> for {show.title}</span>
          </Button>
        )}
      </>
    )
  }

  if (readOnly) {
    if (!going && !isPast) info = { title: userStatus === 'maybe' ? 'You are marked Maybe' : 'You are not marked Going', detail: READ_ONLY_MESSAGE }
    else if (!ticket.status && !isPast) info = { title: 'No ticket added yet', detail: READ_ONLY_MESSAGE }
    else if (isPast) info = null
    controls = going && !ended && action ? <TicketLink action={action} /> : null
  }

  // A cancelled show asks for nothing (FT-0293): the member's ticket stays there to be looked up, for a refund for example.
  if (show.lifecycle_status === 'cancelled') {
    info = ticket.status ? { title: ticketStatusLabel[ticket.status], detail: `Private to you${holding ? ` · ${holding}` : ''}` } : null
    controls = action ? <TicketLink action={action} /> : null
  }

  // Nothing to say and nothing to press: no empty strip under the header.
  if (!info && !controls) return null

  const Icon = ticket.status === 'secured' && going && !isPast ? TicketCheck : Ticket
  return (
    <div className="companion-tickets" ref={communityRef}>
      <div className="companion-tickets-bar" data-bare={info ? undefined : ''}>
        {info && (
          <div className="companion-tickets-info">
            <span className="companion-tickets-icon"><Icon aria-hidden="true" /></span>
            <div className="min-w-0">
              <p className="companion-tickets-title">{info.title}</p>
              {info.detail && <p className="companion-tickets-detail">{info.detail}</p>}
            </div>
          </div>
        )}
        {controls && <div className="companion-tickets-actions">{controls}</div>}
      </div>
      {!readOnly && going && !isPast && show.lifecycle_status !== 'cancelled' && (showQuestion || showGuestQuestion || (guests && !showGuestQuestion)) && (
        <div className="companion-tickets-extra" aria-live="polite">
          {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
          {showGuestQuestion && <GuestQuestion onAnswer={answerGuestQuestion} onSave={saveGuestQuestion} />}
          {guests && !showGuestQuestion && !showQuestion && <ShowGuests title={show.title} {...guests} />}
        </div>
      )}
      {!readOnly && !isPast && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={() => editButton.current} onSaved={async (saved) => { await onTicket(saved) }} />
      )}
    </div>
  )
}

function TicketLink({ action }: { action: NonNullable<ReturnType<typeof ticketAction>> }) {
  return (
    <Button asChild className="companion-big-button" data-accent={action.kind === 'access' ? '' : undefined} variant={action.kind === 'access' ? 'default' : 'outline'}>
      <a href={action.href} target="_blank" rel="noopener noreferrer">
        <ExternalLink aria-hidden="true" />{action.label}<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </Button>
  )
}
