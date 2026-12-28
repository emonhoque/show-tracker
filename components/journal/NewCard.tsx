'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ImagePlus, Plus } from 'lucide-react'
import { loadLettering } from '@/components/journal/fonts'
import { useJournalHost } from '@/components/journal/JournalHost'
import { JournalShell } from '@/components/journal/JournalShell'
import { NightList, nightsOf } from '@/components/journal/Nights'
import { Painted } from '@/components/journal/Painted'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { IMAGE_ACCEPT } from '@/lib/image-limits'
import { codeOf, type CardShow, type Journal } from '@/lib/journal/client'
import { LIMITS, type CardLayout, type Palette } from '@/lib/journal/document'
import type { Draft } from '@/lib/journal/drafts'
import { hash } from '@/lib/journal/draw/canvas'
import { drawCard } from '@/lib/journal/draw/card'
import { emptyCard, designOf, MOODS, startCard, type Mood } from '@/lib/journal/draw/designs'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { designsFor, photosNote } from '@/lib/journal/edit'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { handOver, readUnfinished } from '@/lib/journal/open'
import { Pictures, readPicked, readPoster } from '@/lib/journal/photos'
import { openingProblem } from '@/lib/journal/problems'
import { readShelf, stockShelf } from '@/lib/journal/shelf'
import { useFirstAnswer } from '@/lib/page-answers'

/** The beginning of a card: photos first, or a design first. Without a show, the question which night it is for. */
export function NewCard({ showId }: { showId?: string }) {
  const { member, api, go } = useJournalHost()
  const [found, setFound] = useState<{ journal: Journal; drafts: readonly Draft[] } | null>(null), [problem, setProblem] = useState<string | null>(null), [asked, setAsked] = useState(0)
  const first = useFirstAnswer<Journal>('/api/journal'), given = first?.current ? first.data : null
  useEffect(() => {
    let left = false
    if (given) stockShelf(member, given)
    void readUnfinished(member, api).then(async (drafts) => {
      const journal = await readShelf(member, api)
      if (left) return
      // A show has one card: the one there is, or the one that was begun, opens instead.
      const card = showId && journal.cards.find((one) => one.showId === showId), draft = showId && drafts.find((one) => one.showId === showId)
      if (draft) go({ at: 'edit', id: draft.cardId }, true)
      else if (card) go({ at: 'card', id: card.id }, true)
      else setFound({ journal, drafts })
    }).catch((error) => { if (!left) setProblem(openingProblem(codeOf(error))) })
    return () => { left = true }
  }, [api, asked, given, go, member, showId])

  const show = found?.journal.shows.find((one) => one.showId === showId)
  if (problem) return <JournalShell title="New card"><ErrorState title="A card cannot be started now" description={problem} onRetry={() => { setProblem(null); setAsked(asked + 1) }} /></JournalShell>
  if (!found) return <JournalShell title="New card"><div role="status" aria-label="Opening"><Skeleton className="h-26 w-26 rounded-card" /><div className="jn-designs">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="aspect-[4/5] w-full rounded-sm" />)}</div></div></JournalShell>
  if (show) return <Start show={show} full={found.journal.storage.photosAllowed ? null : found.journal.storage.reason} />
  const nights = nightsOf(found.journal.shows, found.drafts)
  return (
    <JournalShell title="Which night?">
      {showId && <Alert tone="info">This show cannot have a card. A card is for a show you went to, from its day on.</Alert>}
      {nights.length ? <NightList nights={nights} /> : <EmptyState icon={Plus} title="No show is waiting for a card" description="After your next concert, its card can go here." />}
    </JournalShell>
  )
}

