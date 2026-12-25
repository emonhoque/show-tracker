import { format, parseISO } from 'date-fns'

/** `Saturday, December 19, 2026`. Date-only strings carry no time zone, so nothing shifts. */
export const formatFullDate = (date: string) => format(parseISO(date), 'EEEE, MMMM d, yyyy')

/** `Saturday, December 19`, where the year goes without saying. */
export const formatWeekday = (date: string) => format(parseISO(date), 'EEEE, MMMM d')

/** The welcome uses the first name only: "Alex Morgan" becomes "Alex". Null when there is no name. */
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

/** `Nov 2026`: when a badge was achieved. */
export const formatBadgeMonth = (date: string) => format(parseISO(date), 'MMM yyyy')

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
