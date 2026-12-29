'use client'

// Showdown (FT-0394), "Help me choose" in the Hall of Fame editor (DEC-929): two experiences from the member's own history, "which would you
// rather relive?", a round of about ten, and a few suggested favorites at the end, which the member may add to their list or not. The engine is
// lib/showdown/engine.ts; this is only its interface, for the one category the editor shows. Keeping the answers is passed in, so the same component
// runs on synthetic data in the UI Kit, where nothing is saved.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Plus, RotateCcw, Undo2 } from 'lucide-react'
import { PickArt } from '@/components/member/PickArt'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button } from '@/components/ui/button'
import { ProgressBar } from '@/components/ui/progress'
import { YearSelector } from '@/components/ui/year-selector'
import { HALL_OF_FAME_LIMIT, type LiveEntry } from '@/lib/hall-of-fame'
import { nextPair, roundOf, suggestions, type Outcome } from '@/lib/showdown/engine'
import { poolOf, showdownItem, yearsOf, type ShowdownItem } from '@/lib/showdown/items'
import { freshCategory, nextRound, restarted, withAnswer, withoutLast, type CategoryState, type ShowdownCategory } from '@/lib/showdown/state'
import '@/components/member/hall-of-fame.css'
import './showdown.css'

const WORDS: Record<ShowdownCategory, { many: string; question: string }> = {
  concerts: { many: 'concerts', question: 'Which concert would you rather relive?' },
  sets: { many: 'sets', question: 'Which set would you rather relive?' },
  festivals: { many: 'festivals', question: 'Which festival would you rather relive?' },
}

interface Props {
  category: ShowdownCategory
  /** Everything of the category the member may choose from (the editor's own list). */
  entries: readonly LiveEntry[]
  /** The answers kept so far; absent: none yet. */
  state?: CategoryState
  /** The answers changed. */
  onState: (next: CategoryState) => void
  /** The last answers could not be saved. */
  failed?: boolean
  /** The keys on the member's list now, and whether it has room. */
  chosen: ReadonlySet<string>
  full: boolean
  onAdd: (entry: LiveEntry) => void
}

type View = 'start' | 'compare' | 'results'

