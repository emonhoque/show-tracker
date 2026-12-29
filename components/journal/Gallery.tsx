'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Download, Ellipsis, Pencil, Plus } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { Crate } from '@/components/journal/Crate'
import { loadLettering } from '@/components/journal/fonts'
import { JournalLink, useJournalHost } from '@/components/journal/JournalHost'
import { NightList, NightPicture, nightPlace, nightsOf, type Night } from '@/components/journal/Nights'
import { Painted } from '@/components/journal/Painted'
import { PicturesDialog } from '@/components/journal/PicturesDialog'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { YearMenu } from '@/components/journal/YearMenu'
import { Alert } from '@/components/ui/alert'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { codeOf, type CardSummary, type Journal, type JournalView } from '@/lib/journal/client'
import type { CardFacts } from '@/lib/journal/document'
import { useIsClient } from '@/lib/hooks/browser-state'
import { mayHaveDrafts, onDraftsChanged, type Draft } from '@/lib/journal/drafts'
import { hash } from '@/lib/journal/draw/canvas'
import { drawCard } from '@/lib/journal/draw/card'
import { designOf, startCard } from '@/lib/journal/draw/designs'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { dayWords } from '@/lib/journal/facts'
import { readUnfinished } from '@/lib/journal/open'
import { openingProblem } from '@/lib/journal/problems'
import { onRemoving, readRemoving } from '@/lib/journal/removing'
import { forgetShelf, readShelf, shelved, shelveView, stockShelf } from '@/lib/journal/shelf'
import { useFirstAnswer } from '@/lib/page-answers'
import './journal.css'

const VIEWS = [{ value: 'wall', label: 'Wall' }, { value: 'crate', label: 'Crate' }] as const

/** Every card of the member, on a wall or in a crate, and the nights that have none yet. */
export function Gallery() {
  const { member, api } = useJournalHost(), { hidden, done } = useSyncExternalStore(onRemoving, readRemoving, readRemoving)
  const [journal, setJournal] = useState<Journal | null>(() => shelved(member)), [drafts, setDrafts] = useState<readonly Draft[] | null>(() => (mayHaveDrafts() ? null : [])), [problem, setProblem] = useState<string | null>(null), [asked, setAsked] = useState(0)
  const first = useFirstAnswer<Journal>('/api/journal'), given = first?.current ? first.data : null, client = useIsClient()
  useEffect(() => {
    let left = false
    if (given) stockShelf(member, given)
    void readUnfinished(member, api).then(async (unfinished) => {
      const answer = await readShelf(member, api)
      if (!left) { setDrafts(unfinished); setJournal(answer); setProblem(null) }
    }).catch((error) => { if (!left) setProblem(openingProblem(codeOf(error))) })
    return () => { left = true }
  }, [member, api, done, asked, given])
  useEffect(() => onDraftsChanged(() => setAsked((n) => n + 1)), [])
  // An address that ran out while the page was open: everything is asked once more.
  const [renewed, setRenewed] = useState(false)
  const lost = useCallback(() => { if (!renewed) { setRenewed(true); forgetShelf(); setAsked((n) => n + 1) } }, [renewed])

  if (problem) return <ErrorState title="Your Journal could not be opened" description={problem} onRetry={() => { setProblem(null); setAsked(asked + 1) }} />
  if (!client || !journal || !drafts) return <Waiting />
  return <Shelves journal={{ ...journal, cards: journal.cards.filter(({ id }) => !hidden.has(id)) }} drafts={drafts.filter(({ cardId }) => !hidden.has(cardId))} onLost={lost} onView={setJournal} />
}

const Waiting = () => (
  <div role="status" aria-label="Opening your Journal">
    <div className="jg-top"><Skeleton className="h-11 w-36" /><Skeleton className="h-11 w-11" /></div>
    <div className="jg-wall">{[0, 1, 2].map((i) => <div key={i} className="jg-pin" data-n={i}><Skeleton className="aspect-[4/5] w-full rounded-sm" /></div>)}</div>
  </div>
)

