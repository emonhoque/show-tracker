'use client'

import { useMemo, useState } from 'react'
import { ChevronLeft, NotebookPen } from 'lucide-react'
import { useAvailable } from '@/components/features/FeatureVisibility'
import Link from '@/components/PressLink'
import { JournalLink } from '@/components/journal/JournalHost'
import { NightList, NightPicture, type Night } from '@/components/journal/Nights'
import { TicketPicture } from '@/components/studio/Drawn'
import { NewFestivalSheet } from '@/components/studio/FestivalList'
import { placeHref, StudioLink, useMakeable, useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { dayWords, placeOf } from '@/lib/journal/facts'
import type { StubShow } from '@/lib/studio/client'
import { firstStub } from '@/lib/studio/stub'
import { wholeTickets } from '@/lib/studio/wall'

export const ticketNight = ({ showId, facts, posterUrl }: StubShow): Night => ({ key: showId, showId, facts, posterUrl })
export const ticketHref = ({ showId }: Night) => placeHref({ at: 'ticket', showId: showId! })

/** "New": what can be made, each with a small picture of itself from the member's own shows. */
export function MakeDialog({ onClose }: { onClose: () => void }) {
  const recap = useAvailable('recap')
  const { journal, stubs, festivals } = useStudioHost(), makeable = useMakeable(), { shelf } = useShelf(), [choosing, setChoosing] = useState(false)
  const whole = useMemo(() => (shelf ? wholeTickets(shelf.studio) : []), [shelf]), [first] = whole, newest = shelf?.studio.shows[0]
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size={choosing ? 'picker' : 'form'}>
        <DialogHeader>
          <DialogTitle>{choosing ? 'Which show?' : 'What would you like to make?'}</DialogTitle>
          <DialogDescription className="sr-only">{choosing ? 'The shows you went to that have no stub yet.' : `One of these: ${makeable('a Journal card', 'a ticket stub', 'a dream festival')}.`}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {choosing ? (
            <>
              <Button variant="ghost" className="-ms-3 justify-self-start" onClick={() => setChoosing(false)}><ChevronLeft aria-hidden="true" />Back</Button>
              <NightList nights={whole.map(ticketNight)} hrefOf={ticketHref} onChoose={onClose} />
            </>
          ) : (
            <ul className="st-make">
              {journal && <li><JournalLink to={{ at: 'new' }} onClick={onClose}>
                <span className="st-sample" data-kind="card">{newest ? <NightPicture night={ticketNight(newest)} /> : <NotebookPen aria-hidden="true" />}</span>
                <span><b>Journal card</b><small>Photos and words from a night, on one page</small></span>
              </JournalLink></li>}
              {stubs && <li><button type="button" disabled={!first} onClick={() => setChoosing(true)}>
                <span className="st-sample" data-kind="stub">{(first ?? newest) && <TicketPicture {...(first ?? newest)!} document={firstStub((first ?? newest)!.facts, Boolean((first ?? newest)!.posterUrl))} decorative />}</span>
                <span><b>Ticket stub</b><small>{first ? 'A keepsake from a show you went to' : newest ? 'Every show you went to has its stub' : 'After your next show, its stub can go here'}</small></span>
              </button></li>}
              {festivals && <li><StudioLink to={{ at: 'festival' }} onClick={onClose}>
                <span className="st-sample" data-kind="festival"><NewFestivalSheet decorative /></span>
                <span><b>Dream festival</b><small>Your own lineup, on a poster</small></span>
              </StudioLink></li>}
            </ul>
          )}
          {!choosing && recap && <p className="st-elsewhere">Pictures of your year are made on the <Link href="/profile/recap" onClick={onClose}>Recap page</Link>.</p>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

/** One night that has neither: a card or the stub. */
export function NightDialog({ night, ticket, onClose }: { night: Night; ticket?: StubShow; onClose: () => void }) {
  const { showName, day } = night.facts
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form">
        <DialogHeader><DialogTitle>{showName}</DialogTitle><DialogDescription>{[dayWords(day).long, placeOf(night.facts)].filter(Boolean).join(', ')}</DialogDescription></DialogHeader>
        <DialogBody>
          <ul className="st-make">
            <li><JournalLink to={{ at: 'new', showId: night.showId ?? undefined }} onClick={onClose}>
              <span className="st-sample" data-kind="card"><NightPicture night={night} /></span><span><b>Make a Journal card</b><small>Photos and words, on one page</small></span>
            </JournalLink></li>
            {ticket && <li><StudioLink to={{ at: 'ticket', showId: ticket.showId }} onClick={onClose}>
              <span className="st-sample" data-kind="stub"><TicketPicture {...ticket} document={firstStub(ticket.facts, Boolean(ticket.posterUrl))} decorative /></span><span><b>Tear the ticket</b><small>And keep the stub</small></span>
            </StudioLink></li>}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
