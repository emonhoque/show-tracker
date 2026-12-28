'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { NotebookPen, Plus, Ticket } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { Gallery } from '@/components/journal/Gallery'
import { JournalLink, useJournalHost } from '@/components/journal/JournalHost'
import { NightPicture, type Night } from '@/components/journal/Nights'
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
import { newestFirst, wholeTickets } from '@/lib/studio/wall'
import '@/components/journal/journal.css'
import './studio.css'

const KINDS = [['all', 'Everything'], ['journal', 'Journal'], ['stubs', 'Ticket stubs'], ['festivals', 'Festivals']] as const

/** Studio, with a filter of four and nothing else to find one's way through. `onShow`: another kind was chosen, on the same page. */
export function StudioFront({ shown: asked = 'all', onShow }: { shown?: Shown; onShow: (shown: Shown) => void }) {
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
      {shown === 'journal' ? <Gallery /> : shown === 'stubs' ? <StubList /> : shown === 'festivals' ? <FestivalList /> : <Everything onMake={() => setMaking(true)} />}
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

function Everything({ onMake }: { onMake: () => void }) {
  const { journal: wanted } = useStudioHost(), { shelf, problem, again } = useShelf(), { journal, lost, again: askJournal } = useJournal(wanted), [renewed, setRenewed] = useState(false)
  const onLost = useCallback(() => { if (!renewed) { setRenewed(true); askJournal() } }, [askJournal, renewed])
  if (problem) return <ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} />
  if (!shelf || (wanted && !journal && !lost)) return <Waiting />
  const { studio } = shelf, cards = journal?.cards ?? [], some = cards.length + studio.stubs.length + studio.festivals.length > 0
  return (
    <>
      {lost && !journal && <Alert tone="warning"><p>Your Journal cards could not be loaded. Everything else is here.</p><Button size="sm" variant="outline" className="mt-2" onClick={askJournal}>Try again</Button></Alert>}
      {!some ? <Beginning onMake={onMake} /> : <Sections cards={cards} studio={studio} onLost={onLost} />}
      <FromShows cards={cards} journal={journal} studio={studio} />
    </>
  )
}

const Waiting = () => (
  <div className="jg-wall" role="status" aria-label="Opening Studio">{[0, 1, 2].map((i) => <div key={i} className="jg-pin" data-n={i}><Skeleton className="aspect-[4/5] w-full rounded-sm" /></div>)}</div>
)

type Parts = { cards: Journal['cards']; studio: NonNullable<ReturnType<typeof useShelf>['shelf']>['studio']; onLost: () => void }
const turnOf = (key: string) => ({ '--jg-turn': `${((hash(key) % 37) - 18) / 9}deg` }) as React.CSSProperties
/** The front page shows the newest of each kind; behind "All" is the page of that kind with every one. */
const NEWEST = 12

/** One section for each kind, the newest first in each. A kind of which there is nothing has no section. */
function Sections({ cards: every, studio, onLost }: Parts) {
  const { cards, stubs, festivals } = useMemo(() => newestFirst(every, studio), [every, studio])
  const section = <T,>(shown: Shown, title: string, all: readonly T[], list: (newest: readonly T[]) => React.ReactNode) => all.length > 0 && (
    <section className="st-section" data-kind={shown}>
      <div><h2>{title}</h2>{all.length > NEWEST && <StudioLink to={{ at: 'studio', shown }} aria-label={`All ${all.length}, ${title}`}>All {all.length}</StudioLink>}</div>
      {list(all.slice(0, NEWEST))}
    </section>
  )
  return (
    <>
      {section('journal', 'Journal Cards', cards, (newest) => (
        <ul className="jg-wall">{newest.map((card, i) => <li key={card.id} className="jg-pin" data-n={i % 7} style={turnOf(card.id)}><JournalLink to={{ at: 'card', id: card.id }}><CardPicture id={card.id} url={card.previewUrl} facts={card.facts} onLost={onLost} /></JournalLink></li>)}</ul>
      ))}
      {section('stubs', 'Ticket Stubs', stubs, (newest) => (
        <ul className="st-stubs">{newest.map((stub) => <li key={stub.id}><StudioLink to={{ at: 'stub', id: stub.id }}><TicketPicture {...stub} /></StudioLink></li>)}</ul>
      ))}
      {section('festivals', 'Dream Festivals', festivals, (newest) => (
        <ul className="st-festivals">{newest.map(({ id, document }) => <li key={id}><StudioLink to={{ at: 'festival', id }}><PosterPicture festival={document} /></StudioLink></li>)}</ul>
      ))}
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
