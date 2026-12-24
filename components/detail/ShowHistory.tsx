'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useGradualCount } from '@/lib/hooks/use-progressive-reveal'
import { useRemembered } from '@/lib/page-memory'
import { ActionButton } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { showYear } from '@/lib/show-calendar'
import './detail.css'

/**
 * Rows rendered at once (MAINT-15 part B). Every past show is listed: further rows render as the list scrolls into view,
 * or with the button below it. This is rendering only; nothing is left out of the list or its counts.
 */
export const HISTORY_BATCH = 50
/** Of those, the rows drawn with the page itself; the others follow a moment later (use-progressive-reveal.ts). */
const FIRST_ROWS = 10
/** The query parameter that keeps the personal filter in the address, so Back returns to it. Never saved. */
export const HISTORY_PARAM = 'history'

export interface YearShowGroup<T> {
  year: number
  totalCount: number
  shows: T[]
}

/**
 * Orders past shows newest first and groups them by Eastern year. Each year's count is that year's number of listed
 * shows, including rows not rendered yet (`limit`).
 */
export function groupPastShows<T extends { date_time: string }>(
  shows: readonly T[],
  limit = Number.POSITIVE_INFINITY,
): {
  groups: YearShowGroup<T>[]
  totalCount: number
  remaining: number
} {
  const sorted = [...shows].sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time))
  const totalsByYear = new Map<number, number>()
  for (const show of sorted) {
    const year = showYear(show.date_time)
    totalsByYear.set(year, (totalsByYear.get(year) ?? 0) + 1)
  }

  const visible = sorted.slice(0, limit)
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

  return { groups, totalCount: sorted.length, remaining: sorted.length - visible.length }
}

export const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`

/**
 * Keeps the filter in the address without a navigation. The state must be `null`: Next then copies its own entry data
 * onto it and updates useSearchParams. Passing `history.state` back looks like the router's own write, which it ignores,
 * leaving the address changed and the control stuck.
 */
function writeFilter(mine: boolean) {
  const url = new URL(window.location.href)
  if (mine) url.searchParams.set(HISTORY_PARAM, 'mine')
  else url.searchParams.delete(HISTORY_PARAM)
  window.history.replaceState(null, '', url)
}

/**
 * Narrows the history on this page to the viewer's own shows and goes there: the list's heading is scrolled into view and takes the
 * focus, so a keyboard or a screen reader continues from the list.
 */
export function openMyHistory(headingId: string) {
  writeFilter(true)
  const heading = document.getElementById(headingId)
  if (!heading) return
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}

/** Whether the address asks for the viewer's own history. */
export function useMineFilter(): boolean {
  return useSearchParams().get(HISTORY_PARAM) === 'mine'
}

/** All shows, or the viewer's own label. The choice is kept in the address. */
export function HistoryFilter({ title, unit = 'show', label, mine }: { title: string; unit?: string; label: string; mine: boolean }) {
  return (
    <SegmentedControl
      label={`Filter ${title.toLowerCase()}`}
      value={mine ? 'mine' : 'all'}
      onValueChange={(next) => writeFilter(next === 'mine')}
      options={[{ value: 'all', label: `All ${unit}s` }, { value: 'mine', label }]}
    />
  )
}

/**
 * Year-grouped past show history (MAINT-15 part B; replaces the six-show preview of MAINT-13B §5.4). Every past show is
 * listed, newest first. With `personal`, a two-choice filter (All shows, or the viewer's own label) narrows the list;
 * year headings and the total count what is listed.
 */
export function ShowHistory<T extends { id: string; date_time: string }>({
  shows,
  title = 'Past shows',
  unit = 'show',
  renderShow,
  personal,
  headingId: givenId,
}: {
  shows: readonly T[]
  title?: string
  unit?: string
  renderShow: (show: T) => ReactNode
  /** The viewer's own filter: its label ("Seen by me", "I went"), which shows match, and the text when none does. */
  personal?: { label: string; matches: (show: T) => boolean; emptyText: string }
  /** Set where something else on the page leads to the list (`openMyHistory`). */
  headingId?: string
}) {
  const asked = useMineFilter()
  const mine = Boolean(personal) && asked
  const listed = mine && personal ? shows.filter(personal.matches) : shows
  // The rows already revealed come back with Back.
  const [limit, setLimit] = useRemembered(`history:${title}`, { key: '', count: HISTORY_BATCH })
  const [restored] = useState(limit.key ? limit.count : null)
  const filterKey = mine ? 'mine' : 'all'
  // A new filter starts from the first rows again (adjusted during render, not in an effect).
  if (limit.key !== filterKey) setLimit({ key: filterKey, count: HISTORY_BATCH })
  const ownId = useId()
  const headingId = givenId ?? ownId
  const listId = useId()
  const sentinel = useRef<HTMLDivElement>(null)
  const { count: drawn, filling, jump } = useGradualCount(Math.min(listed.length, limit.count), { list: filterKey, first: FIRST_ROWS, restored })
  const { groups, totalCount } = groupPastShows(listed, drawn)
  const remaining = filling ? 0 : totalCount - drawn
  const more = () => {
    jump(limit.count + HISTORY_BATCH)
    setLimit((current) => ({ ...current, count: current.count + HISTORY_BATCH }))
  }

  // More rows render as the end of the list approaches; the button does the same for keyboard and assistive technology.
  useEffect(() => {
    const node = sentinel.current
    if (!node || remaining === 0 || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => ({ ...current, count: current.count + HISTORY_BATCH }))
    }, { rootMargin: '600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [remaining, setLimit])

  const count = mine ? `${totalCount} of ${plural(shows.length, unit)}` : plural(totalCount, unit)
  return (
    <section className="detail-section" aria-labelledby={headingId}>
      <div className="detail-section-head">
        <h2 id={headingId} tabIndex={givenId ? -1 : undefined}>{title}</h2>
        <span className="detail-count" aria-live="polite">{count}</span>
      </div>
      {personal && <HistoryFilter title={title} unit={unit} label={personal.label} mine={mine} />}
      {totalCount === 0 && personal ? (
        <p className="detail-quiet">{personal.emptyText}</p>
      ) : (
        <div id={listId} className="detail-history-years">
          {groups.map((group) => (
            <div key={group.year} className="detail-year">
              <h3>
                {group.year} <span>{plural(group.totalCount, unit)}</span>
              </h3>
              <div className="show-list">{group.shows.map((show) => renderShow(show))}</div>
            </div>
          ))}
        </div>
      )}
      {remaining > 0 && (
        <>
          <div ref={sentinel} aria-hidden="true" />
          <ActionButton type="button" className="detail-more" aria-controls={listId} onClick={more}>
            Show {Math.min(HISTORY_BATCH, remaining)} more{remaining > HISTORY_BATCH && <> <span className="detail-count">({remaining} left)</span></>}
          </ActionButton>
        </>
      )}
    </section>
  )
}
