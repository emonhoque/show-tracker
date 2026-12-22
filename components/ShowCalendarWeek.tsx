'use client'

// The Week view of the Shows calendar (FT-0054): the seven days of one Sunday-first week, each listing its shows
// with the time, title, venue and the member's own RSVP. Seven columns from 900px; one day below another on a phone.
// The same shows, past marking and RSVP shapes as the month grid; it reads and changes nothing itself.

import Link from 'next/link'
import { Check } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { hasShowStarted } from '@/lib/attendance'
import { showPlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'
import { formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'

// Calendar dates carry no time zone: format them as UTC so the browser's zone can never move them.
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })

/** "Dec 13 – 19, 2026", "Dec 27 – Jan 2, 2027" or "Dec 28, 2026 – Jan 3, 2027". */
export function weekLabel(days: readonly string[]): string {
  const first = days[0]
  const last = days[days.length - 1]
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${format(first, { month: 'short', day: 'numeric', year: 'numeric' })} – ${format(last, { month: 'short', day: 'numeric', year: 'numeric' })}`
  if (first.slice(0, 7) !== last.slice(0, 7)) return `${format(first, { month: 'short', day: 'numeric' })} – ${format(last, { month: 'short', day: 'numeric' })}, ${last.slice(0, 4)}`
  return `${format(first, { month: 'short', day: 'numeric' })} – ${Number(last.slice(8))}, ${last.slice(0, 4)}`
}

interface Props {
  /** The seven `yyyy-MM-dd` days, Sunday first. */
  days: readonly string[]
  byDay: Map<string, Show[]>
  loading: boolean
  today: string
}

export function ShowCalendarWeek({ days, byDay, loading, today }: Props) {
  const total = days.reduce((count, day) => count + (byDay.get(day)?.length ?? 0), 0)
  return (
    <>
      <p role="status" className="cal-summary sr-only">
        {loading ? 'Loading shows…' : total === 0 ? `No shows ${weekLabel(days)}.` : `${total} ${total === 1 ? 'show' : 'shows'} ${weekLabel(days)}.`}
      </p>
      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-hidden="true">
          <Spinner />
          Loading shows…
        </p>
      )}
      <ol role="list" className="cal-week" aria-busy={loading} aria-label={weekLabel(days)}>
        {days.map((day) => {
          const list = byDay.get(day) ?? []
          const isToday = day === today
          return (
            <li key={day} className="cal-week-day" data-today={isToday ? '' : undefined} data-empty={list.length === 0 ? '' : undefined}>
              <h3 className="cal-week-heading" aria-current={isToday ? 'date' : undefined}>
                <span aria-hidden="true" className="cal-week-weekday">{format(day, { weekday: 'short' })}</span>
                <strong aria-hidden="true">{Number(day.slice(8))}</strong>
                <span className="sr-only">{format(day, { weekday: 'long', month: 'long', day: 'numeric' })}{isToday ? ', today' : ''}</span>
              </h3>
              {list.length === 0 ? (
                <p className="cal-week-none">{loading ? '' : 'No shows'}</p>
              ) : (
                <ul role="list" className="cal-week-shows">
                  {list.map((show) => {
                    const isPast = hasShowStarted(show.date_time)
                    const going = show.myStatus === 'going'
                    const maybe = show.myStatus === 'maybe'
                    return (
                      <li key={show.id} className="cal-week-show" data-past={isPast ? '' : undefined}>
                        <p className="cal-row-time">{formatShowClock(show.date_time, show.time_local) || 'Time not set'}</p>
                        <p className="cal-row-title">
                          <Link href={showPath(show)} prefetch={false}>{show.title}</Link>
                          {isPast && <span className="show-past-label">Past</span>}
                        </p>
                        <p className="cal-row-venue">{show.venue} · {showPlace(show)}</p>
                        {(going || maybe) && (
                          <p className="cal-week-rsvp">
                            <span className="cal-rsvp" data-status={going ? 'going' : 'maybe'} aria-hidden="true">{going ? <Check /> : '?'}</span>
                            <span>{going ? (isPast ? 'You went' : 'You’re going') : 'Maybe'}</span>
                          </p>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
}
