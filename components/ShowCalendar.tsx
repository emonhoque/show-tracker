'use client'

// The Calendar view of the Shows page (Phase 5B, MAINT-13C): monthly grid of every performance
// (each show on its own day, never grouped), marked upcoming or past, with today highlighted, month
// navigation, a Today shortcut, desktop title chips (from 1024px), and a whole-month / day agenda
// beside the grid on desktop and below it on smaller screens. A cell also carries the member's own RSVP
// (a check for Going, a question mark for Maybe), read with the month; the agenda lists shows only.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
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
const fullDateLabel = (day: string) => utcDate(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDayLabel = (day: string) => utcDate(day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const shortWeekdayLabel = (day: string) => utcDate(day).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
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
  const gridRef = useRef<HTMLTableElement>(null)
  const restoreDayFocusRef = useRef<string | null>(null)
  const baseId = useId()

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
  const monthText = monthLabel(month)
  const orderedShows = useMemo(
    () => (shows ? [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)) : []),
    [shows],
  )
  const dayShows = day ? byDay.get(day) ?? [] : []
  const listed = day ? dayShows : orderedShows

  // Bring the agenda into view after choosing a day below 1024px, respecting reduced motion.
  useEffect(() => {
    if (!day || !shows) return
    const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches
    if (desktop) return
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [day, shows])

  // Return focus to the day button when clearing selection via "Whole month".
  useEffect(() => {
    if (day !== null || !restoreDayFocusRef.current) return
    const targetDay = restoreDayFocusRef.current
    restoreDayFocusRef.current = null
    const button = gridRef.current?.querySelector<HTMLButtonElement>(`button.cal-day[data-day="${targetDay}"]`)
    button?.focus()
  }, [day])

  return (
    <div className="cal-layout" data-failed={failed ? '' : undefined}>
      <div className="cal">
        <div className="cal-head">
          <ActionButton type="button" iconOnly aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}>
            <ChevronLeft aria-hidden="true" />
          </ActionButton>
          <h2 className="cal-title" aria-live="polite">{monthText}</h2>
          <ActionButton type="button" iconOnly aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}>
            <ChevronRight aria-hidden="true" />
          </ActionButton>
          <ActionButton type="button" className="cal-today" disabled={month === currentMonth && day === null} onClick={() => onMonthChange(currentMonth)}>
            Today
          </ActionButton>
        </div>

        {failed ? (
          <ErrorState title="Could not load this month" onRetry={() => {
            setFailedMonth(null)
            setAttempt(count => count + 1)
          }} />
        ) : (
          <>
            <p role="status" className="cal-summary sr-only">
              {shows === null ? 'Loading shows…' : shows.length === 0 ? `No shows in ${monthText}.` : `${plural(shows.length, 'show')} in ${monthText}.`}
            </p>
            <table ref={gridRef} className="cal-grid" aria-busy={shows === null}>
              <caption className="sr-only">{monthText}: days with shows are buttons that list that day&rsquo;s shows in the agenda.</caption>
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
                      // The member's own RSVP (FT-0307): Going outranks Maybe for the one mark a cell can hold; Not going shows nothing.
                      const going = list.filter(show => show.myStatus === 'going')
                      const maybe = list.filter(show => show.myStatus === 'maybe')
                      const mark = going.length ? 'going' : maybe.length ? 'maybe' : null
                      const rsvp = [
                        going.length && `${going.length} ${going.every(show => hasShowStarted(show.date_time)) ? 'went' : 'going'}`,
                        maybe.length && `${maybe.length} maybe`,
                      ].filter(Boolean).join(', ')
                      const descId = `${baseId}-day-${cell}`
                      return (
                        <td key={column} className="cal-cell" data-today={isToday ? '' : undefined}>
                          <button
                            type="button"
                            className="cal-day"
                            data-day={cell}
                            aria-pressed={day === cell}
                            aria-controls="cal-panel"
                            aria-current={isToday ? 'date' : undefined}
                            aria-label={`${shortDayLabel(cell)}, ${plural(list.length, 'show')} (${status})${rsvp ? `, your RSVP: ${rsvp}` : ''}${isToday ? ', today' : ''}`}
                            aria-describedby={descId}
                            onClick={() => onDayChange(day === cell ? null : cell)}
                          >
                            <span aria-hidden="true">{number}</span>
                            {mark && (
                              <span className="cal-rsvp" data-status={mark} aria-hidden="true">
                                {mark === 'going' ? <Check /> : '?'}
                              </span>
                            )}
                            <span className="cal-dots" aria-hidden="true">
                              {list.slice(0, 3).map(show => (
                                <span key={show.id} className="cal-dot" data-status={hasShowStarted(show.date_time) ? 'past' : 'upcoming'} />
                              ))}
                              {list.length > 3 && <span className="cal-more">+</span>}
                            </span>
                            <span className="cal-titles" aria-hidden="true">
                              {list.slice(0, 2).map(show => (
                                <span
                                  key={show.id}
                                  className="cal-chip"
                                  title={show.title}
                                  data-status={hasShowStarted(show.date_time) ? 'past' : 'upcoming'}
                                >
                                  {show.title}
                                </span>
                              ))}
                              {list.length > 2 && <span className="cal-chip-more">+{list.length - 2} more</span>}
                            </span>
                          </button>
                          <span id={descId} className="sr-only">
                            {list.map(show => show.title).join(', ')}
                          </span>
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
              <span><span className="cal-rsvp" data-status="going"><Check /></span> You&rsquo;re going</span>
              <span><span className="cal-rsvp" data-status="maybe">?</span> Maybe</span>
            </p>
          </>
        )}
      </div>

      {!failed && (
        <section id="cal-panel" ref={panelRef} className="cal-rail" aria-labelledby="cal-panel-title">
          <div className="cal-rail-head">
            <h3 id="cal-panel-title">{day ? dayLabel(day) : monthText}</h3>
            {day ? (
              <Button
                type="button"
                variant="link"
                onClick={() => {
                  restoreDayFocusRef.current = day
                  onDayChange(null)
                }}
              >
                Whole month
              </Button>
            ) : shows && shows.length > 0 ? (
              <span className="text-sm text-muted-foreground">{plural(shows.length, 'show')}</span>
            ) : null}
          </div>

          {shows === null ? (
            <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground" aria-hidden="true">
              <Spinner />
              Loading shows…
            </p>
          ) : listed.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              {day ? 'No shows on this day.' : `No shows in ${monthText}.`}
            </p>
          ) : (
            <ul role="list" className="cal-agenda">
              {listed.map(show => {
                const d = showDay(show.date_time)
                const isPast = hasShowStarted(show.date_time)
                const clock = formatShowClock(show.date_time, show.time_local)
                return (
                  <li key={show.id} data-past={isPast ? '' : undefined}>
                    <p className="cal-agenda-date">
                      <span aria-hidden="true">{shortWeekdayLabel(d)}</span>
                      <strong aria-hidden="true">{Number(d.slice(8))}</strong>
                      <span className="sr-only">{fullDateLabel(d)}</span>
                    </p>
                    <div className="grid min-w-0 gap-1">
                      <p className="cal-row-time">{clock || 'Time not set'}</p>
                      <p className="cal-row-title">
                        <Link href={showPath(show)}>{show.title}</Link>
                        {isPast && <span className="show-past-label">Past</span>}
                      </p>
                      <p className="cal-row-venue">{show.venue} · {show.city}</p>
                      {day && !isPast && (
                        <div>
                          <ExportToCalendar show={show} />
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
