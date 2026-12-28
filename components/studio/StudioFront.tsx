'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { NotebookPen, Plus, Ticket } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { Gallery } from '@/components/journal/Gallery'
import { JournalLink, useJournalHost } from '@/components/journal/JournalHost'
import { NightPicture, type Night } from '@/components/journal/Nights'
import { YearMenu } from '@/components/journal/YearMenu'
import { FestivalList, NewFestivalSheet } from '@/components/studio/FestivalList'
import { MakeDialog, NightDialog } from '@/components/studio/MakeDialog'
import { PosterPicture, TicketPicture } from '@/components/studio/Drawn'
import { StubList } from '@/components/studio/StubList'
import { StudioLink, useShelf, useStudioHost, type Shown } from '@/components/studio/StudioHost'
import { ProfileShell } from '@/components/ProfileShell'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { hash } from '@/lib/journal/draw/canvas'
import { dayWords } from '@/lib/journal/facts'
import { onRemoving, readRemoving } from '@/lib/journal/removing'
import { forgetShelf, readShelf, shelved } from '@/lib/journal/shelf'
import type { Journal } from '@/lib/journal/client'
import { openingProblem } from '@/lib/studio/problems'
import { cellsOf, wallOf, wholeTickets, type Cell } from '@/lib/studio/wall'
import '@/components/journal/journal.css'
import './studio.css'

/** How the front page is laid out. Two proposals; the member never sees the word. */
export type Front = 'wall' | 'shelves'
const KINDS = [['all', 'Everything'], ['journal', 'Journal'], ['stubs', 'Ticket stubs'], ['festivals', 'Festivals']] as const

/** Studio, with a filter of four and nothing else to find one's way through. `onShow`: another kind was chosen, on the same page. */
export function StudioFront({ shown: asked = 'all', front = 'wall', onShow }: { shown?: Shown; front?: Front; onShow: (shown: Shown) => void }) {
  const { journal } = useStudioHost(), [making, setMaking] = useState(false), shown = asked === 'journal' && !journal ? 'all' : asked
  const make = shown === 'all' && <Button onClick={() => setMaking(true)}><Plus aria-hidden="true" />New</Button>
  return (
    <ProfileShell title="Studio" actions={make && <span className="st-new-bar">{make}</span>}><div className="st-front">
      <div className="st-top">
        <ChipGroup label="What to show" scroll className="st-kinds">
          {KINDS.filter(([kind]) => journal || kind !== 'journal').map(([kind, name]) => <FilterChip key={kind} selected={shown === kind} onClick={() => onShow(kind)}>{name}</FilterChip>)}
        </ChipGroup>
        {/* Below 760px it is in the title bar, which is only there for assistive technology on a wide screen. */}
        {make && <span className="st-new">{make}</span>}
      </div>
      {shown === 'journal' ? <Gallery /> : shown === 'stubs' ? <StubList /> : shown === 'festivals' ? <FestivalList /> : <Everything front={front} onMake={() => setMaking(true)} />}
      {making && <MakeDialog onClose={() => setMaking(false)} />}
    </div></ProfileShell>
  )
}

/** The cards of the Journal, through its own shelf. `lost`: they could not be read, and the rest of Studio stands without them. */
function useJournal(wanted: boolean) {
  const { member, api } = useJournalHost(), { hidden, done } = useSyncExternalStore(onRemoving, readRemoving, readRemoving)
  const [journal, setJournal] = useState<Journal | null>(null), [lost, setLost] = useState(false), [asked, setAsked] = useState(0)
  useEffect(() => {
    if (!wanted) return
    let left = false
    void readShelf(member, api).then((answer) => { if (!left) { setJournal(answer); setLost(false) } }).catch(() => { if (!left) setLost(true) })
    return () => { left = true }
  }, [wanted, member, api, done, asked])
  const again = useCallback(() => { forgetShelf(); setAsked((n) => n + 1) }, [])
  const here = wanted ? journal ?? shelved(member) : null
  return { journal: useMemo(() => here && { ...here, cards: here.cards.filter(({ id }) => !hidden.has(id)) }, [here, hidden]), lost, again }
}

function Everything({ front, onMake }: { front: Front; onMake: () => void }) {
  const { journal: wanted } = useStudioHost(), { shelf, problem, again } = useShelf(), { journal, lost, again: askJournal } = useJournal(wanted), [renewed, setRenewed] = useState(false)
  const onLost = useCallback(() => { if (!renewed) { setRenewed(true); askJournal() } }, [askJournal, renewed])
  if (problem) return <ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} />
  if (!shelf || (wanted && !journal && !lost)) return <Waiting />
  const { studio } = shelf, cards = journal?.cards ?? [], some = cards.length + studio.stubs.length + studio.festivals.length > 0
  return (
    <>
      {lost && !journal && <Alert tone="warning"><p>Your Journal cards could not be loaded. Everything else is here.</p><Button size="sm" variant="outline" className="mt-2" onClick={askJournal}>Try again</Button></Alert>}
      {!some ? <Beginning onMake={onMake} /> : front === 'shelves' ? <Rows cards={cards} studio={studio} onLost={onLost} /> : <Wall cards={cards} studio={studio} onLost={onLost} />}
      <FromShows cards={cards} journal={journal} studio={studio} />
    </>
  )
}

const Waiting = () => (
  <div className="jg-wall" role="status" aria-label="Opening Studio">{[0, 1, 2].map((i) => <div key={i} className="jg-pin" data-n={i}><Skeleton className="aspect-[4/5] w-full rounded-sm" /></div>)}</div>
)

type Parts = { cards: Journal['cards']; studio: NonNullable<ReturnType<typeof useShelf>['shelf']>['studio']; onLost: () => void }
const turnOf = (key: string, most = 2) => ({ '--jg-turn': `${(((hash(key) % 37) - 18) / 18) * most}deg` }) as React.CSSProperties

