import { formatUserTime } from '@/lib/time'

/**
 * The date beside the poster on the Shows list, where the list is wide enough (the `shows` container in app/shows/shows.css; there
 * the date in the text is hidden from view, so it is never said twice). The text stays what assistive tech reads.
 */
export function ShowDay({ dateTime, venueZone, withMonth = false, time, note }: {
  dateTime: string
  venueZone?: string | null
  /** The list's heading names the month; a date inside a group can stand under another one. */
  withMonth?: boolean
  time?: string | null
  /** The countdown. */
  note?: string | null
}) {
  const { weekday, month, day, year } = dayParts(dateTime, venueZone)
  return (
    <div className="show-day" aria-hidden="true">
      <span className="show-day-name">{weekday}{withMonth && `, ${month}${year ? ` ${year}` : ''}`}</span>
      <span className="show-day-number">{day}</span>
      {time && <span className="show-day-time">{time}</span>}
      {note && <span className="show-day-note">{note}</span>}
    </div>
  )
}

/** The parts of the date as it is written everywhere else ("Thu Jan 7, 2027"; the year only when it is not this one). */
export function dayParts(dateTime: string, venueZone?: string | null) {
  const [weekday, month, day, year] = formatUserTime(dateTime, '', venueZone).split(/[ ,]+/)
  return { weekday, month, day, year }
}

/** "to Jan 22" for a group whose first listed date is the earliest, "from Jan 16" where the latest leads; '' for a single day. */
export function groupReach(first: { date_time: string; venue_time_zone?: string | null }, last: { date_time: string; venue_time_zone?: string | null }) {
  const from = dayParts(first.date_time, first.venue_time_zone), to = dayParts(last.date_time, last.venue_time_zone)
  if (from.month === to.month && from.day === to.day && from.year === to.year) return ''
  return `${first.date_time <= last.date_time ? 'to' : 'from'} ${to.month} ${to.day}${from.year === to.year ? '' : `, ${to.year ?? new Date().getFullYear()}`}`
}
