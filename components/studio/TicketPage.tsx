'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { TicketPicture } from '@/components/studio/Drawn'
import { useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { StudioShell } from '@/components/studio/StudioShell'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { dayWords, placeOf } from '@/lib/journal/facts'
import type { StubShow } from '@/lib/studio/client'
import { openingProblem } from '@/lib/studio/problems'
import { firstStub } from '@/lib/studio/stub'

/** How far the stub is pulled before the paper gives, and how long the two parts take to come apart. */
const GIVES_AT = 110
const APART_MS = 620

/** The ticket of a show the member went to, still whole. Tearing it is what makes the stub. */
export function TicketPage({ showId }: { showId: string }) {
  const { shelf, problem, again } = useShelf(), { go } = useStudioHost()
  const show = shelf?.studio.shows.find((one) => one.showId === showId), stub = shelf?.studio.stubs.find((one) => one.showId === showId), torn = useRef(false)
  // An address from before the ticket was torn leads to its stub.
  useEffect(() => { if (stub && !torn.current) go({ at: 'stub', id: stub.id }, true) }, [go, stub])
  if (problem) return <StudioShell title="Ticket" from="stubs"><ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} /></StudioShell>
  if (!shelf || (stub && !show)) return <StudioShell title="Ticket" from="stubs"><div role="status" aria-label="Opening the ticket"><Skeleton className="aspect-[2.6] w-full rounded-md" /></div></StudioShell>
  if (!show) return <StudioShell title="Ticket" from="stubs"><ErrorState title="There is no ticket here" description="A ticket is for a show you went to." /></StudioShell>
  return <Whole key={showId} show={show} onTorn={() => { torn.current = true }} />
}

function Whole({ show, onTorn }: { show: StubShow; onTorn: () => void }) {
  const { store, go } = useStudioHost(), { facts, posterUrl, showId } = show, [apart, setApart] = useState(false)
  const document = useMemo(() => firstStub(facts, Boolean(posterUrl)), [facts, posterUrl]), table = useRef<HTMLDivElement>(null)

  function tear() {
    if (apart) return
    setApart(true)
    onTorn()
    navigator.vibrate?.(14)
    const id = crypto.randomUUID()
    store.put({ kind: 'stub', id, revision: 0, createdAt: new Date().toISOString(), showId, facts, posterUrl, document }, true)
    setTimeout(() => go({ at: 'stub', id }, true), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : APART_MS)
  }
  function pull(event: React.PointerEvent) {
    if (apart || event.button !== 0) return
    const here = table.current!, { clientX, clientY, pointerId } = event, hand = event.currentTarget
    hand.setPointerCapture(pointerId)
    const move = (next: PointerEvent) => {
      const far = Math.hypot(next.clientX - clientX, next.clientY - clientY)
      here.style.setProperty('--pull', String(Math.min(1, far / GIVES_AT)))
      if (far >= GIVES_AT) { end(); tear() }
    }
    const end = () => {
      hand.removeEventListener('pointermove', move as EventListener)
      for (const kind of ['pointerup', 'pointercancel']) hand.removeEventListener(kind, end)
      here.style.setProperty('--pull', '0')
    }
    hand.addEventListener('pointermove', move as EventListener)
    for (const kind of ['pointerup', 'pointercancel']) hand.addEventListener(kind, end)
  }
  return (
    <StudioShell title={facts.showName} from="stubs">
      <p className="st-when">{[dayWords(facts.day).full, placeOf(facts)].filter(Boolean).join(', ')}</p>
      <div className="st-table" ref={table} data-apart={apart || undefined}>
        <div className="st-ticket">
          <TicketPicture document={document} facts={facts} posterUrl={posterUrl} part="door" torn={apart} decorative className="st-door" />
          <div className="st-pulled" onPointerDown={pull}><TicketPicture document={document} facts={facts} posterUrl={posterUrl} torn={apart} /></div>
        </div>
      </div>
      <div className="st-tear">
        <Button onClick={tear} disabled={apart}>Tear the ticket</Button>
        <p>Pull the stub, or press the button. The stub is yours to keep.</p>
      </div>
    </StudioShell>
  )
}
