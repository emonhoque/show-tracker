'use client'

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { typedLabel } from '@/components/journal/fonts'
import { JournalLink } from '@/components/journal/JournalHost'
import { YearMenu } from '@/components/journal/YearMenu'
import { IconButton } from '@/components/ui/button'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import type { CardSummary } from '@/lib/journal/client'
import { dayWords } from '@/lib/journal/facts'

// The cards as records in a crate, flipped through by scrolling sideways, with two buttons or with the arrow keys. Only those near the front are
// on the page.

const BEHIND = 6
const BEFORE = 2
/** The card that was in front when the crate was left: it is in front again on the way back. */
let front: string | null = null

export function Crate({ cards, years, onLost }: { cards: readonly CardSummary[]; years: readonly [string, number][]; onLost: () => void }) {
  const calm = useMediaQuery('(prefers-reduced-motion: reduce)'), scroller = useRef<HTMLDivElement>(null), deck = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(() => Math.max(0, cards.findIndex(({ id }) => id === front)))
  const card = cards[Math.min(at, cards.length - 1)], first = Math.max(0, at - BEFORE)

  const place = useCallback(() => {
    const box = scroller.current
    if (!box?.clientWidth) return
    const now = box.scrollLeft / box.clientWidth, near = Math.min(cards.length - 1, Math.max(0, Math.round(now)))
    for (const one of deck.current!.querySelectorAll<HTMLElement>('[data-at]')) {
      const i = Number(one.dataset.at), d = calm ? i - near : i - now, back = Math.min(d, BEHIND)
      const seen = d >= 0 ? Math.min(1, Math.max(0, BEHIND - d)) : calm ? 0 : Math.min(1, Math.max(0, 1.25 + d * 1.25))
      one.style.visibility = seen ? 'visible' : 'hidden'
      one.style.opacity = String(seen)
      one.style.zIndex = String(100 - (i - first))
      one.style.transform = d >= 0 ? `translateY(${-d * 38}px) scale(${1 - back * 0.05})` : `translateY(${-d * 34}%) rotateX(${d * 74}deg) scale(${1 - d * 0.05})`
      one.style.filter = d > 0.02 ? `brightness(${1 - back * 0.08})` : ''
    }
    setAt(near)
  }, [calm, cards.length, first])
  const goTo = useCallback((index: number, smoothly = false) => { const box = scroller.current; box?.scrollTo({ left: index * box.clientWidth, behavior: smoothly && !calm ? 'smooth' : 'instant' }) }, [calm])

  const started = useRef(false)
  useLayoutEffect(() => { if (!started.current) { started.current = true; goTo(at) } }, [at, goTo])
  useLayoutEffect(() => { place(); front = card?.id ?? null }, [place, card])
  useLayoutEffect(() => {
    // Another width moves every card's place in the scroller.
    const box = scroller.current!, observer = new ResizeObserver(() => { const index = cards.findIndex(({ id }) => id === front); goTo(Math.max(0, index)); place() })
    observer.observe(box)
    return () => observer.disconnect()
  }, [cards, goTo, place])

  const frame = useRef(0)
  const step = (by: number) => goTo(Math.min(cards.length - 1, Math.max(0, at + by)), true)
  const key = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (by) { event.preventDefault(); step(by) }
  }
  const year = card.facts.day.slice(0, 4)
  return (
    <section className="jg-crate" aria-label="Your cards, the newest in front">
      <div ref={scroller} className="jg-flip" tabIndex={0} role="group" aria-label="Crate. Use the arrow keys to flip through the cards." onKeyDown={key} onScroll={() => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(place) }}>
        <div ref={deck} className="jg-deck">
          {cards.slice(first, at + BEHIND + 1).map((one, offset) => {
            const i = first + offset
            return <JournalLink key={one.id} to={{ at: 'card', id: one.id }} className="jg-record" data-at={i} tabIndex={i === at ? 0 : -1} aria-hidden={i !== at}><CardPicture id={one.id} url={one.previewUrl} facts={one.facts} eager onLost={onLost} /></JournalLink>
          })}
          <div className="jg-box">{years.length > 2 ? <YearMenu className={typedLabel} year={year} years={years} onJump={(next) => goTo(cards.findIndex(({ facts }) => facts.day.startsWith(next)))} /> : <b className={typedLabel}>{year}</b>}</div>
        </div>
        {cards.map(({ id }) => <i key={id} />)}
      </div>
      <div className="jg-turner">
        <IconButton label="Newer card" disabled={at === 0} onClick={() => step(-1)}><ChevronLeft /></IconButton>
        <p aria-live="polite"><b>{card.facts.showName}</b><small>{dayWords(card.facts.day).long}</small></p>
        <IconButton label="Older card" disabled={at === cards.length - 1} onClick={() => step(1)}><ChevronRight /></IconButton>
      </div>
    </section>
  )
}
