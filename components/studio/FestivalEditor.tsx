'use client'

import { Fragment, useMemo, useState } from 'react'
import { Copy, Ellipsis, GripVertical, Share, Trash2 } from 'lucide-react'
import { useSaveImage } from '@/components/journal/useSaveImage'
import { ActDialog } from '@/components/studio/ActDialog'
import { ArtistSearch } from '@/components/studio/ArtistSearch'
import { DesignPicker } from '@/components/studio/DesignPicker'
import { PosterPicture } from '@/components/studio/Drawn'
import { lettersOf, loadPosterWith } from '@/components/studio/lettering'
import { SavingProblem, SavingWord } from '@/components/studio/SavingState'
import { useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { StudioShell } from '@/components/studio/StudioShell'
import { useBillDrag, type Held, type Over } from '@/components/studio/useBillDrag'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { UNDO_MS } from '@/lib/journal/removing'
import type { KeptFestival } from '@/lib/studio/client'
import { billFits } from '@/lib/studio/draw/poster'
import { POSTERS } from '@/lib/studio/draw/posters'
import { actName, actsOn, addAct, billFromSeen, billWords, daysOf, FESTIVAL_LIMITS, isFull, joinActs, moveAct, newFestival, placeAt, playAlone, playElsewhere, playWithout, POSTER_COLORS, POSTER_DESIGNS, removeAct, returnAct, splitDays, TIERS, undoActs, type Act, type DayCount, type FestivalDocument, type Found, type Tier } from '@/lib/studio/festival'
import { savePoster } from '@/lib/studio/image'
import { openingProblem } from '@/lib/studio/problems'
import { seenArtists } from '@/lib/studio/wall'

const PAGES = [{ value: 'lineup', label: 'Lineup' }, { value: 'poster', label: 'Poster' }] as const
const DAY_COUNTS = [{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }, { value: '4', label: '4' }] as const
const ORDERS = [{ value: 'billing', label: 'By billing' }, { value: 'az', label: 'A to Z' }] as const
const PLACES = [{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }] as const
const COLOR_NAMES = ['First', 'Second', 'Third']

/** One dream festival: its name, its lineup and its poster. Without an id a new one, which is kept from its first change on. */
export function FestivalPage({ id }: { id?: string }) {
  const { shelf, problem, again } = useShelf(), [blank] = useState<KeptFestival>(() => ({ kind: 'festival', id: crypto.randomUUID(), revision: 0, createdAt: new Date().toISOString(), document: newFestival() }))
  const kept = shelf?.studio.festivals.find((one) => one.id === (id ?? blank.id))
  if (problem) return <StudioShell title="Festival" from="festivals"><ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} /></StudioShell>
  if (!shelf) return <StudioShell title="Festival" from="festivals"><div role="status" aria-label="Opening the festival"><Skeleton className="h-11 w-full" /><Skeleton className="mt-4 h-60 w-full" /></div></StudioShell>
  if (id && !kept) return <StudioShell title="Festival" from="festivals"><ErrorState title="There is no such festival" description="It may have been deleted on another device." /></StudioShell>
  return <Festival key={id ?? blank.id} festival={kept ?? blank} begun={Boolean(kept)} />
}