function Wall({ cards, studio, onLost }: Parts) {
  const wall = useMemo(() => wallOf(cards, studio), [cards, studio]), years = wall.map(([year, hung]) => [year, hung.length] as [string, number])
  return wall.map(([year, hung]) => (
    <section key={year} className="jg-yearly" data-year={year}>
      <h2>{wall.length > 2 ? <YearMenu year={year} years={years} of={['piece', 'pieces']} onJump={(next) => document.querySelector(`[data-year="${next}"]`)?.scrollIntoView({ block: 'start' })} /> : year}</h2>
      <div className="jg-wall">{cellsOf(hung).map((cell, i) => <Pin key={cell.key} cell={cell} n={i % 7} onLost={onLost} />)}</div>
    </section>
  ))
}

/** One place on the wall: a night's card with the stub tucked under its edge, a few stubs, or a festival. */
function Pin({ cell, n, onLost }: { cell: Cell; n: number; onLost: () => void }) {
  if (cell.kind === 'festival') return <StudioLink to={{ at: 'festival', id: cell.festival.id }} className="jg-pin" data-n={n} style={turnOf(cell.key)}><PosterPicture festival={cell.festival.document} /></StudioLink>
  if (cell.kind === 'stubs') return (
    <div className="jg-pin st-few" data-n={n} style={turnOf(cell.key, 1)}>
      {cell.stubs.map((stub) => <StudioLink key={stub.id} to={{ at: 'stub', id: stub.id }} style={turnOf(stub.id)}><TicketPicture {...stub} /></StudioLink>)}
    </div>
  )
  const { card, stub } = cell
  return (
    <div className="jg-pin st-night" data-n={n} style={turnOf(cell.key)}>
      <JournalLink to={{ at: 'card', id: card.id }}><CardPicture id={card.id} url={card.previewUrl} facts={card.facts} onLost={onLost} /></JournalLink>
      {stub && <StudioLink to={{ at: 'stub', id: stub.id }} className="st-tucked" style={turnOf(stub.id, 5)}><TicketPicture {...stub} /></StudioLink>}
    </div>
  )
}

/** The other proposal: a row for each kind, the newest first. */
function Rows({ cards, studio: { stubs, festivals }, onLost }: Parts) {
  const row = (shown: Shown, title: string, count: number, children: React.ReactNode) => count > 0 && (
    <section className="st-row">
      <h2><StudioLink to={{ at: 'studio', shown }}>{title}<small>{count}</small></StudioLink></h2>
      <ul data-kind={shown}>{children}</ul>
    </section>
  )
  return (
    <>
      {row('journal', 'Journal', cards.length, cards.slice(0, 12).map((card) => <li key={card.id}><JournalLink to={{ at: 'card', id: card.id }}><CardPicture id={card.id} url={card.previewUrl} facts={card.facts} onLost={onLost} /></JournalLink></li>))}
      {row('stubs', 'Ticket stubs', stubs.length, stubs.slice(0, 12).map((stub) => <li key={stub.id}><StudioLink to={{ at: 'stub', id: stub.id }}><TicketPicture {...stub} /></StudioLink></li>))}
      {row('festivals', 'Festivals', festivals.length, festivals.slice(0, 12).map(({ id, document }) => <li key={id}><StudioLink to={{ at: 'festival', id }}><PosterPicture festival={document} /></StudioLink></li>))}
    </>
  )
}

function Beginning({ onMake }: { onMake: () => void }) {
  const { journal } = useStudioHost()
  return (
    <section className="st-beginning">
      <NewFestivalSheet decorative />
      <h2>Make something from the nights you went to.</h2>
      <p>{journal ? 'A card, a ticket stub, or a festival' : 'A ticket stub, or a festival'} that exists only here. Only you can see them.</p>
      <Button onClick={onMake}><Plus aria-hidden="true" />Make the first one</Button>
    </section>
  )
}

/** The shows that still have something to be made from them. */
function FromShows({ cards, journal, studio }: { cards: Journal['cards']; journal: Journal | null; studio: Parts['studio'] }) {
  const { go } = useStudioHost(), { go: goTo } = useJournalHost(), [night, setNight] = useState<Night | null>(null)
  const whole = useMemo(() => wholeTickets(studio), [studio])
  const nights = useMemo(() => {
    const carded = new Set(cards.map(({ showId }) => showId)), untorn = new Set(whole.map(({ showId }) => showId))
    return studio.shows.filter(({ showId }) => (journal && !carded.has(showId)) || untorn.has(showId)).slice(0, 12)
      .map(({ showId, facts, posterUrl }) => ({ key: showId, showId, facts, posterUrl, card: Boolean(journal) && !carded.has(showId), ticket: untorn.has(showId) }))
  }, [cards, journal, studio, whole])
  if (!nights.length) return null
  return (
    <section className="jg-nights">
      <h2>From your shows</h2>
      <ul>
        {nights.map(({ card, ticket, ...one }) => (
          <li key={one.key}><button type="button" onClick={() => (card && ticket ? setNight(one) : card ? goTo({ at: 'new', showId: one.showId }) : go({ at: 'ticket', showId: one.showId }))}>
            <span className="jg-waiting"><NightPicture night={one} /><i aria-hidden="true">{ticket && !card ? <Ticket /> : card && !ticket ? <NotebookPen /> : <Plus />}</i></span>
            <b>{one.facts.showName}</b><small>{dayWords(one.facts.day).long}</small>
          </button></li>
        ))}
      </ul>
      {night && <NightDialog night={night} ticket={whole.find(({ showId }) => showId === night.showId)} onClose={() => setNight(null)} />}
    </section>
  )
}
