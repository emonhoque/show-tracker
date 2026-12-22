'use client'

// Going to a month of the Shows list (FT-0376). The month may be further down than what is on the page: past shows not loaded yet are
// loaded up to it, upcoming cards not shown yet are shown up to it, and a month whose only shows are inside a tour or festival
// that stands under another month opens that group. Then its heading goes to the top of the screen and takes the focus.

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { PAST_PAGE, type ShowListTab } from '@/lib/show-list-filters'
import { showMonthKey, showsBeforeMonth, type MonthCount } from '@/lib/show-months'
import type { ShowListItem } from '@/lib/series'
import type { ShowLists } from '@/lib/hooks/use-show-lists'

interface UseMonthJumpOptions {
  activeTab: ShowListTab
  months: readonly MonthCount[] | null
  /** The whole list, and how many of its items are on the page. */
  items: readonly ShowListItem[]
  shown: number
  showThrough: (count: number) => void
  lists: Pick<ShowLists, 'pastShowsPagination' | 'loadingMore' | 'loadPastThrough'>
  expandedSeries: ReadonlySet<string>
  setExpandedSeries: Dispatch<SetStateAction<Set<string>>>
}

const showsOf = (item: ShowListItem) => (item.kind === 'series' ? item.shows : [item.show])

export function useMonthJump({ activeTab, months, items, shown, showThrough, lists, expandedSeries, setExpandedSeries }: UseMonthJumpOptions) {
  const [target, setTarget] = useState<{ tab: ShowListTab; month: string } | null>(null)
  const { pastShowsPagination, loadingMore, loadPastThrough } = lists
  const headed = (month: string) => items.findIndex((item) => showMonthKey(showsOf(item)[0]) === month)

  const goTo = (month: string) => {
    setTarget({ tab: activeTab, month })
    const count = months?.find((entry) => entry.month === month)
    if (activeTab === 'past' && months && count && headed(month) < 0) {
      const last = Math.ceil((showsBeforeMonth(months, month) + count.shows) / PAST_PAGE)
      loadPastThrough(Math.min(last, Math.max(pastShowsPagination.totalPages, 1)))
    }
  }

  // Runs after each render that could bring the month closer, until it is there.
  useEffect(() => {
    if (!target || loadingMore) return
    const { month, tab } = target
    const heading = headed(month)
    const at = heading >= 0 ? heading : items.findIndex((item) => showsOf(item).some((show) => showMonthKey(show) === month))
    if (tab === activeTab && at >= shown) return showThrough(at + 1)
    const item = tab === activeTab ? items[at] : undefined
    if (item?.kind === 'series' && heading < 0) {
      const key = `${tab}:${item.series.id}`
      if (!expandedSeries.has(key)) return setExpandedSeries((open) => new Set(open).add(key))
    }
    const frame = requestAnimationFrame(() => {
      const found = item && (heading >= 0
        ? document.querySelector<HTMLElement>(`.show-month[data-month="${month}"]`)
        : document.getElementById(`show-${showsOf(item).find((show) => showMonthKey(show) === month)!.id}`))
      if (found) {
        found.scrollIntoView({ block: 'start' })
        found.tabIndex = -1
        found.focus({ preventScroll: true })
      }
      setTarget(null)
    })
    return () => cancelAnimationFrame(frame)
  })

  return { goTo, going: loadingMore && target?.tab === activeTab ? target.month : null }
}