function Shelves({ journal, drafts, onLost, onView }: { journal: Journal; drafts: readonly Draft[]; onLost: () => void; onView: (journal: Journal) => void }) {
  const { member, api, go } = useJournalHost(), { cards, shows, storage } = journal, [asking, setAsking] = useState(false), [files, setFiles] = useState(false)
  const nights = useMemo(() => nightsOf(shows, drafts), [shows, drafts]), { hold, ...rail } = useRail(nights)
  const years = useMemo(() => { const all = new Map<string, number>(); for (const { facts } of cards) { const year = facts.day.slice(0, 4); all.set(year, (all.get(year) ?? 0) + 1) } return [...all] }, [cards])
  const unsaved = useMemo(() => new Set(drafts.filter(({ baseRevision }) => baseRevision > 0).map(({ cardId }) => cardId)), [drafts])
  const view = cards.length > 1 ? journal.view ?? 'wall' : 'wall'
  const show = (next: JournalView) => {
    // One that cannot be saved holds until the page is left.
    onView({ ...journal, view: next })
    shelveView(member, next)
    void api.setView(next).catch(() => {})
  }
  const begin = () => (nights.length === 1 ? go(nightPlace(nights[0])) : setAsking(true))
  return (
    <>
      {cards.length > 0 && (
        <div className="jg-top">
          {cards.length > 1 ? <SegmentedControl options={VIEWS} value={view} onValueChange={show} label="How to look at the cards" /> : <span />}
          <div>
            {nights.length > 0 && <Button onClick={begin}><Plus aria-hidden="true" />New card</Button>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
              <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setFiles(true)}><Download />Download pictures</DropdownMenuItem></DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}
      {!storage.photosAllowed && <Alert tone="warning">{storage.reason === 'member' ? 'Your Journal is full. Words and layout can still be saved. Remove a photo to add another.' : 'New photos cannot be added at the moment. Your cards stay as they are, and words and layout can still be saved.'}</Alert>}

      {cards.length === 0 ? (nights.length > 0 ? <First night={nights[0]} only={nights.length === 1} onBegin={begin} /> : <EmptyState icon={Plus} title="No cards yet" description="After your next concert, its card can go here." />)
        : view === 'crate' ? <Crate cards={cards} years={years} onLost={onLost} />
        : years.map(([year]) => (
          <section key={year} className="jg-yearly" data-year={year}>
            <h2>{years.length > 2 ? <YearMenu year={year} years={years} onJump={(next) => document.querySelector(`[data-year="${next}"]`)?.scrollIntoView({ block: 'start' })} /> : year}</h2>
            <div className="jg-wall">
              {cards.filter(({ facts }) => facts.day.startsWith(year)).map((card, i) => <Pin key={card.id} card={card} n={i % 7} unsaved={unsaved.has(card.id)} onLost={onLost} />)}
            </div>
          </section>
        ))}

      {nights.length > 0 && (
        <section className="jg-nights">
          <div className="jg-head"><h2>No card yet</h2><RailSteps rail={rail} of="No card yet" /></div>
          <ul ref={hold}>
            {nights.slice(0, 20).map((night) => (
              <li key={night.key}><JournalLink to={nightPlace(night)}>
                <span className="jg-waiting"><NightPicture night={night} /><i aria-hidden="true">{night.draft ? <Pencil /> : <Plus />}</i></span>
                <b>{night.facts.showName}</b><small>{night.draft ? <em>Draft, not finished</em> : dayWords(night.facts.day).long}</small>
              </JournalLink></li>
            ))}
          </ul>
          {nights.length > 20 && <Button variant="outline" onClick={() => setAsking(true)}>All {nights.length} nights</Button>}
        </section>
      )}

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent size="picker">
          <DialogHeader><DialogTitle>Which night?</DialogTitle><DialogDescription className="sr-only">The shows you went to that have no card yet.</DialogDescription></DialogHeader>
          <DialogBody><NightList nights={nights} onChoose={() => setAsking(false)} /></DialogBody>
        </DialogContent>
      </Dialog>
      {files && <PicturesDialog cards={cards} years={years} onClose={() => setFiles(false)} />}
    </>
  )
}

const Pin = ({ card, n, unsaved, onLost }: { card: CardSummary; n: number; unsaved: boolean; onLost: () => void }) => (
  <JournalLink to={{ at: 'card', id: card.id }} className="jg-pin" data-n={n} style={{ '--jg-turn': `${((hash(card.id) % 37) - 18) / 9}deg` } as React.CSSProperties}>
    <CardPicture id={card.id} url={card.previewUrl} facts={card.facts} onLost={onLost} />
    {unsaved && <span className="jg-unsaved">Changes not saved</span>}
  </JournalLink>
)

/** Three designs that need no photo, drawn for the newest show. */
const FIRST = [['setlist', 0], ['desk', 2], ['glow', 0]] as const
function First({ night, only, onBegin }: { night: Night; only: boolean; onBegin: () => void }) {
  const { facts } = night, [ready, setReady] = useState(false)
  useEffect(() => { let left = false; void Promise.all([loadLettering(JSON.stringify(facts)), loadStamp(facts).catch(() => {})]).then(() => { if (!left) setReady(true) }); return () => { left = true } }, [facts])
  return (
    <section className="jg-first">
      <JournalLink to={nightPlace(night)} className="jg-fan" aria-label={`Make a card for ${facts.showName}`}>{FIRST.map(([id, set]) => <FirstCard key={id} id={id} set={set} facts={facts} ready={ready} />)}</JournalLink>
      <h2>Every concert you went to can have a card here.</h2>
      <p>With your photos, or without any. Only you can see it.</p>
      <Button onClick={onBegin}><Plus aria-hidden="true" />{only && night.draft ? 'Finish your first card' : 'Make your first card'}</Button>
    </section>
  )
}
const FirstCard = ({ id, set, facts, ready }: { id: string; set: number; facts: CardFacts; ready: boolean }) => (
  <Painted width={432} height={540} of={`${ready}`} paint={(x) => {
    if (!ready) return
    x.scale(0.4, 0.4)
    drawCard(x, { layout: startCard(facts, id, [], designOf(id)!.palettes[set]).layout, facts, photo: () => null })
  }} />
)