function Start({ show, full }: { show: CardShow; full: 'member' | 'store' | null }) {
  const { member, go } = useJournalHost(), { showToast } = useToast(), { facts } = show, files = useRef<HTMLInputElement>(null)
  const [pictures, setPictures] = useState<Pictures | null>(null), [photos, setPhotos] = useState<readonly string[]>([]), [poster, setPoster] = useState<string | null>(null), [chosen, setChosen] = useState<readonly string[]>([])
  const [mood, setMood] = useState<Mood | 'none' | null>(null), [adding, setAdding] = useState(false), [shown, setShown] = useState('')
  useEffect(() => {
    let left = false, made: Pictures | null = null
    void Promise.all([loadLettering(JSON.stringify(facts)), loadStamp(facts).catch(() => {})]).then(async () => {
      if (left) return
      made = new Pictures()
      setPictures(made)
      const picture = show.posterUrl ? await readPoster(show.posterUrl) : null
      if (!picture || left) return
      const id = crypto.randomUUID()
      made.add(id, picture)
      await made.squareOf(id)
      if (!left) setPoster(id)
    })
    return () => { left = true; made?.end(); setPictures(null) }
  }, [facts, show.posterUrl])
  useEffect(() => {
    // The designs show the photos in the order they were chosen.
    let left = false
    const ids = chosen.slice(0, LIMITS.photos)
    void pictures?.show(ids).then(() => { if (!left) { pictures.keepOnly(ids); setShown(ids.join()) } })
    return () => { left = true }
  }, [chosen, pictures])

  async function add(list: readonly File[]) {
    if (!pictures || !list.length) return
    setAdding(true)
    const ids: string[] = []
    const { problem } = await readPicked(list, (photo) => { const id = crypto.randomUUID(); pictures.add(id, photo); ids.push(id) })
    for (const id of ids) await pictures.squareOf(id)
    setAdding(false)
    setPhotos((before) => [...ids, ...before])
    setChosen((before) => [...before, ...ids])
    if (problem) showToast({ title: problem, type: ids.length ? 'info' : 'error' })
  }
  const start = useCallback((id: string | null): { layout: CardLayout; spare: string[] } => {
    if (id === null) return { layout: emptyCard(), spare: [...chosen] }
    const { palettes } = designOf(id)!, colors: Palette = palettes[chosen.length ? 0 : hash(facts.showName + id) % palettes.length]
    return startCard(facts, id, chosen, colors)
  }, [chosen, facts])
  function choose(id: string | null) {
    if (!pictures) return
    const cardId = crypto.randomUUID(), { layout, spare } = start(id), all = [...photos, ...(poster ? [poster] : [])]
    const draft: Draft = { cardId, showId: show.showId, baseRevision: 0, facts, layout, notes: '', photos: all, sent: [], spare, change: 1, updatedAt: new Date().toISOString(), ...(poster && { poster }), ...(show.posterUrl && { posterUrl: show.posterUrl }) }
    // A design alone is no draft yet: going back leaves nothing behind.
    handOver(member, { draft, photos: new Map(pictures.photos), changed: photos.length > 0 })
    go({ at: 'edit', id: cardId }, true)
  }
  const n = chosen.length, list = designsFor(n).filter((design) => !mood || (mood === 'none' ? !design.photos || design.forWords : design.mood === mood))
  return (
    <JournalShell title={facts.showName}>
      <p className="jn-when">{[dayWords(facts.day).long, placeOf(facts)].filter(Boolean).join(', ')}</p>
      {full && <Alert tone="warning">{full === 'member' ? 'Your Journal is full. A card without photos can still be saved.' : 'New photos cannot be saved at the moment. A card without photos can.'}</Alert>}
      <section className="jn-tray" aria-label="Photos">
        <Button className="jn-add" onClick={() => files.current?.click()} loading={adding || !pictures}>{!adding && pictures && <ImagePlus aria-hidden="true" />}{adding ? 'Adding' : 'Add photos'}</Button>
        <div>
          {[...photos, ...(poster ? [poster] : [])].map((id, index) => {
            const at = chosen.indexOf(id), name = id === poster ? 'Poster of the show' : `Photo ${index + 1}`
            return (
              <button key={id} type="button" aria-pressed={at >= 0} aria-label={name} onClick={() => setChosen(at >= 0 ? chosen.filter((other) => other !== id) : [...chosen, id])}>
                <Painted width={220} height={220} of={id} paint={(x) => { const square = pictures?.thumb(id); if (square) x.drawImage(square, 0, 0) }} />
                {at >= 0 && <i aria-hidden="true">{at + 1}</i>}
              </button>
            )
          })}
        </div>
        <input ref={files} type="file" accept={IMAGE_ACCEPT} multiple hidden aria-label="Photos" onChange={(event) => { const picked = [...(event.target.files ?? [])]; event.target.value = ''; void add(picked) }} />
      </section>
      <ChipGroup label="Kind of design" scroll className="jn-moods">
        <FilterChip selected={mood === null} onClick={() => setMood(null)}>All</FilterChip>
        <FilterChip selected={mood === 'none'} onClick={() => setMood('none')}>No photo needed</FilterChip>
        {MOODS.map(({ id, name }) => <FilterChip key={id} selected={mood === id} onClick={() => setMood(id)}>{name}</FilterChip>)}
      </ChipGroup>
      <div className="jn-designs">
        {list.map(({ id, name }) => (
          <button key={id} type="button" disabled={!pictures} onClick={() => choose(id)}>
            <Painted width={432} height={540} of={`${Boolean(pictures)}${shown}${n}`} paint={(x) => { if (!pictures) return; x.scale(0.4, 0.4); drawCard(x, { layout: start(id).layout, facts, photo: (photo) => pictures.get(photo) ?? pictures.thumb(photo), hints: true }) }} />
            <b>{name}</b><small>{photosNote(id, n)}</small>
          </button>
        ))}
        <button type="button" disabled={!pictures} onClick={() => choose(null)}><i className="jn-blank" aria-hidden="true"><Plus /></i><b>Blank</b><small>Build your own</small></button>
      </div>
    </JournalShell>
  )
}
