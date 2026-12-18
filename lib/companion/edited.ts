import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE, showDay } from '@/lib/show-calendar'

/*
 * "Times last edited by Ava Chen · yesterday": who last saved a show's timetable and when, for the line under every
 * timetable (any member may add or change the times, so the page says who did, and the administrative audit log keeps the
 * record). The name is the member's display name; a member who has since left reads "a former member". Pure.
 */

export interface ScheduleEdit {
  /** The editor's display name, or null when that member has left. */
  by: string | null
  /** When the timetable was last saved (ISO). */
  at: string
}

const MINUTE = 60_000

/** "just now", "12 min ago", "today", "yesterday" or "Dec 16", in the show time zone. */
export function editedWhen(at: string, now: Date = new Date()): string {
  const ago = now.getTime() - Date.parse(at)
  if (ago < MINUTE) return 'just now'
  if (ago < 60 * MINUTE) return `${Math.floor(ago / MINUTE)} min ago`
  const days = (Date.parse(`${showDay(now)}T00:00:00Z`) - Date.parse(`${showDay(at)}T00:00:00Z`)) / 86_400_000
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return formatInTimeZone(at, SHOW_TIME_ZONE, 'MMM d')
}

export function editedText(edit: ScheduleEdit, now: Date = new Date()): string {
  return `Times last edited by ${edit.by?.trim() || 'a former member'} · ${editedWhen(edit.at, now)}`
}
