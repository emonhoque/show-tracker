'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { StudioLink, type Shown } from '@/components/studio/StudioHost'
import { IconButton } from '@/components/ui/button'

/** The row holds the newest of its kind; behind "All" is the page of that kind with every one. */
const NEWEST = 12
/** Where each row was left, by its newest piece: back from a card the row stands as before, and after something new it begins there. */
const left = new Map<string, number>()

/** One kind on the front page: its heading, and its newest pieces side by side in one row that scrolls by itself. A kind without anything is not there. */
export function CollectionRow<T extends { id: string }>({ shown, title, all, children }: { shown: Shown; title: string; all: readonly T[]; children: (one: T) => ReactNode }) {
  const list = useRef<HTMLUListElement>(null), [ends, setEnds] = useState({ start: false, end: false }), first = all[0]?.id, count = all.length
  const check = useCallback(() => {
    const { scrollLeft, clientWidth, scrollWidth } = list.current!, start = scrollLeft > 4, end = scrollLeft + clientWidth < scrollWidth - 4
    left.set(first, scrollLeft)
    setEnds((now) => (now.start === start && now.end === end ? now : { start, end }))
  }, [first])
  useEffect(() => {
    const row = list.current
    if (!row) return
    row.scrollLeft = left.get(first) ?? 0
    // The first call comes at once.
    const sized = new ResizeObserver(check)
    sized.observe(row)
    return () => sized.disconnect()
  }, [check, first, count])
  if (!count) return null
  const more = ends.start || ends.end, every = { to: { at: 'studio', shown } as const, 'aria-label': `All ${count}, ${title}` }
  const move = (by: 1 | -1) => list.current!.scrollBy({ left: by * list.current!.clientWidth * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  return (
    <section className="st-section" data-kind={shown}>
      <div>
        <h2>{title}</h2>
        {(more || count > NEWEST) && <StudioLink {...every}>All {count}</StudioLink>}
        {/* For a mouse. Touch, trackpad and keyboard move the row themselves. */}
        {more && (
          <span className="st-steps">
            <IconButton label={`Back in ${title}`} disabled={!ends.start} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></IconButton>
            <IconButton label={`Further in ${title}`} disabled={!ends.end} onClick={() => move(1)}><ChevronRight aria-hidden="true" /></IconButton>
          </span>
        )}
      </div>
      <ul ref={list} className="st-row" onScroll={check}>
        {all.slice(0, NEWEST).map((one) => <li key={one.id}>{children(one)}</li>)}
        {count > NEWEST && <li className="st-rest"><StudioLink {...every}>All {count}</StudioLink></li>}
      </ul>
    </section>
  )
}
