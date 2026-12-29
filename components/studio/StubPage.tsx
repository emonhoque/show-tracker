'use client'

import { useEffect, useMemo } from 'react'
import { Ellipsis, ImageDown, Share, Ticket, Trash2 } from 'lucide-react'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { useSaveImage } from '@/components/journal/useSaveImage'
import { SavingProblem, SavingWord } from '@/components/studio/SavingState'
import { TicketPicture } from '@/components/studio/Drawn'
import { loadTicketWith } from '@/components/studio/lettering'
import { StudioLink, useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { StudioShell } from '@/components/studio/StudioShell'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { UNDO_MS } from '@/lib/journal/removing'
import type { KeptStub } from '@/lib/studio/client'
import { saveStub } from '@/lib/studio/image'
import { openingProblem } from '@/lib/studio/problems'
import { posterOf } from '@/lib/studio/requests'
import { ordinal, STUB_NOTE } from '@/lib/studio/stub'

/** One stub: the thing itself, as it was when it was torn, and the note on it, which is kept as it is written. */
export function StubPage({ id }: { id: string }) {
  const { shelf, problem, again } = useShelf(), { store, go } = useStudioHost(), stub = shelf?.studio.stubs.find((one) => one.id === id), whole = shelf && !stub ? store.untornShow(id) : undefined
  // The tear was undone: this page is the ticket again.
  useEffect(() => { if (whole) go({ at: 'ticket', showId: whole }, true) }, [go, whole])
  if (problem) return <StudioShell title="Ticket stub" from="stubs"><ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} /></StudioShell>
  if (!shelf || whole) return <StudioShell title="Ticket stub" from="stubs"><div role="status" aria-label="Opening the stub"><Skeleton className="aspect-[2.2] w-full rounded-md" /></div></StudioShell>
  if (!stub) return <StudioShell title="Ticket stub" from="stubs"><ErrorState title="There is no such stub" description="It may have been deleted on another device." /></StudioShell>
  return <Stub key={id} stub={stub} all={shelf.studio.stubs} />
}

function Stub({ stub, all }: { stub: KeptStub; all: readonly KeptStub[] }) {
  const { store, go } = useStudioHost(), { savingOf } = useShelf(), { showToast } = useToast(), { id, document, facts, posterUrl, showId } = stub, saving = savingOf(id), { making, save } = useSaveImage()
  const same = useMemo(() => (facts.venue ? all.filter((one) => one.facts.venue === facts.venue && one.facts.city === facts.city).reverse() : []), [all, facts]), { hold, ...rail } = useRail(same)
  const write = (note: string) => store.put({ ...stub, document: { ...document, note } })

  const image = (cutOut: boolean) => save(async () => { await loadTicketWith(document, facts); return saveStub({ document, facts, poster: posterUrl && document.design === 'poster' ? await posterOf(posterUrl) : null }, cutOut) })
  function remove() {
    const undo = store.remove(id, UNDO_MS, () => showToast({ title: 'The stub could not be deleted. It is still there.', type: 'error' }))
    showToast({ title: 'Stub deleted', about: id, type: 'info', duration: UNDO_MS - 300, action: { label: 'Undo', onPress: undo } })
    go({ at: 'studio', shown: 'stubs' }, true)
  }
  return (
    <StudioShell title={facts.showName} from="stubs" actions={(
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void image(true)}><ImageDown />Save without background</DropdownMenuItem>
          {showId && <DropdownMenuItem onSelect={() => go({ at: 'show', showId })}><Ticket />Open the show</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 />Delete the stub</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )}>
      <p className="st-when">{[dayWords(facts.day).full, placeOf(facts)].filter(Boolean).join(', ')}</p>
      <div className="st-big"><TicketPicture document={document} facts={facts} posterUrl={posterUrl} /></div>
      <SavingProblem creation={stub} saving={saving} />

      <div className="st-choices">
        <section>
          <h2><label htmlFor="st-note">Written on it</label></h2>
          <Input id="st-note" value={document.note} maxLength={STUB_NOTE} placeholder="Seat, section or a few words" autoComplete="off" onChange={(event) => write(event.target.value)} onBlur={() => store.flush()} />
        </section>
      </div>
      <div className="st-acts"><SavingWord saving={saving} /><Button onClick={() => void image(false)} loading={making}>{!making && <Share aria-hidden="true" />}Save image</Button></div>

      {same.length > 1 && (
        <section className="st-pile">
          <div className="jg-head"><h2>Your stubs from {facts.venue}</h2><RailSteps rail={rail} of={`your stubs from ${facts.venue}`} /></div>
          <ul ref={hold} className="st-line">
            {same.map((one) => <li key={one.id}><StudioLink to={{ at: 'stub', id: one.id }} aria-current={one.id === id ? 'page' : undefined}><TicketPicture {...one} /><small>{ordinal(one.facts.visit || 1)} visit, {dayWords(one.facts.day).long}</small></StudioLink></li>)}
          </ul>
        </section>
      )}
    </StudioShell>
  )
}
