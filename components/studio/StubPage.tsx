'use client'

import { useMemo, useState } from 'react'
import { Ellipsis, ImageDown, Share, Ticket, Trash2 } from 'lucide-react'
import { SavingProblem, SavingWord } from '@/components/studio/SavingState'
import { TicketPicture, usePoster } from '@/components/studio/Drawn'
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
import { colorsOf, LOOKS } from '@/lib/studio/draw/stub'
import { saveStub } from '@/lib/studio/image'
import { openingProblem } from '@/lib/studio/problems'
import { ordinal, STUB_COLORS, STUB_DESIGNS, STUB_NOTE, type StubDocument } from '@/lib/studio/stub'

const COLOR_NAMES = ['First', 'Second', 'Third', 'Fourth']

/** One stub: the thing itself, and under it the few things that can be changed. A change is kept at once. */
export function StubPage({ id }: { id: string }) {
  const { shelf, problem, again } = useShelf(), stub = shelf?.studio.stubs.find((one) => one.id === id)
  if (problem) return <StudioShell title="Ticket stub" from="stubs"><ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} /></StudioShell>
  if (!shelf) return <StudioShell title="Ticket stub" from="stubs"><div role="status" aria-label="Opening the stub"><Skeleton className="aspect-[2.2] w-full rounded-md" /></div></StudioShell>
  if (!stub) return <StudioShell title="Ticket stub" from="stubs"><ErrorState title="There is no such stub" description="It may have been deleted on another device." /></StudioShell>
  return <Stub key={id} stub={stub} all={shelf.studio.stubs} />
}

function Stub({ stub, all }: { stub: KeptStub; all: readonly KeptStub[] }) {
  const { store, go } = useStudioHost(), { savingOf } = useShelf(), { showToast } = useToast(), { id, document, facts, posterUrl, showId } = stub, saving = savingOf(id), [making, setMaking] = useState(false)
  const poster = usePoster(posterUrl, true), view = { document, facts, poster }
  const same = useMemo(() => (facts.venue ? all.filter((one) => one.facts.venue === facts.venue && one.facts.city === facts.city).reverse() : []), [all, facts])
  const change = (next: Partial<StubDocument>) => store.put({ ...stub, document: { ...document, ...next } })

  async function image(cutOut: boolean) {
    setMaking(true)
    try { if (await saveStub(view, cutOut) === 'downloaded') showToast({ title: 'Image saved', type: 'success' }) } catch { showToast({ title: 'The image could not be made. Try again.', type: 'error' }) }
    setMaking(false)
  }
  function remove() {
    const undo = store.remove(id, UNDO_MS, () => showToast({ title: 'The stub could not be deleted. It is still there.', type: 'error' }))
    showToast({ title: 'Stub deleted', type: 'info', duration: UNDO_MS - 300, action: { label: 'Undo', onPress: undo } })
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
          <h2 id="st-design">Design</h2>
          <div className="st-designs" role="group" aria-labelledby="st-design">
            {STUB_DESIGNS.filter((design) => design !== 'poster' || posterUrl || document.design === 'poster').map((design) => (
              <button key={design} type="button" aria-pressed={document.design === design} onClick={() => change({ design })}>
                <TicketPicture document={{ ...document, design, note: '' }} facts={facts} posterUrl={posterUrl} decorative /><span>{LOOKS[design].name}</span>
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2 id="st-color">Color</h2>
          <div className="st-colors" role="group" aria-labelledby="st-color">
            {Array.from({ length: STUB_COLORS }, (_, color) => {
              const { paper, ink, accent } = colorsOf({ ...view, document: { ...document, color } })
              return <button key={color} type="button" aria-label={`${COLOR_NAMES[color]} set of colors`} aria-pressed={document.color === color} onClick={() => change({ color })}><i style={{ background: `linear-gradient(135deg, ${paper} 0 58%, ${accent} 58% 80%, ${ink} 80%)` }} /></button>
            })}
          </div>
        </section>
        <section>
          <h2><label htmlFor="st-note">Written on it</label></h2>
          <Input id="st-note" value={document.note} maxLength={STUB_NOTE} placeholder="Seat, section or a few words" autoComplete="off" onChange={(event) => change({ note: event.target.value })} onBlur={() => store.flush()} />
        </section>
      </div>
      <div className="st-acts"><SavingWord saving={saving} /><Button onClick={() => void image(false)} loading={making}>{!making && <Share aria-hidden="true" />}Save image</Button></div>

      {same.length > 1 && (
        <section className="st-pile">
          <h2>Your stubs from {facts.venue}</h2>
          <ul className="st-line">
            {same.map((one) => <li key={one.id}><StudioLink to={{ at: 'stub', id: one.id }} aria-current={one.id === id ? 'page' : undefined}><TicketPicture {...one} /><small>{ordinal(one.facts.visit || 1)} visit, {dayWords(one.facts.day).long}</small></StudioLink></li>)}
          </ul>
        </section>
      )}
    </StudioShell>
  )
}
