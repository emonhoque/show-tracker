'use client'

// Going to a month of the Upcoming list (FT-0376). The month may be further down than what is on the page: cards not shown yet are
// shown up to it, and a month whose only shows are inside a tour or festival that stands under another month opens that group.
// Then its heading goes to the top of the screen and takes the focus.

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { showMonthKey } from '@/lib/show-months'
import type { ShowListItem } from '@/lib/series'

interface UseMonthJumpOptions {
  /** The whole list, and how many of its items are on the page. */
  items: readonly ShowListItem[]
  shown: number
  showThrough: (count: number) => void
  expandedSeries: ReadonlySet<string>
  setExpandedSeries: Dispatch<SetStateAction<Set<string>>>
  /** The month the page was opened at (a month link on Home), gone to once when the list is there. */
  arrival: string | null
  ready: boolean
}

const showsOf = (item: ShowListItem) => (item.kind === 'series' ? item.shows : [item.show])

export function useMonthJump({ items, shown, showThrough, expandedSeries, setExpandedSeries, arrival, ready }: UseMonthJumpOptions) {
  const [target, setTarget] = useState(arrival)

  // Runs after each render that could bring the month closer, until it is there.
  useEffect(() => {
    if (!target || !ready) return
    const heading = items.findIndex((item) => showMonthKey(showsOf(item)[0]) === target)
    const at = heading >= 0 ? heading : items.findIndex((item) => showsOf(item).some((show) => showMonthKey(show) === target))
    if (at >= shown) return showThrough(at + 1)
    const item = items[at]
    if (item?.kind === 'series' && heading < 0) {
      const key = `upcoming:${item.series.id}`
      if (!expandedSeries.has(key)) return setExpandedSeries((open) => new Set(open).add(key))
    }
    const frame = requestAnimationFrame(() => {
      const found = item && (heading >= 0
        ? document.querySelector<HTMLElement>(`.show-month[data-month="${target}"]`)
        : document.getElementById(`show-${showsOf(item).find((show) => showMonthKey(show) === target)!.id}`))
      if (found) {
        found.scrollIntoView({ block: 'start' })
        found.tabIndex = -1
        found.focus({ preventScroll: true })
      }
      setTarget(null)
    })
    return () => cancelAnimationFrame(frame)
  })

  return { goTo: setTarget }
}
