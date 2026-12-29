'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowGuests } from '@/components/ShowGuests'
import { ShowRsvp } from '@/components/ShowRsvp'
import { TicketPriceQuestion } from '@/components/TicketPriceQuestion'
import { TicketQuestion } from '@/components/TicketQuestion'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/state-panel'
import { Spinner } from '@/components/ui/spinner'
import { hasShowStarted } from '@/lib/attendance'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import type { ProfilePlan } from '@/lib/member-profile-read'
import { showPath } from '@/lib/show-share'
import { afterRsvp } from '@/lib/tickets'
import { formatUserTime } from '@/lib/time'
import type { Show } from '@/lib/types'

/**
 * The viewer's own RSVP for a show another member plans to attend. The show page's own control, with its ticket and guest questions
 * (useShowInteractions): the same routes save the same answer. The show is read when the window opens, because a profile never carries
 * the viewer's ticket record.
 */
export function PlanRsvpDialog({ plan, onClose, onAnswer }: { plan: ProfilePlan; onClose: () => void; onAnswer: (mine: ProfilePlan['mine']) => void }) {
  const [show, setShow] = useState<Show | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/shows/${plan.id}`, { signal: abort.signal })
      .then(async (response) => { if (!response.ok) throw new Error('show'); setShow(await response.json() as Show) })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [plan.id, attempt])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>{plan.title}</DialogTitle>
          <DialogDescription>{formatUserTime(plan.date_time, '', plan.venue_time_zone)} · {plan.venue}, {plan.city}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {failed ? (
            <ErrorState title="Could not load this show" onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
          ) : !show ? <div className="member-dialog-wait"><Spinner label="Loading" /></div> : <Answer show={show} onShow={setShow} onAnswer={onAnswer} />}
        </DialogBody>
        <DialogFooter>
          <Button asChild variant="outline"><Link href={showPath(plan)} prefetch={false}>Open show page</Link></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Answer({ show, onShow, onAnswer }: { show: Show; onShow: (show: Show) => void; onAnswer: (mine: ProfilePlan['mine']) => void }) {
  const isPast = hasShowStarted(show.date_time)
  const { loading, userStatus, showQuestion, priceQuestion, closePriceQuestion, guests, guestOffer, showGuestQuestion, answerGuestQuestion, saveGuestQuestion, communityRef, handleRSVP, answerTicketQuestion } = useShowInteractions({
    show, isPast,
    onRSVPUpdate: (status) => { onShow(afterRsvp(show, status)); onAnswer(status) },
    onTicketUpdate: (myTicket) => onShow({ ...show, myTicket }),
    onGuestsUpdate: (myGuests) => onShow({ ...show, myGuests }),
  })
  return (
    <div ref={communityRef} className="show-plan">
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
