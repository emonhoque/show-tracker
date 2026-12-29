'use client'

import { useEffect, type ReactNode } from 'react'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { StudioLink, type Shown } from '@/components/studio/StudioHost'

/** The row holds the newest of its kind; behind "All" is the page of that kind with every one. */
const NEWEST = 12
/** Where each row was left, by its newest piece: back from a card the row stands as before, and after something new it begins there. */
const left = new Map<string, number>()

/** One kind on the front page: its heading, and its newest pieces side by side in one row that scrolls by itself. A kind without anything is not there. */
export function CollectionRow<T extends { id: string }>({ shown, title, all, children }: { shown: Shown; title: string; all: readonly T[]; children: (one: T) => ReactNode }) {
  const first = all[0]?.id, count = all.length, { hold, row, ...rail } = useRail(`${first}${count}`), { ends } = rail
  useEffect(() => { row?.scrollTo({ left: left.get(first) ?? 0, behavior: 'instant' }) }, [row, first, count])
  if (!count) return null
  const more = ends.start || ends.end, every = { to: { at: 'studio', shown } as const, 'aria-label': `All ${count}, ${title}` }
  return (
    <section className="st-section" data-kind={shown}>
      <div>
        <h2>{title}</h2>
        {(more || count > NEWEST) && <StudioLink {...every}>All {count}</StudioLink>}
        <RailSteps rail={rail} of={title} />
      </div>
      <ul ref={hold} className="st-row" onScroll={(event) => { left.set(first, event.currentTarget.scrollLeft) }}>
        {all.slice(0, NEWEST).map((one) => <li key={one.id}>{children(one)}</li>)}
        {count > NEWEST && <li className="st-rest"><StudioLink {...every}>All {count}</StudioLink></li>}
      </ul>
    </section>
  )
}
