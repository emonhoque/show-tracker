'use client'

import { useMemo, useState } from 'react'
import { Ticket } from 'lucide-react'
import { NightList } from '@/components/journal/Nights'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { TicketPicture } from '@/components/studio/Drawn'
import { ticketHref, ticketNight } from '@/components/studio/MakeDialog'
import { StudioLink, useShelf } from '@/components/studio/StudioHost'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { dayWords } from '@/lib/journal/facts'
import type { KeptStub } from '@/lib/studio/client'
import { openingProblem } from '@/lib/studio/problems'
import { firstStub } from '@/lib/studio/stub'
import { wholeTickets } from '@/lib/studio/wall'

const ORDERS = [{ value: 'year', label: 'By year' }, { value: 'venue', label: 'By venue' }] as const
const AT_ONCE = 12

/** Every stub, by year or by the venue it is from, and above them the tickets that are still whole. */
export function StubList() {
  const { shelf, problem, again } = useShelf(), [order, setOrder] = useState<'year' | 'venue'>('year'), [asking, setAsking] = useState(false)
  const stubs = shelf?.studio.stubs, whole = useMemo(() => (shelf ? wholeTickets(shelf.studio) : []), [shelf]), { hold, ...rail } = useRail(whole)
  const piles = useMemo(() => {
    const all = new Map<string, KeptStub[]>()
    for (const stub of stubs ?? []) { const pile = order === 'year' ? stub.facts.day.slice(0, 4) : stub.facts.venue || 'Somewhere else'; all.set(pile, [...(all.get(pile) ?? []), stub]) }
    return order === 'year' ? [...all] : [...all].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [stubs, order])
  if (problem) return <ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} />
  if (!stubs) return <div className="st-stubs" role="status" aria-label="Opening your ticket stubs">{[0, 1, 2].map((i) => <Skeleton key={i} className="aspect-[2.2] w-full rounded-md" />)}</div>
  if (!stubs.length && !whole.length) return <EmptyState icon={Ticket} title="No ticket stubs yet" description="After your next show, its ticket is here to tear." />
  return (
    <>
      {whole.length > 0 && (
        <section className="st-whole">
          <div className="jg-head"><h2>Not torn yet</h2><RailSteps rail={rail} of="Not torn yet" /></div>
          <ul ref={hold}>
            {whole.slice(0, AT_ONCE).map((show) => (
              <li key={show.showId}><StudioLink to={{ at: 'ticket', showId: show.showId }}>
                <TicketPicture {...show} document={firstStub(show.facts, Boolean(show.posterUrl))} part="whole" />
              </StudioLink></li>
            ))}
          </ul>
          {whole.length > AT_ONCE && <Button variant="outline" onClick={() => setAsking(true)}>All {whole.length} tickets</Button>}
        </section>
      )}
      {stubs.length > 3 && <SegmentedControl options={ORDERS} value={order} onValueChange={setOrder} label="How to sort the stubs" />}
      {piles.map(([name, pile]) => (
        <section key={name} className="st-pile">
          <h2>{name}{order === 'venue' && pile.length > 1 && <small>{pile.length} stubs</small>}</h2>
          <ul className="st-stubs">
            {pile.map((stub) => <li key={stub.id}><StudioLink to={{ at: 'stub', id: stub.id }}><TicketPicture {...stub} />{order === 'venue' && <small>{dayWords(stub.facts.day).long}</small>}</StudioLink></li>)}
          </ul>
        </section>
      ))}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent size="picker">
          <DialogHeader><DialogTitle>Which ticket?</DialogTitle><DialogDescription className="sr-only">The shows you went to that have no stub yet.</DialogDescription></DialogHeader>
          <DialogBody><NightList nights={whole.map(ticketNight)} hrefOf={ticketHref} onChoose={() => setAsking(false)} /></DialogBody>
        </DialogContent>
      </Dialog>
    </>
  )
}