function Festival({ festival, begun }: { festival: KeptFestival; begun: boolean }) {
  const { shelf, savingOf } = useShelf(), { store, go, named } = useStudioHost(), { showToast } = useToast(), { making, save } = useSaveImage(), { id, document } = festival, { acts, days, color, order } = document
  const saving = savingOf(id), [page, setPage] = useState<'lineup' | 'poster'>('lineup'), [day, setDay] = useState(0), [asked, setAsked] = useState<number | null>(null), [said, setSaid] = useState('')
  const here = Math.min(day, days - 1), names = daysOf(document), onDay = actsOn(document, here), { shows, wanted } = shelf!.studio, seen = seenArtists(shows)
  const put = (next: FestivalDocument) => {
    if (next === document) return
    store.put({ ...festival, document: next })
    if (!begun) named({ at: 'festival', id })
  }
  const act = acts.find((one) => one.id === asked), full = isFull(document), fits = useMemo(() => billFits(document), [document])

  const add = (found: Found) => { put(addAct(document, found, here)); setSaid(`${found.name} added, ${acts.length + 1} on the bill`) }
  const takeOff = (gone: Act) => {
    const at = acts.indexOf(gone)
    put(removeAct(document, gone.id))
    showToast({ title: `${actName(gone)} is off the bill`, type: 'info', duration: UNDO_MS, action: { label: 'Undo', onPress: () => { const now = store.find(id); if (now?.kind === 'festival') store.put({ ...now, document: returnAct(now.document, gone, at) }) } } })
  }
  /** A change of who plays with whom, which can be taken back as long as those sets are as it left them. */
  const regroup = (next: FestivalDocument, title: string) => {
    put(next)
    setSaid(title)
    showToast({ title, type: 'info', duration: UNDO_MS, action: { label: 'Undo', onPress: () => {
      const now = store.find(id), back = now?.kind === 'festival' && undoActs(now.document, document, next)
      if (back) store.put({ ...now, document: back })
      else showToast({ title: 'These sets were changed since, so they stay as they are.', type: 'info' })
    } } })
  }
  const actOf = (one: number) => acts.find((act) => act.id === one)!
  const moved = ({ id: from, artist }: Held, { tier, before, onto }: Over) => (onto !== undefined
    ? artist === undefined ? joinActs(document, onto, from) : playElsewhere(document, from, artist, onto)
    : artist === undefined ? moveAct(document, from, tier, before) : playAlone(document, from, artist, tier, before))
  const drag = useBillDrag({
    nameOf: (one) => actName(actOf(one)),
    may: (held, to) => (to.onto !== undefined && moved(held, to) === document ? `At most ${FESTIVAL_LIMITS.together} back to back` : held.artist !== undefined && moved(held, to) === document ? 'The bill is full' : null),
    onDrop(held, to) {
      const next = moved(held, to), from = actOf(held.id), name = held.artist === undefined ? actName(from) : from.artists[held.artist].name
      if (to.onto !== undefined) regroup(next, `${actName(next.acts.find((act) => act.id === to.onto)!)} is one set now`)
      else if (held.artist !== undefined) regroup(next, `${name} has a set of their own`)
      else { put(next); setSaid(`${name}, ${TIERS[to.tier]}`) }
    },
    onRemove({ id: gone, artist }) { if (artist === undefined) takeOff(actOf(gone)); else regroup(playWithout(document, gone, artist), `${actOf(gone).artists[artist].name} is off the bill`) },
  })
  // Also right after another design was chosen, while its lettering is still on the way.
  const image = () => save(async () => { await loadPosterWith(document.design, lettersOf(document)); return savePoster(document) })
  function copy() {
    const next = crypto.randomUUID()
    store.put({ ...festival, id: next, revision: 0, createdAt: new Date().toISOString(), document: { ...document, name: `${document.name.trim() || 'Untitled'} copy`.slice(0, FESTIVAL_LIMITS.name) } }, true)
    go({ at: 'festival', id: next })
    showToast({ title: 'This is the copy', type: 'success' })
  }
  function remove() {
    const undo = store.remove(id, UNDO_MS, () => showToast({ title: 'The festival could not be deleted. It is still there.', type: 'error' }))
    showToast({ title: 'Festival deleted', type: 'info', duration: UNDO_MS - 300, action: { label: 'Undo', onPress: undo } })
    go({ at: 'studio', shown: 'festivals' }, true)
  }
  return (
    <StudioShell title={document.name.trim() || (begun ? 'Untitled' : 'New festival')} from="festivals" actions={begun && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={copy}><Copy />Make a copy</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 />Delete the festival</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )}>
      <div className="st-editor" data-page={page}>
        <div className="st-bar"><SegmentedControl options={PAGES} value={page} onValueChange={(next) => { setPage(next); store.flush() }} label="What to work on" className="st-pages" /><SavingWord saving={saving} begun={begun} /></div>
        <SavingProblem creation={festival} saving={saving} />

        <div className="st-lineup">
          <Input aria-label="Name of the festival" className="st-name" value={document.name} maxLength={FESTIVAL_LIMITS.name} placeholder="Name your festival" autoComplete="off" onChange={(event) => put({ ...document, name: event.target.value })} />
          <Input aria-label="Location, optional" value={document.location ?? ''} maxLength={FESTIVAL_LIMITS.location} placeholder="Location (optional)" autoComplete="off" onChange={(event) => put(placeAt(document, event.target.value))} />
          <ArtistSearch festival={document} seen={seen} wanted={wanted} full={full} onAdd={add} />
          {!acts.length && seen.length > 2 && <Button variant="outline" className="self-start" onClick={() => put(billFromSeen(document, seen))}>Start with the artists I have seen</Button>}

          {acts.length > 0 && (
            <>
              <div className="st-days">
                <span id="st-days">Days</span>
                <SegmentedControl options={DAY_COUNTS} value={String(days) as '1'} onValueChange={(next) => { put(splitDays(document, Number(next) as DayCount)); setDay(0) }} label="Number of days" />
              </div>
              {days > 1 && <SegmentedControl options={names.map((name, i) => ({ value: String(i), label: <><span className="max-sm:hidden">{name}</span><span className="sm:hidden">{name.slice(0, 3)}</span></>, ariaLabel: name }))} value={String(here)} onValueChange={(next) => setDay(Number(next))} label="Day" className="w-full" />}
              <div className="st-bill" data-dragging={drag.over ? '' : undefined} onPointerDown={drag.onPointerDown}>
                {TIERS.map((title, i) => <Lane key={title} tier={i as Tier} title={title} acts={onDay.filter((one) => one.tier === i)} held={drag.over?.held} leaving={drag.over?.out} to={drag.over?.to ?? null} onAsk={(one) => { if (!drag.wasDragged()) setAsked(one) }} />)}
              </div>
              {acts.length > 1 && <p className="st-count">Drop one artist on another and they play back to back. Drag a name out of such a set to end that.</p>}
              <p className="st-count">{billWords(document)}{full ? '. The bill is full.' : ''}</p>
            </>
          )}
          <p className="sr-only" aria-live="polite">{said}</p>
        </div>

        <div className="st-poster">
          <PosterPicture festival={document} />
          <Button onClick={() => void image()} loading={making} disabled={!acts.length}>{!making && <Share aria-hidden="true" />}Save image</Button>
          {!fits && <p className="st-count">The names are getting very small. More days, or A to Z, gives them room.</p>}
          <div className="st-choices">
            <DesignPicker title="Poster" every="Posters" kind="posters" designs={POSTER_DESIGNS} chosen={document.design} nameOf={(design) => POSTERS[design].name} onPick={(design) => put({ ...document, design })}>
              {(design) => <PosterPicture festival={{ ...document, design }} decorative />}
            </DesignPicker>
            <section>
              <h2 id="st-color">Color</h2>
              <div className="st-colors" role="group" aria-labelledby="st-color">
                {Array.from({ length: POSTER_COLORS }, (_, one) => <button key={one} type="button" aria-label={`${COLOR_NAMES[one]} set of colors`} aria-pressed={color === one} onClick={() => put({ ...document, color: one })}><PosterPicture festival={{ ...document, color: one, name: ' ', acts: [] }} words={false} decorative /></button>)}
              </div>
            </section>
            {document.location && <section><h2>Location</h2><SegmentedControl options={PLACES} value={document.locationAt ?? 'top'} onValueChange={(next) => put({ ...document, locationAt: next })} label="Place of the location on the poster" /></section>}
            <section><h2>Names</h2><SegmentedControl options={ORDERS} value={order} onValueChange={(next) => put({ ...document, order: next })} label="Order of the names" /></section>
          </div>
        </div>
      </div>
      {act && <ActDialog festival={document} act={act} seen={seen} wanted={wanted} onChange={put} onRemove={() => { setAsked(null); takeOff(act) }} onClose={() => setAsked(null)} />}
    </StudioShell>
  )
}

