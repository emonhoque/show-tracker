'use client'

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useGradualCount } from '@/lib/hooks/use-progressive-reveal'
import { useRemembered } from '@/lib/page-memory'
import { ActionButton } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { showYear } from '@/lib/show-calendar'
import type { ShowLifecycle } from '@/lib/show-lifecycle'
import { countWords, showCounts, type ShowCounts } from '@/lib/show-lifecycle-text'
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

type Counted = Pick<ShowLifecycle, 'lifecycle_status'>

export interface YearShowGroup<T> {
  year: number
  totalCount: number
  /** The same shows, the cancelled ones apart. */
  counts: ShowCounts
  shows: T[]
}

/** Past shows newest first, in groups by year. */
function yearsOf<T extends { date_time: string; venue_time_zone?: string | null }>(shows: readonly T[]): Array<{ year: number; shows: T[] }> {
  const at = new Map(shows.map((show) => [show, Date.parse(show.date_time)]))
  const years: Array<{ year: number; shows: T[] }> = []
  for (const show of [...shows].sort((a, b) => at.get(b)! - at.get(a)!)) {
    const year = showYear(show.date_time, show.venue_time_zone)
    const group = years.at(-1)
    if (group?.year === year) group.shows.push(show)
    else years.push({ year, shows: [show] })
  }
  return years
}

/** The first `limit` of them. Each year's count is that year's number of listed shows, including rows not rendered yet. */
function firstOf<T extends Counted>(years: ReadonlyArray<{ year: number; shows: T[] }>, limit: number): YearShowGroup<T>[] {
  const groups: YearShowGroup<T>[] = []
  let left = limit
  for (const { year, shows } of years) {
    if (left <= 0) break
    groups.push({ year, totalCount: shows.length, counts: showCounts(shows), shows: left >= shows.length ? shows : shows.slice(0, left) })
    left -= shows.length
  }
  return groups
}

/** Orders past shows newest first, groups them by Eastern year and keeps the first `limit`. */
export function groupPastShows<T extends { date_time: string } & Counted>(
  shows: readonly T[],
  limit = Number.POSITIVE_INFINITY,
): {
  groups: YearShowGroup<T>[]
  totalCount: number
  remaining: number
} {
  return { groups: firstOf(yearsOf(shows), limit), totalCount: shows.length, remaining: Math.max(0, shows.length - limit) }
}

export const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`

/** Draws each row once while the page's own drawing stays the same: the rows come a few at a time, and those already there are left alone. */
function once<T extends { id: string }>(render: (show: T) => ReactNode) {
  const made = new Map<string, ReactNode>()
  return (show: T) => {
    if (!made.has(show.id)) made.set(show.id, render(show))
    return made.get(show.id)
  }
}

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
export function ShowHistory<T extends { id: string; date_time: string } & Counted>({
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
  const matches = mine && personal ? personal.matches : null
  const listed = useMemo(() => (matches ? shows.filter(matches) : shows), [shows, matches])
  // Sorted and grouped once; the rows then come a few at a time.
  const years = useMemo(() => yearsOf(listed), [listed])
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
  const groups = firstOf(years, drawn)
  const totalCount = listed.length
  const row = useMemo(() => once(renderShow), [renderShow])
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

  // What was cancelled stays listed, marked, and is counted apart from the shows that took place.
  const count = mine ? `${totalCount} of ${countWords(showCounts(shows), unit)}` : countWords(showCounts(listed), unit)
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
                {group.year} <span>{countWords(group.counts, unit)}</span>
              </h3>
              <div className="show-list">{group.shows.map((show) => row(show))}</div>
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
