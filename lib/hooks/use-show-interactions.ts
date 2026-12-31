'use client'

// The member's own interactions with one show (RSVP, the Phase 4A ticket question and editor, copy and duplicate),
// shared by every surface that presents a show: the Shows list card, the dedicated show page and the series
// page. The behaviour was moved out of components/ShowCard.tsx unchanged (Phase 5 extraction, DEC-130); nothing
// here is specific to one layout. Identity always comes from the session on the server; this hook only calls the
// existing routes.

import { useEffect, useRef, useState } from 'react'
import { useFeature } from '@/components/features/FeatureVisibility'
import { useToast } from '@/components/ui/toast'
import { useCopy } from '@/lib/hooks/use-copy'
import { announceCompanionChange } from '@/lib/companion/navigation'
import { saveMyGuests } from '@/lib/show-client'
import { canEditGuests } from '@/lib/show-guests'
import { formatLineupAsText, formatShowAsText, showUrl } from '@/lib/show-share'
import { readTicketPriceQuestion, type TicketPriceQuestion } from '@/lib/ticket-price'
import { noTicket, type MyTicket } from '@/lib/tickets'
import type { Show } from '@/lib/types'
import type { TicketAnswer } from '@/components/TicketQuestion'
import type { GuestControl } from '@/components/ShowGuests'
import { fetchNew } from '@/lib/create-once'

type RsvpChoice = 'going' | 'maybe' | 'not_going' | null

export interface ShowInteractionOptions {
  show: Show
  isPast: boolean
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  /** Called with the member's stored ticket record after the question or the editor saves it. */
  onTicketUpdate?: (ticket: MyTicket) => void | Promise<void>
  /** Called with the member's stored guest count (FT-0315, 0 for none) after it is saved. Without it a screen offers no guest control. */
  onGuestsUpdate?: (guests: number) => void | Promise<void>
  onDuplicate?: (show: Show) => void
}

