'use client'

import { useId, useState, type ReactNode } from 'react'
import { ActionButton } from '@/components/ui/button'
import { showYear } from '@/lib/show-calendar'
import './detail.css'

export const PAST_SHOW_PREVIEW = 6

export interface YearShowGroup<T> {
  year: number
  totalCount: number
  shows: T[]
}

/**
 * Orders past shows newest first, limits to six unless `showAll` is true, and groups visible shows
 * by Eastern year while keeping each year's count across the full past history.
 */
export function groupPastShows<T extends { date_time: string }>(
  shows: readonly T[],
  showAll: boolean,
  previewLimit = PAST_SHOW_PREVIEW,
): {
  groups: YearShowGroup<T>[]
  totalCount: number
  hasMore: boolean
} {
  const sorted = [...shows].sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time))
  const totalsByYear = new Map<number, number>()
  for (const show of sorted) {
    const year = showYear(show.date_time)
    totalsByYear.set(year, (totalsByYear.get(year) ?? 0) + 1)
  }

  const visible = showAll ? sorted : sorted.slice(0, previewLimit)
  const groups: YearShowGroup<T>[] = []
  const groupByYear = new Map<number, YearShowGroup<T>>()
  for (const show of visible) {
    const year = showYear(show.date_time)
    let group = groupByYear.get(year)
    if (!group) {
      group = { year, totalCount: totalsByYear.get(year) ?? 0, shows: [] }
      groupByYear.set(year, group)
      groups.push(group)
    }
    group.shows.push(show)
  }

  return {
    groups,
    totalCount: sorted.length,
    hasMore: sorted.length > previewLimit,
  }
}

/**
 * Year-grouped past show history: newest first, six shown initially, with a button to reveal all
 * remaining shows in place.
 */
export function ShowHistory<T extends { date_time: string }>({
  shows,
  title = 'Past shows',
  unit = 'show',
  renderShow,
}: {
  shows: readonly T[]
  title?: string
  unit?: string
  renderShow: (show: T) => ReactNode
}) {
  const [showAll, setShowAll] = useState(false)
  const headingId = useId()
  const listId = useId()
  const { groups, totalCount, hasMore } = groupPastShows(shows, showAll)

  return (
    <section className="detail-section" aria-labelledby={headingId}>
      <div className="detail-section-head">
        <h2 id={headingId}>{title}</h2>
      </div>
      <div id={listId} className="detail-history-years">
        {groups.map((group) => (
          <div key={group.year} className="detail-year">
            <h3>
              {group.year}{' '}
              <span>
                {group.totalCount} {unit}
                {group.totalCount === 1 ? '' : 's'}
              </span>
            </h3>
            <div className="show-list">{group.shows.map((show) => renderShow(show))}</div>
          </div>
        ))}
      </div>
      {hasMore && (
        <ActionButton
          type="button"
          className="detail-more"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? 'Show fewer' : `Show all ${totalCount}`}
        </ActionButton>
      )}
    </section>
  )
}
