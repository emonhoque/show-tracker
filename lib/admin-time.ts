// Administrative timestamps (MAINT-04, DEC-107): stored instants (timestamptz, UTC) shown in the application's
// time zone, America/New_York, with EST or EDT. Stored values are never changed; this is presentation only.
// Not for date-only values (they carry no instant, so shifting them across zones would be wrong) and not for
// event dates and times, which keep their own conventions (lib/time.ts).

export const ADMIN_TIME_ZONE = 'America/New_York'

const adminTimestamp = new Intl.DateTimeFormat('en-US', {
  timeZone: ADMIN_TIME_ZONE,
  year: 'numeric', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

/** e.g. "Jul 4, 2026, 9:15 PM EDT". Returns `fallback` for a missing or unparseable timestamp instead of throwing. */
export function formatAdminTimestamp(value: string | Date | null | undefined, fallback = 'Unknown'): string {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : adminTimestamp.format(date)
}

const adminDay = new Intl.DateTimeFormat('en-CA', { timeZone: ADMIN_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** How long ago in a few words: "5 minutes ago", "today", "yesterday", "12 days ago". Days are calendar days in the same
 *  zone, so last night is "yesterday" this morning. "never" for a missing value. */
export function adminAgo(value: string | null, now: string): string {
  if (!value) return 'never'
  const minutes = Math.floor((Date.parse(now) - Date.parse(value)) / 60_000)
  if (!Number.isFinite(minutes)) return 'at an unknown time'
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  const days = Math.round((Date.parse(adminDay.format(new Date(now))) - Date.parse(adminDay.format(new Date(value)))) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

const adminDate = new Intl.DateTimeFormat('en-US', {
  timeZone: ADMIN_TIME_ZONE,
  year: 'numeric', month: 'short', day: 'numeric',
})

/** The date part only, e.g. "Jul 4, 2026", in the same zone, for compact directories (MAINT-19D). Pair it with the
 *  full formatAdminTimestamp for hover and assistive technology. Returns `fallback` like formatAdminTimestamp. */
export function formatAdminDate(value: string | Date | null | undefined, fallback = 'Unknown'): string {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : adminDate.format(date)
}