export function Showdown({ category, entries, state = freshCategory(), onState, failed = false, chosen, full, onAdd }: Props) {
  const [view, setView] = useState<View>('start')
  const heading = useRef<HTMLHeadingElement>(null)
  const all = useMemo(() => entries.map(showdownItem), [entries])
  const pool = useMemo(() => poolOf(all, state.pool).map((item) => item.key), [all, state.pool])
  const byKey = useMemo(() => new Map(all.map((item) => [item.key, item])), [all])
  const round = roundOf(state.answers.length, state.roundStart, state.roundLength)
  /** The two that are asked next; the start shows them as what is waiting. */
  const pair = view === 'results' ? null : nextPair(pool, state.answers, state.seed)
  const suggested = useMemo(() => suggestions(pool, state.answers), [pool, state.answers])
  // A year with one experience has nothing to compare, so it is not offered.
  const years = yearsOf(all).filter((year) => poolOf(all, year).length > 1)
  const { many, question } = WORDS[category]

  // Each step replaces the last one whole, so the focus goes to its heading instead of being lost with the button that was pressed.
  const go = (next: View) => setView(next)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [view])

  const answer = (outcome: Outcome) => {
    if (!pair) return
    const next = withAnswer(state, { first: pair[0], second: pair[1], outcome })
    onState(next)
    if (roundOf(next.answers.length, next.roundStart, next.roundLength).done) go('results')
  }

  return (
    <div className="showdown">
      {failed && <p className="showdown-note" role="alert">Your last answers could not be saved. They are kept here; the next answer tries again.</p>}

      {view === 'start' && (
        <section className="showdown-start">
          {pair && <Duel items={pair.map((key) => byKey.get(key)!)} />}
          <h3 ref={heading} tabIndex={-1}>{question}</h3>
          <p>{state.roundLength} quick choices between two. Then you get a few suggestions, and you decide what goes on your list. Only you see your answers.</p>
          {years.length > 0 && yearsOf(all).length > 1 && (
            <YearSelector years={years} value={state.pool} allTime="All years" label="Years to choose from" className="showdown-years"
              onValueChange={(value) => { if (value !== state.pool) onState({ ...state, pool: value, roundStart: state.answers.length }) }} />
          )}
          {pool.length < 2 ? <p className="showdown-note">Choose a year with at least two {many}.</p> : (
            <div className="showdown-actions">
              <Button type="button" onClick={() => { if (round.done) onState(nextRound(state)); go('compare') }}>
                {round.answered > 0 && !round.done ? `Resume (${round.answered} of ${round.length})` : state.answers.length > 0 ? 'New round' : 'Start'}
              </Button>
              {suggested.length > 0 && <Button type="button" variant="outline" onClick={() => go('results')}>See suggestions</Button>}
            </div>
          )}
        </section>
      )}

      {view === 'compare' && pair && (
        <section className="showdown-compare">
          <div className="showdown-head">
            <h3 ref={heading} tabIndex={-1}>{question}</h3>
            <span className="showdown-count" aria-live="polite">{Math.min(round.answered + 1, round.length)} of {round.length}</span>
            <ProgressBar decorative size="sm" value={round.answered} max={round.length} />
          </div>
          {/* Keyed by side: the focus stays where the member answered. */}
          <div className="showdown-pair" data-round={category === 'sets' ? '' : undefined}>
            {pair.map((key, side) => <Choice key={side} item={byKey.get(key)!} onPick={() => answer(side === 0 ? 'first' : 'second')} />)}
            <span className="showdown-or" aria-hidden="true">or</span>
          </div>
          <Button type="button" variant="outline" onClick={() => answer('tie')}>Too close to call</Button>
          <div className="showdown-tools">
            <Button type="button" variant="ghost" disabled={round.answered === 0} onClick={() => onState(withoutLast(state))}><Undo2 aria-hidden="true" />Undo</Button>
            <Button type="button" variant="ghost" onClick={() => go('start')}>Stop for now</Button>
          </div>
        </section>
      )}

      {view === 'results' && (
        <section className="showdown-results">
          <div className="showdown-head">
            <h3 ref={heading} tabIndex={-1}>Suggested favorites</h3>
            <span className="showdown-count">{chosen.size} of {HALL_OF_FAME_LIMIT} on your list</span>
          </div>
          <p className="showdown-note">From your answers so far, not a ranking. Add what you like to your list, or nothing.</p>
          {suggested.length === 0 ? <p className="showdown-note">Answer a few more to get suggestions.</p> : (
            <ul className="showdown-suggestions">
              {suggested.map(({ key }) => {
                const item = byKey.get(key)!
                return (
                  <li key={key}>
                    <Row item={item} />
                    {chosen.has(item.entry.key) ? <span className="showdown-chosen"><Check aria-hidden="true" />On your list</span>
                      : <Button type="button" variant="outline" aria-label={`Add ${item.title}`} disabled={full} onClick={() => onAdd(item.entry)}><Plus aria-hidden="true" />Add</Button>}
                  </li>
                )
              })}
            </ul>
          )}
          {full && suggested.some(({ key }) => !chosen.has(byKey.get(key)!.entry.key)) && <p className="showdown-note" role="status">Your list has three. Go back and remove one to add another.</p>}
          <div className="showdown-actions">
            <Button type="button" variant="outline" onClick={() => { onState(nextRound(state)); go('compare') }}>Another round</Button>
            <Button type="button" variant="ghost" onClick={() => { onState(restarted(state)); go('start') }}><RotateCcw aria-hidden="true" />Forget my answers</Button>
          </div>
        </section>
      )}
    </div>
  )
}

/** Its picture: a set by the artists who played it, like everywhere in Top Picks; a concert or festival by its poster. */
function Picture({ item, sizes, eager }: { item: ShowdownItem; sizes: string; eager?: boolean }) {
  return item.entry.kind === 'set' ? <span className="showdown-face" data-round="round"><PickArt entry={item.entry} sizes={sizes} /></span>
    : <ProfilePoster show={{ ...item.show, poster_url: item.art }} sizes={sizes} eager={eager} />
}

/** What is waiting: the first two, side by side. Decorative; the round names them. */
function Duel({ items }: { items: readonly ShowdownItem[] }) {
  return (
    <div className="showdown-duel" aria-hidden="true">
      {items.map((item) => <span key={item.key}><Picture item={item} sizes="120px" eager /></span>)}
      <span className="showdown-or">or</span>
    </div>
  )
}

function Words({ item }: { item: ShowdownItem }) {
  return (
    <span className="showdown-words">
      <span className="showdown-title">{item.title}</span>
      <span className="showdown-detail">{item.detail}</span>
    </span>
  )
}

/** One side of the comparison: the picture, what it was, and the button that picks it. */
function Choice({ item, onPick }: { item: ShowdownItem; onPick: () => void }) {
  return (
    <button type="button" className="showdown-choice" onClick={onPick} aria-label={`${item.title}, ${item.detail}`}>
      <Picture item={item} sizes="(min-width: 640px) 220px, 40vw" eager />
      <Words item={item} />
    </button>
  )
}

function Row({ item }: { item: ShowdownItem }) {
  return <span className="showdown-row"><Picture item={item} sizes="56px" /><Words item={item} /></span>
}
