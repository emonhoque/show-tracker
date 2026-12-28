'use client'

// The Calendar view of the Shows page (Phase 5B, MAINT-13C): monthly grid of every performance
// (each show on its own day, never grouped), marked upcoming or past, with today highlighted, month
// navigation, a Today shortcut, desktop title chips (from 1024px), and a whole-month / day agenda
// beside the grid on desktop and below it on smaller screens. A cell also carries the member's own RSVP
// (a check for Going, a question mark for Maybe), read with the month; the agenda lists shows only.
// FT-0054: a Week view of the same shows (seven day columns, stacked days on a phone), with previous, next
// and Today; the week reads the one or two months it covers from the same route.
// The header carries the calendar subscription (a Subscribe button and dialog, a sync card beside the agenda) and a one-line
// summary of what is on screen; the agenda lists the poster, a countdown and the member's own RSVP.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import Image from 'next/image'
import { CalendarDays, Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import { CalendarSubscribeButton, CalendarSubscribeDialog, CalendarSyncCard } from '@/components/CalendarSubscribe'
import { useCalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
import { dayText } from '@/lib/day-text'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { isAhead, tookPlace } from '@/lib/attendance'
import { goesAhead } from '@/lib/show-lifecycle'
import { offDates } from '@/lib/show-lifecycle-text'
import { ShowCalendarWeek, weekLabel } from '@/components/ShowCalendarWeek'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { groupShowsByDay, isCalendarDay, monthGrid, monthListUrl, monthsOfDays, shiftDay, shiftMonth, showDay, weekAnchor, weekDays, appDay, appMonthOf } from '@/lib/show-calendar'
import { answerKeeper, keptAnswer, useFirstAnswers } from '@/lib/page-answers'
import { showPlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'
import { formatDaysUntilShow, formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'
import './show-calendar.css'

const weekdays = [
  ['Sunday', 'Sun'], ['Monday', 'Mon'], ['Tuesday', 'Tue'], ['Wednesday', 'Wed'],
  ['Thursday', 'Thu'], ['Friday', 'Fri'], ['Saturday', 'Sat'],
] as const


export const calendarSpans = [{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }] as const
export type CalendarSpan = (typeof calendarSpans)[number]['value']
const monthLabel = dayText({ month: 'long', year: 'numeric' })
const dayLabel = dayText({ weekday: 'long', month: 'long', day: 'numeric' })
const fullDateLabel = dayText({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const shortDayLabel = dayText({ weekday: 'short', month: 'short', day: 'numeric' })
const shortWeekdayLabel = dayText({ weekday: 'short' })
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
/** "4 shows, 1 cancelled": a postponed or cancelled show keeps its place on the calendar, marked, and is no show of that month (FT-0293). */
export const countedShows = (shows: readonly Show[]) => {
  const taking = shows.filter(goesAhead).length
  return [(taking > 0 || shows.length === 0) && plural(taking, 'show'), offDates(shows)].filter(Boolean).join(', ')
}
const dotStatus = (show: Show) => (!goesAhead(show) ? 'off' : tookPlace(show) ? 'past' : 'upcoming')

interface MonthAnswer { shows?: Show[] }
const monthUrls = (key: string) => key.split(',').filter(Boolean).map(monthListUrl)
const showsOf = (answers: MonthAnswer[]) => answers.flatMap((answer) => (Array.isArray(answer.shows) ? answer.shows : []))

interface Props {
  /** `yyyy-MM` being shown. */
  month: string
  /** The chosen `yyyy-MM-dd` inside `month`, or null. */
  day: string | null
  onMonthChange: (month: string) => void
  onDayChange: (day: string | null) => void
  /** Month grid (default) or one week. In the week view `day` is the day the week is anchored on. */
  span?: CalendarSpan
  /** The day to carry over: the week's anchor, or the day (else today, else the first) of the month being left. */
  onSpanChange?: (span: CalendarSpan, anchor: string) => void
  onWeekChange?: (day: string) => void
}

export function ShowCalendar({ month, day, onMonthChange, onDayChange, span = 'month', onSpanChange, onWeekChange }: Props) {
  const today = appDay(new Date())
  const weekView = span === 'week' && Boolean(onWeekChange)
  const anchor = weekAnchor(month, day, today)
  const days = weekDays(anchor)
  // What this view reads: the month, or the one or two months the week covers.
  const key = weekView ? monthsOfDays(days).join(',') : month
  const first = useFirstAnswers<MonthAnswer>(monthUrls(key))
  const [loaded, setLoaded] = useState<{ key: string; shows: Show[] } | null>(() => first && { key, shows: showsOf(first.data) })
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const panelRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLTableElement>(null)
  const restoreDayFocusRef = useRef<string | null>(null)
  const baseId = useId()
  const subscription = useCalendarSubscription()
  const [subscribeOpen, setSubscribeOpen] = useState(false)

  const given = first?.current === true && attempt === 0
  useEffect(() => {
    if (given) return
    const request = new AbortController()
    queueMicrotask(async () => {
      if (request.signal.aborted) return
      // A month seen a moment ago is there at once and is read again behind it.
      const kept = monthUrls(key).map((url) => keptAnswer<MonthAnswer>(url)).filter((answer) => answer !== null)
      if (kept.length === monthUrls(key).length) setLoaded((shown) => (shown?.key === key ? shown : { key, shows: showsOf(kept) }))
      try {
        const lists = await Promise.all(monthUrls(key).map(async (url) => {
          const keep = answerKeeper(url)
          const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
          if (!response.ok) throw new Error('Could not load the month')
          const data = await response.json() as MonthAnswer
          return { data, changed: keep(data) }
        }))
        if (request.signal.aborted) return
        const changed = lists.some((list) => list.changed)
        setLoaded((shown) => (shown?.key === key && !changed ? shown : { key, shows: showsOf(lists.map((list) => list.data)) }))
        setFailedKey(null)
      } catch (error) {
        if (request.signal.aborted) return
        console.error('Error loading calendar month:', error)
        setFailedKey(key)
      }
    })
    return () => request.abort()
  }, [key, attempt, given])

  const shows = loaded?.key === key ? loaded.shows : null
  const failed = failedKey === key && shows === null
  const byDay = useMemo(() => groupShowsByDay(shows ?? []), [shows])
  const weeks = useMemo(() => monthGrid(month), [month])
  const currentMonth = appMonthOf(new Date())
  const monthText = monthLabel(month)
  const orderedShows = useMemo(
    () => (shows ? [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)) : []),
    [shows],
  )
  const dayShows = day && !weekView ? byDay.get(day) ?? [] : []
  const listed = day ? dayShows : orderedShows
  const shownWeek = weekDays(today).includes(anchor)
  const weekText = weekLabel(days)
  // What the header says about the days on screen: how many shows, and how many the member is going to.
  const inView = shows ? (weekView ? shows.filter(show => days.includes(showDay(show.date_time, show.venue_time_zone))) : shows) : null
  const goingInView = inView ? inView.filter(show => show.myStatus === 'going' && goesAhead(show)).length : 0
  const nextUpId = day ? null : orderedShows.find(show => isAhead(show))?.id ?? null
  // A week is offered only while all seven of its days are days the calendar can show.
  const canStep = (delta: number) => { const week = weekDays(shiftDay(anchor, delta * 7)); return isCalendarDay(week[0]) && isCalendarDay(week[6]) }
  const stepWeek = (delta: number) => { if (canStep(delta)) onWeekChange?.(shiftDay(anchor, delta * 7)) }

  // Bring the agenda into view after choosing a day below 1024px, respecting reduced motion.
  useEffect(() => {
    if (!day || !shows || weekView) return
    const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches
    if (desktop) return
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [day, shows, weekView])

  // Return focus to the day button when clearing selection via "Whole month".
  useEffect(() => {
    if (day !== null || !restoreDayFocusRef.current) return
    const targetDay = restoreDayFocusRef.current
    restoreDayFocusRef.current = null
    const button = gridRef.current?.querySelector<HTMLButtonElement>(`button.cal-day[data-day="${targetDay}"]`)
    button?.focus()
  }, [day])

  return (
    <div className="cal-layout" data-failed={failed ? '' : undefined} data-span={weekView ? 'week' : undefined}>
      <div className="cal">
        <div className="cal-masthead">
          <div className="cal-heading">
            {/* A week is announced with how many shows it has (ShowCalendarWeek), so its title is not said again (DR-410). */}
            <h2 className="cal-title" aria-live={weekView ? undefined : 'polite'}>{weekView ? weekText : monthText}</h2>
            <p className="cal-subtitle">
              {inView === null ? '\u00a0' : inView.length === 0 ? (weekView ? 'Nothing this week' : 'Nothing this month') : (
                <>
                  <span>{countedShows(inView)}</span>
                  {goingInView > 0 && <Badge variant="success"><Check aria-hidden="true" />{goingInView} going</Badge>}
                </>
              )}
            </p>
          </div>
          <div className="cal-nav">
            {weekView ? (
              <>
                <ActionButton type="button" iconOnly aria-label="Previous week" disabled={!canStep(-1)} onClick={() => stepWeek(-1)}>
                  <ChevronLeft aria-hidden="true" />
                </ActionButton>
                <ActionButton type="button" iconOnly aria-label="Next week" disabled={!canStep(1)} onClick={() => stepWeek(1)}>
                  <ChevronRight aria-hidden="true" />
                </ActionButton>
              </>
            ) : (
              <>
                <ActionButton type="button" iconOnly aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}>
                  <ChevronLeft aria-hidden="true" />
                </ActionButton>
                <ActionButton type="button" iconOnly aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}>
                  <ChevronRight aria-hidden="true" />
                </ActionButton>
              </>
            )}
          </div>
          <div className="cal-controls">
            {onSpanChange && (
              <SegmentedControl
                className="cal-span"
                label="Calendar view"
                options={calendarSpans}
                value={weekView ? 'week' : 'month'}
                onValueChange={(value) => onSpanChange(value, anchor)}
              />
            )}
            {weekView ? (
              <ActionButton type="button" className="cal-today" aria-disabled={shownWeek || undefined} onClick={() => { if (!shownWeek) onWeekChange?.(today) }}>
                Today
              </ActionButton>
            ) : (
              <ActionButton type="button" className="cal-today" aria-disabled={(month === currentMonth && day === null) || undefined} onClick={() => { if (month !== currentMonth || day !== null) onMonthChange(currentMonth) }}>
                Today
              </ActionButton>
            )}
            <CalendarSubscribeButton subscription={subscription} onOpen={() => setSubscribeOpen(true)} className="cal-subscribe" />
          </div>
        </div>

        {failed ? (
          <ErrorState title={weekView ? 'Could not load this week' : 'Could not load this month'} onRetry={() => {
            setFailedKey(null)
            setAttempt(count => count + 1)
          }} />
        ) : weekView ? (
          <ShowCalendarWeek days={days} byDay={byDay} loading={shows === null} today={today} />
        ) : (
          <>
            <p role="status" className="cal-summary sr-only">
              {shows === null ? 'Loading shows…' : shows.length === 0 ? `No shows in ${monthText}.` : `${countedShows(shows)} in ${monthText}.`}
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
                          <td key={column} className="cal-cell" data-today={isToday ? '' : undefined} data-past={cell < today ? '' : undefined}>
                            <span className="cal-day" aria-current={isToday ? 'date' : undefined}><span className="cal-num">{number}</span></span>
                          </td>
                        )
                      }
                      const upcoming = list.filter(show => isAhead(show)).length
                      const past = list.filter(show => tookPlace(show)).length
                      const status = [upcoming && `${upcoming} upcoming`, past && `${past} past`, offDates(list)].filter(Boolean).join(', ')
                      // The member's own RSVP (FT-0307): Going outranks Maybe for the one mark a cell can hold; Not going shows nothing.
                      const answered = list.filter(goesAhead)
                      const going = answered.filter(show => show.myStatus === 'going')
                      const maybe = answered.filter(show => show.myStatus === 'maybe')
                      const mark = going.length ? 'going' : maybe.length ? 'maybe' : null
                      const rsvp = [
                        going.length && `${going.length} ${going.every(show => tookPlace(show)) ? 'went' : 'going'}`,
                        maybe.length && `${maybe.length} maybe`,
                      ].filter(Boolean).join(', ')
                      const descId = `${baseId}-day-${cell}`
                      return (
                        <td key={column} className="cal-cell" data-today={isToday ? '' : undefined} data-past={cell < today ? '' : undefined} data-shows="">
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
                            <span className="cal-num" aria-hidden="true">{number}</span>
                            {mark && (
                              <span className="cal-rsvp" data-status={mark} aria-hidden="true">
                                {mark === 'going' ? <Check /> : '?'}
                              </span>
                            )}
                            <span className="cal-dots" aria-hidden="true">
                              {list.slice(0, 3).map(show => (
                                <span key={show.id} className="cal-dot" data-status={dotStatus(show)} />
                              ))}
                              {list.length > 3 && <span className="cal-more">+</span>}
                            </span>
                            <span className="cal-titles" aria-hidden="true">
                              {list.slice(0, 2).map(show => (
                                <span
                                  key={show.id}
                                  className="cal-chip"
                                  title={show.title}
                                  data-status={dotStatus(show)}
                                >
                                  {show.title}
                                </span>
                              ))}
                              {list.length > 2 && <span className="cal-chip-more">+{list.length - 2} more</span>}
                            </span>
                          </button>
                          <span id={descId} className="sr-only">
                            {list.map(show => (show.lifecycle_status ? `${show.title}, ${show.lifecycle_status}` : show.title)).join(', ')}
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

      {!failed && !weekView && (
        <aside className="cal-side">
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
                <span className="text-sm text-muted-foreground">{countedShows(shows)}</span>
              ) : null}
            </div>

            {shows === null ? (
              <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground" aria-hidden="true">
                <Spinner />
                Loading shows…
              </p>
            ) : listed.length === 0 ? (
              <p className="cal-agenda-empty">
                <CalendarDays aria-hidden="true" />
                {day ? 'No shows on this day.' : `No shows in ${monthText}.`}
              </p>
            ) : (
              <ul role="list" className="cal-agenda">
                {listed.map(show => {
                  const d = showDay(show.date_time, show.venue_time_zone)
                  const isPast = tookPlace(show), off = !goesAhead(show)
                  const clock = formatShowClock(show.date_time, show.time_local)
                  const going = show.myStatus === 'going'
                  const maybe = show.myStatus === 'maybe'
                  // Beside a cancelled show no answer reads right: "You’re going" is not so, and "You went" even less.
                  const answer = show.lifecycle_status !== 'cancelled' && (going || maybe)
                  return (
                    <li key={show.id} data-past={isPast || off ? '' : undefined} data-next={show.id === nextUpId ? '' : undefined}>
                      <p className="cal-agenda-date">
                        <span aria-hidden="true">{shortWeekdayLabel(d)}</span>
                        <strong aria-hidden="true">{Number(d.slice(8))}</strong>
                        <span className="sr-only">{fullDateLabel(d)}</span>
                      </p>
                      <div className="grid min-w-0 gap-1">
                        <p className="cal-row-time">
                          {!off && <span>{clock || 'Time not set'}</span>}
                          <ShowStatusBadge show={show} />
                          {!isPast && !off && (
                            <Badge variant={show.id === nextUpId ? 'info' : 'outline'}>
                              {show.id === nextUpId ? `Next up · ${formatDaysUntilShow(show.date_time)}` : formatDaysUntilShow(show.date_time)}
                            </Badge>
                          )}
                        </p>
                        <p className="cal-row-title">
                          <Link href={showPath(show)} prefetch={false}>{show.title}</Link>
                          {isPast && <span className="show-past-label">Past</span>}
                        </p>
                        <p className="cal-row-venue">{show.venue} · {showPlace(show)}</p>
                        {answer && (
                          <p className="cal-agenda-rsvp" data-status={going ? 'going' : 'maybe'}>
                            {going ? <Check aria-hidden="true" /> : <span aria-hidden="true">?</span>}
                            {going ? (isPast ? 'You went' : 'You’re going') : 'Maybe'}
                          </p>
                        )}
                      </div>
                      <span className="cal-thumb" aria-hidden="true">
                        {show.poster_url
                          ? <Image src={show.poster_url} alt="" fill sizes="48px" className="object-cover" />
                          : <GeneratedShowArt decorative id={show.id} title={show.title} venue={show.venue} city={showPlace(show)} />}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
          <CalendarSyncCard subscription={subscription} onOpen={() => setSubscribeOpen(true)} />
        </aside>
      )}

      <CalendarSubscribeDialog subscription={subscription} open={subscribeOpen} onOpenChange={setSubscribeOpen} />
    </div>
  )
}
