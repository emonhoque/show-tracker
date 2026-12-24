/**
 * Writes calendar days (`yyyy-MM-dd`, or `yyyy-MM` for its first day) one way. They carry no time zone, so they are written as UTC and
 * the browser's zone can never move them. Made once per wording: making a formatter costs some thirty times the text it writes, and a
 * calendar has a hundred of these.
 */
export function dayText(options: Intl.DateTimeFormatOptions): (day: string) => string {
  let format: Intl.DateTimeFormat | undefined
  return (day) => (format ??= new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })).format(new Date(`${day.length === 7 ? `${day}-01` : day}T00:00:00Z`))
}
