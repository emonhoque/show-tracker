'use client'

// The Week view of the Shows calendar (FT-0054): the seven days of one Sunday-first week, each listing its shows
// with the time, title, venue and the member's own RSVP. Seven columns from 900px; one day below another on a phone.
// The same shows, past marking and RSVP shapes as the month grid; it reads and changes nothing itself.

import Link from '@/components/PressLink'
import { Check } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { tookPlace } from '@/lib/attendance'
import { dayText } from '@/lib/day-text'
import { showPlace } from '@/lib/place-label'
import { goesAhead } from '@/lib/show-lifecycle'
import { offDates } from '@/lib/show-lifecycle-text'
import { showPath } from '@/lib/show-share'
import { formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'

const monthDay = dayText({ month: 'short', day: 'numeric' })
const fullDay = dayText({ month: 'short', day: 'numeric', year: 'numeric' })
const weekdayOf = dayText({ weekday: 'short' })
const spokenDay = dayText({ weekday: 'long', month: 'long', day: 'numeric' })

/** "Dec 13 – 19, 2026", "Dec 27 – Jan 2, 2027" or "Dec 28, 2026 – Jan 3, 2027". */
export function weekLabel(days: readonly string[]): string {
  const first = days[0]
  const last = days[days.length - 1]
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${fullDay(first)} – ${fullDay(last)}`
  if (first.slice(0, 7) !== last.slice(0, 7)) return `${monthDay(first)} – ${monthDay(last)}, ${last.slice(0, 4)}`
  return `${monthDay(first)} – ${Number(last.slice(8))}, ${last.slice(0, 4)}`
}

interface Props {
  /** The seven `yyyy-MM-dd` days, Sunday first. */
  days: readonly string[]
  byDay: Map<string, Show[]>
  loading: boolean
  today: string
}

export function ShowCalendarWeek({ days, byDay, loading, today }: Props) {
  const shown = days.flatMap((day) => byDay.get(day) ?? [])
  const total = shown.filter(goesAhead).length
  const counted = [(total > 0 || shown.length === 0) && `${total} ${total === 1 ? 'show' : 'shows'}`, offDates(shown)].filter(Boolean).join(', ')
  return (
    <>
      <p role="status" className="cal-summary sr-only">
        {loading ? 'Loading shows…' : shown.length === 0 ? `No shows ${weekLabel(days)}.` : `${counted} ${weekLabel(days)}.`}
      </p>
      <ol role="list" className="cal-week" aria-busy={loading} aria-label={weekLabel(days)}>
        {days.map((day) => {
          const list = byDay.get(day) ?? []
          const isToday = day === today
          return (
            <li key={day} className="cal-week-day" data-today={isToday ? '' : undefined} data-empty={list.length === 0 ? '' : undefined}>
              <h3 className="cal-week-heading" aria-current={isToday ? 'date' : undefined}>
                <span aria-hidden="true" className="cal-week-weekday">{weekdayOf(day)}</span>
                <strong aria-hidden="true">{Number(day.slice(8))}</strong>
                <span className="sr-only">{spokenDay(day)}{isToday ? ', today' : ''}</span>
              </h3>
              {list.length === 0 ? (
                loading ? <Skeleton aria-hidden="true" className="h-5 w-32 max-w-full rounded-chip" /> : <p className="cal-week-none">No shows</p>
              ) : (
                <ul role="list" className="cal-week-shows">
                  {list.map((show) => {
                    const isPast = tookPlace(show), off = !goesAhead(show)
                    const going = show.myStatus === 'going'
                    const maybe = show.myStatus === 'maybe'
                    return (
                      <li key={show.id} className="cal-week-show" data-past={isPast || off ? '' : undefined}>
                        <p className="cal-row-time">{off ? <ShowStatusBadge show={show} /> : formatShowClock(show.date_time, show.time_local) || 'Time not set'}</p>
                        <p className="cal-row-title">
                          <Link href={showPath(show)} prefetch={false}>{show.title}</Link>
                          {isPast && <span className="show-past-label">Past</span>}
                        </p>
                        <p className="cal-row-venue">{show.venue} · {showPlace(show)}</p>
                        {show.lifecycle_status !== 'cancelled' && (going || maybe) && (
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
