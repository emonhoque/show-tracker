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