/** One size of type on the bill: the sets in it, and a place to drop another. In a back-to-back set each artist can be taken by their name; the rest of it moves the whole set. */
function Lane({ tier, title, acts, held, leaving, to, onAsk }: { tier: Tier; title: string; acts: Act[]; held?: Held; leaving?: boolean; to: Over | null; onAsk: (id: number) => void }) {
  const over = to?.tier === tier && !to.no, gone = leaving ? 'leaving' : ''
  return (
    <section data-tier={tier} data-over={over || undefined}>
      <h2>{title}</h2>
      <ul>
        {acts.map(({ id, label, artists }) => {
          const mine = held?.id === id, joins = to?.onto === id
          return (
            <li key={id}>
              <button type="button" className="st-act" data-act={id} data-held={mine && held.artist === undefined ? gone : undefined} data-before={(over && to.before === id) || undefined} data-joins={joins ? (to.no ? 'no' : '') : undefined} onClick={() => onAsk(id)}>
                <GripVertical aria-hidden="true" />
                <span>
                  {artists.length > 1 ? artists.map(({ name }, i) => <Fragment key={i}>{i > 0 && <i> b2b </i>}<b data-artist={i} data-held={mine && held.artist === i ? gone : undefined}>{name}</b></Fragment>) : artists[0].name}
                  {label && <small>{label}</small>}
                </span>
              </button>
            </li>
          )
        })}
        {!acts.length && <li className="st-none">{held ? 'Drop here' : tier === 0 ? 'Nobody yet' : 'Drag an artist here, or tap one'}</li>}
      </ul>
    </section>
  )
}
