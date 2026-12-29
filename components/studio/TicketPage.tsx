'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { DesignPicker } from '@/components/studio/DesignPicker'
import { TicketPicture, usePoster } from '@/components/studio/Drawn'
import { useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { StudioShell } from '@/components/studio/StudioShell'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { dayWords, placeOf } from '@/lib/journal/facts'
import type { StubShow } from '@/lib/studio/client'
import { colorsOf, LOOKS, tornFrom } from '@/lib/studio/draw/stub'
import { openingProblem } from '@/lib/studio/problems'
import { posterOf } from '@/lib/studio/requests'
import { firstStub, STUB_COLORS, STUB_DESIGNS } from '@/lib/studio/stub'

/** How far the stub is pulled before the paper gives, and how long the two parts take to come apart. */
const GIVES_AT = 110
const APART_MS = 620
/** How long a tear can be undone. Then the stub is one for good. */
const UNDO_TEAR_MS = 15_000
const COLOR_NAMES = ['First', 'Second', 'Third', 'Fourth']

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
  const { store, go } = useStudioHost(), { facts, posterUrl, showId } = show, [apart, setApart] = useState(false), tearing = useRef(false)
  const [document, setDocument] = useState(() => store.wholeAs(showId) ?? firstStub(facts, Boolean(posterUrl))), { showToast } = useToast(), table = useRef<HTMLDivElement>(null)
  // The ticket this venue prints comes first, then the others.
  const poster = usePoster(posterUrl, true), samples = useMemo(() => { const { design: own } = firstStub(facts, Boolean(posterUrl)); return [own, ...STUB_DESIGNS.filter((design) => design !== own && (design !== 'poster' || posterUrl))] }, [facts, posterUrl])

  async function tear() {
    if (tearing.current) return
    tearing.current = true
    // The stub is printed for good with what is on it now, so a poster that is still loading is waited for.
    const printed = tornFrom({ document, facts, poster: posterUrl && document.design === 'poster' ? await posterOf(posterUrl) : null })
    setApart(true)
    onTorn()
    navigator.vibrate?.(14)
    const id = crypto.randomUUID()
    store.put({ kind: 'stub', id, revision: 0, createdAt: new Date().toISOString(), showId, facts, posterUrl, document: printed }, true)
    setTimeout(() => {
      go({ at: 'stub', id }, true)
      showToast({ title: 'Ticket torn', about: id, type: 'info', duration: UNDO_TEAR_MS, action: { label: 'Undo', onPress: () => store.untear(id, () => showToast({ title: 'The tear could not be undone. Your stub is still there.', type: 'error' })) } })
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : APART_MS)
  }
  function pull(event: React.PointerEvent) {
    if (tearing.current || event.button !== 0) return
    const here = table.current!, { clientX, clientY, pointerId } = event, hand = event.currentTarget
    hand.setPointerCapture(pointerId)
    const move = (next: PointerEvent) => {
      const far = Math.hypot(next.clientX - clientX, next.clientY - clientY)
      here.style.setProperty('--pull', String(Math.min(1, far / GIVES_AT)))
      if (far >= GIVES_AT) { end(); void tear() }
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
      <fieldset className="st-choices st-before" disabled={apart}>
        <legend className="sr-only">How the ticket looks</legend>
        <DesignPicker title="Design" every="Ticket designs" kind="tickets" designs={samples} chosen={document.design} nameOf={(design) => LOOKS[design].name} onPick={(design) => setDocument({ ...document, design })}>
          {(design) => <TicketPicture document={{ ...document, design }} facts={facts} posterUrl={posterUrl} decorative />}
        </DesignPicker>
        <section>
          <h2 id="st-color">Color</h2>
          <div className="st-colors" role="group" aria-labelledby="st-color">
            {Array.from({ length: STUB_COLORS }, (_, color) => {
              const { paper, ink, accent } = colorsOf({ document: { ...document, color }, facts, poster })
              return <button key={color} type="button" aria-label={`${COLOR_NAMES[color]} set of colors`} aria-pressed={document.color === color} onClick={() => setDocument({ ...document, color })}><i style={{ background: `linear-gradient(135deg, ${paper} 0 58%, ${accent} 58% 80%, ${ink} 80%)` }} /></button>
            })}
          </div>
        </section>
      </fieldset>
      <div className="st-tear">
        <Button onClick={() => void tear()} disabled={apart}>Tear the ticket</Button>
        <p>Or pull the stub off. Once torn, it stays as it is. Only your note on it can change.</p>
      </div>
    </StudioShell>
  )
}
