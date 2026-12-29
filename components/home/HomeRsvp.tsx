'use client'

import { startTransition, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowGuests } from '@/components/ShowGuests'
import { ShowRsvp } from '@/components/ShowRsvp'
import { TicketPriceQuestion } from '@/components/TicketPriceQuestion'
import { TicketQuestion } from '@/components/TicketQuestion'
import { hasShowStarted } from '@/lib/attendance'
import type { PlanDay } from '@/lib/dashboard/types'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { afterRsvp } from '@/lib/tickets'
import type { Show } from '@/lib/types'
import { useFocusReturn } from './useFocusReturn'
import '@/app/shows/shows.css'

/**
 * The show page's own RSVP control on Home, with its ticket and guest questions. Home is read again once the answer is saved and the
 * questions that follow it are dealt with, because the answer can change the whole page: a community show becomes the next show.
 */
export function HomeRsvp({ day, now }: { day: PlanDay; now: Date }) {
  const router = useRouter()
  const [show, setShow] = useState<Show>(() => ({
    id: day.id, slug: day.slug, title: day.title, date_time: day.startsAt, time_local: day.time ?? '', venue: day.venue, city: day.city,
    created_at: '', myStatus: day.status, myTicket: day.myTicket, myGuests: 0,
  }))
  const unread = useRef(false)
  const isPast = hasShowStarted(show.date_time, now)
  const { loading, userStatus, showQuestion, priceQuestion, closePriceQuestion, guests, guestOffer, showGuestQuestion, answerGuestQuestion, saveGuestQuestion, communityRef, handleRSVP, answerTicketQuestion } = useShowInteractions({
    show, isPast,
    onRSVPUpdate: (status) => { setShow((current) => afterRsvp(current, status)); unread.current = true },
    onTicketUpdate: (myTicket) => setShow((current) => ({ ...current, myTicket })),
    onGuestsUpdate: (myGuests) => setShow((current) => ({ ...current, myGuests })),
  })
  useFocusReturn(communityRef)
  const settled = !loading && !showQuestion && !priceQuestion && !showGuestQuestion

  useEffect(() => {
    if (!settled || !unread.current) return
    unread.current = false
    startTransition(() => router.refresh())
  }, [settled, show, router])

  return (
    <div ref={communityRef} className="show-plan home-rsvp">
      <ShowRsvp title={show.title} isPast={isPast} status={userStatus} loading={loading} onChange={(status) => void handleRSVP(status)}>
        {(showQuestion || priceQuestion || showGuestQuestion) && (
          <div className="show-ticket" aria-live="polite">
            {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
            {priceQuestion && <TicketPriceQuestion key={priceQuestion.endpoint} question={priceQuestion} onClose={closePriceQuestion} />}
            {showGuestQuestion && <GuestQuestion onAnswer={answerGuestQuestion} onSave={saveGuestQuestion} />}
          </div>
        )}
        {guestOffer && guests && userStatus === 'going' && <ShowGuests title={show.title} {...guests} />}
      </ShowRsvp>
    </div>
  )
}
