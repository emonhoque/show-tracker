import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { FeedItem } from '@/lib/notifications/feed'

/*
 * The Notification Center reads as a day-by-day timeline: "Today", "Yesterday", then the date. Days are counted on the
 * America/New_York calendar, the same one every other date in Show Tracker uses, so a notification at 11 pm never lands
 * on tomorrow's heading. Pure and clock-free (the caller passes `now`) so it can be tested.
 */

const TIME_ZONE = SHOW_TIME_ZONE

const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const headingFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'long', month: 'short', day: 'numeric' })
const headingWithYearFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric' })
const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' })

export interface NotificationGroup {
  /** The calendar day, `YYYY-MM-DD` in Eastern time. */
  key: string
  label: string
  items: FeedItem[]
}

/** `YYYY-MM-DD` of an instant on the Eastern calendar. */
export function dayKey(date: Date): string {
  return dayKeyFormat.format(date)
}

function previousDayKey(key: string): string {
  const [year, month, day] = key.split('-').map(Number)
  return dayKey(new Date(Date.UTC(year, month - 1, day - 1, 12)))
}

function labelFor(key: string, at: Date, today: string): string {
  if (key === today) return 'Today'
  if (key === previousDayKey(today)) return 'Yesterday'
  return (key.slice(0, 4) === today.slice(0, 4) ? headingFormat : headingWithYearFormat).format(at)
}

/** Groups items (already newest first) under one heading per day, keeping their order. */
export function groupByDay(items: readonly FeedItem[], now: number): NotificationGroup[] {
  const today = dayKey(new Date(now))
  const groups: NotificationGroup[] = []
  for (const item of items) {
    const at = new Date(item.at)
    const key = dayKey(at)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(item)
    else groups.push({ key, label: labelFor(key, at, today), items: [item] })
  }
  return groups
}

/** The time on a row: how long ago within the last hour of today, otherwise the clock time (the heading carries the day). */
export function timeOnRow(at: string, now: number): string {
  const date = new Date(at)
  const minutes = Math.floor((now - date.getTime()) / 60_000)
  if (minutes < 1 && minutes > -5) return 'Just now'
  if (minutes >= 1 && minutes < 60) return `${minutes} min ago`
  return clockFormat.format(date)
}
