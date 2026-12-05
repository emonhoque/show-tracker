'use client'

// The Calendar view of the Shows page (Phase 5B, P5-01 to P5-08, DEC-130). A monthly grid of every performance
// (each show on its own day, never grouped), marked upcoming or past, with today highlighted, month navigation
// and a Today shortcut. Choosing a day opens an inline panel with that day's shows, each linking to its show page
// and offering the existing per-show calendar export. Months and days are show-time-zone (Eastern) calendar
// dates; the month and the chosen day live in the URL (held by the Shows page) so Back returns to them.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/state-panel'
import { ExportToCalendar } from '@/components/ExportToCalendar'
import { hasShowStarted } from '@/lib/attendance'
import { groupShowsByDay, monthGrid, shiftMonth, showDay, showMonthOf } from '@/lib/show-calendar'
import { showPath } from '@/lib/show-share'
import { formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'
import './show-calendar.css'

const weekdays = [
  ['Sunday', 'Sun'], ['Monday', 'Mon'], ['Tuesday', 'Tue'], ['Wednesday', 'Wed'],
  ['Thursday', 'Thu'], ['Friday', 'Fri'], ['Saturday', 'Sat'],
] as const

// Calendar dates carry no time zone: format them as UTC so the browser's zone can never move them.
const utcDate = (day: string) => new Date(`${day.length === 7 ? day + '-01' : day}T00:00:00Z`)
const monthLabel = (month: string) => utcDate(month).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayLabel = (day: string) => utcDate(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const shortDayLabel = (day: string) => utcDate(day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

interface Props {
  /** `yyyy-MM` being shown. */
  month: string
  /** The chosen `yyyy-MM-dd` inside `month`, or null. */
  day: string | null
  onMonthChange: (month: string) => void
  onDayChange: (day: string | null) => void
}

export function ShowCalendar({ month, day, onMonthChange, onDayChange }: Props) {
  const [loaded, setLoaded] = useState<{ month: string; shows: Show[] } | null>(null)
  const [failedMonth, setFailedMonth] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const panelRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(async () => {
      if (request.signal.aborted) return
      try {
        const response = await fetch(`/api/shows/month?month=${month}`, { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
        if (!response.ok) throw new Error('Could not load the month')
        const data = await response.json() as { shows?: Show[] }
        if (request.signal.aborted) return
        setLoaded({ month, shows: Array.isArray(data.shows) ? data.shows : [] })
        setFailedMonth(null)
      } catch (error) {
        if (request.signal.aborted) return
        console.error('Error loading calendar month:', error)
        setFailedMonth(month)
      }
    })
    return () => request.abort()
  }, [month, attempt])

  const shows = loaded?.month === month ? loaded.shows : null
  const failed = failedMonth === month && shows === null
  const byDay = useMemo(() => groupShowsByDay(shows ?? []), [shows])
  const weeks = useMemo(() => monthGrid(month), [month])
  const today = showDay(new Date())
  const currentMonth = showMonthOf(new Date())
  const dayShows = day ? byDay.get(day) ?? [] : []

  // Bring the panel into view after a day is chosen (on a phone it opens below the fold).
  useEffect(() => {
    if (!day || !shows) return
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [day, shows])

  return (
    <div className="cal">
      <div className="cal-head">
        <ActionButton type="button" iconOnly aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}>
          <ChevronLeft aria-hidden="true" />
        </ActionButton>
        <h2 className="cal-title" aria-live="polite">{monthLabel(month)}</h2>
        <ActionButton type="button" iconOnly aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}>
          <ChevronRight aria-hidden="true" />
        </ActionButton>
        <ActionButton type="button" className="cal-today" disabled={month === currentMonth} onClick={() => onMonthChange(currentMonth)}>
          Today
        </ActionButton>
      </div>

      {failed ? (
        <ErrorState title="Could not load this month" onRetry={() => setAttempt(count => count + 1)} />
      ) : (
        <>
          <p role="status" className="cal-summary">
            {shows === null ? 'Loading shows…' : shows.length === 0 ? `No shows in ${monthLabel(month)}.` : `${plural(shows.length, 'show')} in ${monthLabel(month)}.`}
          </p>
          <table className="cal-grid" aria-busy={shows === null}>
            <caption className="sr-only">{monthLabel(month)}: days with shows are buttons that list that day&rsquo;s shows below.</caption>
            <thead>
              <tr>{weekdays.map(([name, short]) => <th key={name} scope="col" abbr={name}>{short}</th>)}</tr>
            </thead>
            <tbody>
              {weeks.map((week, index) => (
                <tr key={index}>
                  {week.map((cell, column) => {
                    if (!cell) return <td key={column} className="cal-cell" data-blank="" />
                    const list = byDay.get(cell) ?? []
                    const isToday = cell === today
                    const number = Number(cell.slice(8))
                    if (list.length === 0) {
                      return (
                        <td key={column} className="cal-cell" data-today={isToday ? '' : undefined}>
                          <span className="cal-day" aria-current={isToday ? 'date' : undefined}>{number}</span>
                        </td>
                      )
                    }
                    const upcoming = list.filter(show => !hasShowStarted(show.date_time)).length
                    const past = list.length - upcoming
                    const status = [upcoming && `${upcoming} upcoming`, past && `${past} past`].filter(Boolean).join(', ')
                    return (
                      <td key={column} className="cal-cell" data-today={isToday ? '' : undefined}>
                        <button type="button" className="cal-day" aria-pressed={day === cell} aria-controls="cal-panel"
                          aria-current={isToday ? 'date' : undefined}
                          aria-label={`${shortDayLabel(cell)}, ${plural(list.length, 'show')} (${status})${isToday ? ', today' : ''}`}
                          onClick={() => onDayChange(day === cell ? null : cell)}>
                          <span aria-hidden="true">{number}</span>
                          <span className="cal-dots" aria-hidden="true">
                            {list.slice(0, 3).map(show => (
                              <span key={show.id} className="cal-dot" data-status={hasShowStarted(show.date_time) ? 'past' : 'upcoming'} />
                            ))}
                            {list.length > 3 && <span className="cal-more">+</span>}
                          </span>
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cal-legend" aria-hidden="true">
            <span><span className="cal-dot" data-status="upcoming" /> Upcoming</span>
            <span><span className="cal-dot" data-status="past" /> Past</span>
          </p>
        </>
      )}

      <section id="cal-panel" ref={panelRef} className="cal-panel" aria-labelledby="cal-panel-title" hidden={!day || !shows}>
        {day && (
          <>
            <h3 id="cal-panel-title" className="cal-panel-title">{dayLabel(day)} <span>· {plural(dayShows.length, 'show')}</span></h3>
            {dayShows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No shows on this day.</p>
            ) : (
              <ul role="list" className="cal-rows">
                {dayShows.map(show => {
                  const isPast = hasShowStarted(show.date_time)
                  const clock = formatShowClock(show.date_time, show.time_local)
                  return (
                    <li key={show.id} className="cal-row">
                      <div className="cal-row-main">
                        <p className="cal-row-time">{clock || 'Time not set'}</p>
                        <p className="cal-row-title">
                          <Link href={showPath(show.id)}>{show.title}</Link>
                          {isPast && <span className="show-past-label">Past</span>}
                        </p>
                        <p className="cal-row-venue">{show.venue} · {show.city}</p>
                      </div>
                      {!isPast && <ExportToCalendar show={show} />}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  )
}
