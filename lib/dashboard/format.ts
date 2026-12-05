import { format, parseISO } from 'date-fns'

/** Whole calendar days from `today` to `date` (both `YYYY-MM-DD`). Zero on the day itself. */
export function calendarDaysUntil(date: string, today: string): number {
  const toUtcDay = (value: string) => {
    const [year, month, day] = value.split('-').map(Number)
    return Date.UTC(year, month - 1, day)
  }
  return Math.round((toUtcDay(date) - toUtcDay(today)) / 86_400_000)
}

export interface Countdown {
  /** The large figure: a day count, or a word for today and tomorrow. */
  headline: string
  /** Trailing label, present only with a day count. */
  unit: string | null
}

/** Calendar-day countdown. No hours, minutes or seconds. */
export function countdownFor(date: string, today: string): Countdown {
  const days = calendarDaysUntil(date, today)
  if (days <= 0) return { headline: 'Today', unit: null }
  if (days === 1) return { headline: 'Tomorrow', unit: null }
  return { headline: String(days), unit: 'days to go' }
}

/** `Saturday, December 19, 2026`. Date-only strings carry no time zone, so nothing shifts. */
export const formatFullDate = (date: string) => format(parseISO(date), 'EEEE, MMMM d, yyyy')

/** `Sat, Dec 19` (the year is added when it is not `todayYear`). */
export function formatShortDate(date: string, todayYear: number) {
  const parsed = parseISO(date)
  return format(parsed, parsed.getFullYear() === todayYear ? 'EEE, MMM d' : 'EEE, MMM d, yyyy')
}

/** The greeting uses the first name only: "Alex Morgan" becomes "Alex". Null when there is no name. */
export function firstName(displayName: string | null): string | null {
  return displayName?.trim().split(/\s+/u)[0] || null
}

/** `19:00` becomes `7:00 PM`. Unparseable input yields null so the caller can omit it. */
export function formatClock(time: string | null): string | null {
  const match = time?.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return null
  const hour = Number(match[1])
  if (hour > 23) return null
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? 'PM' : 'AM'}`
}

export const formatEarnedDate = (date: string) => format(parseISO(date), 'MMM d, yyyy')

/** A ticket link is rendered only for an absolute http(s) address. */
export function validTicketUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:' ? url : null
  } catch {
    return null
  }
}