export function useShowInteractions({ show, isPast: started, onRSVPUpdate, onTicketUpdate, onGuestsUpdate, onDuplicate }: ShowInteractionOptions) {
  const [loading, setLoading] = useState(false)
  // Opened only by selecting Going in this session (never because a Going RSVP already exists) and only while
  // the member's question is still unresolved. Resolution is stored by the server, not here.
  const [questionOpen, setQuestionOpen] = useState(false)
  // Nothing asks about guests (FT-0315, DEC-1036). Selecting Going in this session only makes a card offer its quiet guest control, which
  // it otherwise shows for a saved count alone; the ticket question comes before it.
  const [guestOffer, setGuestOffer] = useState(false)
  // "What did your ticket cost?" (FT-0062): opened by securing the ticket in this session, by the question or in the editor, for a member who
  // shows Spending. Nobody else is asked anything after the ticket question.
  const spending = useFeature('spending')
  const [priceQuestion, setPriceQuestion] = useState<TicketPriceQuestion | null>(null)
  const [ticketEditorOpen, setTicketEditorOpen] = useState(false)
  // Duplicate adds a second show for everyone, so it asks first (FT-0370). A failure stays in the question, to try again.
  const [duplicateOpen, setDuplicateOpen] = useState(false)
  const [duplicateError, setDuplicateError] = useState<string | undefined>()
  /** Set at once on the first press, so a second press before the screen updates cannot add a second copy. */
  const duplicateInFlight = useRef(false)
  const ticketOpener = useRef<'line' | 'menu'>('menu')
  /** A question was just answered, so its pressed button is about to go. */
  const refocus = useRef(false)
  // The element that holds the RSVP controls: focus returns to its Going button after an answer.
  const communityRef = useRef<HTMLDivElement>(null)
  const { showToast } = useToast()
  const copy = useCopy()

  // A postponed show is still to come, whatever its old date. A cancelled one asks nothing any more.
  const isPast = started && show.lifecycle_status !== 'postponed'
  const cancelled = show.lifecycle_status === 'cancelled'
  const guestsOpen = !cancelled && (show.lifecycle_status === 'postponed' || canEditGuests(show.date_time))
  const userStatus = show.myStatus ?? null
  // A question belongs to the Going it followed: once that answer is gone, by whatever way, neither comes back with a later one.
  const [lastStatus, setLastStatus] = useState(userStatus)
  if (lastStatus !== userStatus) {
    setLastStatus(userStatus)
    if (lastStatus === 'going') { setQuestionOpen(false); setPriceQuestion(null); setGuestOffer(false) }
  }
  const ticket = show.myTicket ?? noTicket
  const showQuestion = questionOpen && !ticket.questionResolved && userStatus === 'going' && !isPast && !cancelled
  // The member's own guest count and its control: while Going, until 24 hours after the start (the database rule).
  const guests: GuestControl | undefined = onGuestsUpdate && guestsOpen ? {
    count: show.myGuests ?? 0,
    onChange: async (count) => { await onGuestsUpdate(await saveMyGuests(show.id, count)) },
  } : undefined
  const showPriceQuestion = priceQuestion !== null && spending && !showQuestion && !isPast

  const handleCopyShowInfo = () => { void copy(formatShowAsText(show, window.location.origin), 'Show info') }
  const handleCopyLineup = () => {
    const text = formatLineupAsText(show)
    if (text) void copy(text, 'Lineup')
  }
  const handleCopyLink = () => { void copy(showUrl(window.location.origin, show), 'Link') }

  const requestDuplicate = () => {
    setDuplicateError(undefined)
    setDuplicateOpen(true)
  }
  const handleDuplicate = async () => {
    if (!onDuplicate || duplicateInFlight.current) return
    duplicateInFlight.current = true
    setLoading(true)
    setDuplicateError(undefined)
    try {
      const response = await fetchNew(`/api/shows/${show.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        setDuplicateError(error.error || 'Could not duplicate the show')
        return
      }
      const copied = await response.json()
      setDuplicateOpen(false)
      onDuplicate(copied)
    } catch (error) {
      console.error('Error duplicating show:', error)
      setDuplicateError('Could not duplicate the show. Check your connection and try again.')
    } finally {
      duplicateInFlight.current = false
      setLoading(false)
    }
  }

  const handleRSVP = async (status: RsvpChoice) => {
    if (loading) return
    setLoading(true)
    try {
      if (status) {
        // Add or update RSVP: identity comes from the session server-side
        const response = await fetch('/api/rsvp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ show_id: show.id, status }),
        })
        if (!response.ok) {
          const error = await response.json()
          showToast({ title: 'RSVP failed', description: error.error || 'Could not save RSVP', type: 'error', duration: 4000 })
          return
        }
      } else {
        // Remove RSVP completely
        const response = await fetch('/api/rsvp/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ show_id: show.id }),
        })
        if (!response.ok) {
          const error = await response.json()
          showToast({ title: 'RSVP failed', description: error.error || 'Could not remove RSVP', type: 'error', duration: 4000 })
          return
        }
      }

      // The RSVP is saved. It decides whether the show's companion is in the navigation (Going only, DEC-624): every screen's
      // save passes through here, so the entry appears or disappears at once, without a reload.
      announceCompanionChange()
      // The ticket question is a separate, optional step that never blocks or undoes it.
      // Confirming the answer they already have asks nothing more.
      const chosen = status === 'going' && userStatus !== 'going'
      setQuestionOpen(chosen && !isPast && !ticket.questionResolved)
      setGuestOffer(chosen && !isPast)

      // Update RSVPs after successful API call
      await onRSVPUpdate?.(status)
    } catch (error) {
      console.error('Error saving RSVP:', error)
      showToast({ title: 'RSVP failed', description: 'Could not save RSVP', type: 'error', duration: 4000 })
    } finally {
      setLoading(false)
    }
  }

  /** The same answer once more, for the new day of a show that was moved. Its question then goes, and focus returns to the answer. */
  const confirmAnswer = async () => {
    await handleRSVP(userStatus)
    const scope = communityRef.current
    if (scope && !scope.querySelector('[data-slot="reconfirm"]')) scope.querySelector<HTMLElement>(`[data-status="${userStatus}"]`)?.focus()
  }

  // Stores the answer. Throws on failure so the question stays open and offers a retry; the RSVP is unaffected.
  const answerTicketQuestion = async (answer: TicketAnswer) => {
    // Read beside the save, so the price question follows without a wait. It never throws: without an answer the price is not asked.
    const reading = answer === 'yes' && spending ? readTicketPriceQuestion(show.id) : null
    const response = await fetch(`/api/shows/${show.id}/ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer }),
    })
    if (!response.ok) throw new Error('ticket answer failed')
    const data = await response.json() as { ticket: MyTicket }
    const price = await reading
    refocus.current = true
    setQuestionOpen(false)
    if (price) setPriceQuestion(price)
    await onTicketUpdate?.(data.ticket)
  }

  // The editor saved the ticket: secured only now means that there is a price to ask for (a ticket bought after the RSVP).
  const ticketEdited = async (saved: MyTicket) => {
    const asks = saved.status === 'secured' && ticket.status !== 'secured' && spending
    if (saved.status !== 'secured') setPriceQuestion(null)
    if (asks) {
      void readTicketPriceQuestion(show.id).then((price) => { if (price) setPriceQuestion(price) })
    }
    await onTicketUpdate?.(saved)
  }

  // Answered or skipped. Nothing remembers a skip: the review after the show asks once more when no ticket was entered by then.
  const closePriceQuestion = () => {
    refocus.current = true
    setPriceQuestion(null)
  }

  // The pressed button is gone with its question. Once the screen without it is drawn, focus goes to the price when that opened next,
  // otherwise back to the Going control.
  useEffect(() => {
    if (!refocus.current || showQuestion) return
    refocus.current = false
    const scope = communityRef.current
    const next = showPriceQuestion ? scope?.querySelector<HTMLElement>('[data-slot="ticket-price"] input') : null
    ;(next ?? scope?.querySelector<HTMLElement>('[data-status="going"]'))?.focus()
  }, [showQuestion, showPriceQuestion])

  const openTicketEditor = (opener: 'line' | 'menu') => {
    ticketOpener.current = opener
    setTicketEditorOpen(true)
  }

  // The opener is the status line or an item of the actions menu (closed, so not focusable): return to the
  // status line while it exists, otherwise to the menu button that opened the item. The card renders the menu in two
  // places and CSS shows one per width (MAINT-07.4), so pick the trigger that is rendered.
  const restoreTicketFocus = () => {
    const scope = communityRef.current?.closest('article') ?? communityRef.current?.closest('main')
    const line = ticketOpener.current === 'line' ? scope?.querySelector<HTMLElement>('.show-ticket-status') : null
    const triggers = [...(scope?.querySelectorAll<HTMLElement>('button[aria-label^="More options for"]') ?? [])]
    return line ?? triggers.find((trigger) => trigger.getClientRects().length > 0) ?? triggers[0] ?? null
  }

  return {
    loading, userStatus, ticket, showQuestion,
    priceQuestion: showPriceQuestion ? priceQuestion : null, closePriceQuestion, ticketEdited,
    guests, guestOffer: guestOffer && !showQuestion,
    communityRef,
    handleRSVP, confirmAnswer, answerTicketQuestion, handleCopyShowInfo, handleCopyLineup, handleCopyLink,
    duplicate: { open: duplicateOpen, onOpenChange: setDuplicateOpen, request: requestDuplicate, onConfirm: handleDuplicate, error: duplicateError },
    ticketEditorOpen, setTicketEditorOpen, openTicketEditor, restoreTicketFocus,
  }
}
