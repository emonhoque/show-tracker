// The only data the show artwork renderer receives (MAINT-08.2). Ticket records, ticket links, notes, expenses and
// member data are not part of this type, so no layout can draw them. The one exception is the optional line of names of
// the members who are going or went (FT-0305): `attendees` is null unless the member switched it on, and it holds only
// first names that the server already filtered by each member's own opt-out, with a count, never an account or a status.
import { ATTENDEE_NAME_LIMIT, type AttendeeNames } from '@/lib/attendee-names'
import { hasShowStarted } from '@/lib/attendance'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { showPlace } from '@/lib/place-label'
import { BOSTON_TZ, formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'

export interface ArtworkAttendees {
  /** "Going" before the show starts, "Went" after: the line says what the names are. */
  label: 'Going' | 'Went'
  names: string[]
  more: number
}

export interface ArtworkInput {
  /** Chooses the Billing colorway, so a show always exports the same way. */
  seed: string
  title: string
  date: { weekday: string; month: string; day: string; year: string } | null
  /** The show's local clock time, with its zone when that is not the show zone ("9:30 PM PDT"), or '' when none was entered. */
  time: string
  venue: string
  city: string
  flyerUrl: string | null
  headliners: string[]
  support: string[]
  local: string[]
  /** Null unless the member chose to name who is going or went, and at least one member is Going (or went). */
  attendees: ArtworkAttendees | null
}

export type ArtworkSource = Pick<Show,
  'id' | 'title' | 'date_time' | 'time_local' | 'venue' | 'city' | 'poster_url' | 'show_artists'> &
  Partial<Pick<Show, 'slug' | 'ticket_url' | 'notes' | 'venue_place' | 'venue_time_zone' | 'lifecycle_status'>>

const tidy = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()

/** The day in the venue's own zone when it has one (FT-0321), as everywhere in the application; otherwise in the show zone. */
function dateParts(iso: string, venueZone: string | null | undefined): ArtworkInput['date'] {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const timeZone = isCalendarTimeZone(venueZone) ? venueZone : BOSTON_TZ
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(date)
  return {
    weekday: part({ weekday: 'short' }),
    month: part({ month: 'short' }),
    day: part({ day: 'numeric' }),
    year: part({ year: 'numeric' }),
  }
}

/** Names the member chose to print, cleaned and bounded again here so nothing else can reach the picture through this field. */
function attendeesOf(show: ArtworkSource, attendees: AttendeeNames | null | undefined): ArtworkAttendees | null {
  if (!attendees) return null
  const names = attendees.names.map(tidy).filter(Boolean).slice(0, ATTENDEE_NAME_LIMIT)
  const more = Number.isSafeInteger(attendees.more) && attendees.more > 0 ? attendees.more : 0
  // Nobody named but members Going (all keep their name out): the line still counts them.
  if (!names.length && !more) return null
  return { label: hasShowStarted(show.date_time) ? 'Went' : 'Going', names, more }
}

export function artworkInput(show: ArtworkSource, attendees?: AttendeeNames | null): ArtworkInput {
  const seen = new Set<string>()
  // An act entered twice is billed once, at its highest position.
  const billed = (position: 'Headliner' | 'Support' | 'Local') => (show.show_artists ?? [])
    .filter((entry) => entry.position === position)
    .map((entry) => tidy(entry.artist))
    .filter((name) => {
      const key = name.toLocaleLowerCase('en-US')
      if (!name || seen.has(key)) return false
      seen.add(key)
      return true
    })

  const date = dateParts(show.date_time, show.venue_time_zone)
  return {
    seed: show.id,
    title: tidy(show.title),
    date,
    time: date ? formatShowClock(show.date_time, show.time_local, show.venue_time_zone) : '',
    venue: tidy(show.venue),
    city: tidy(showPlace(show)),
    flyerUrl: show.poster_url || null,
    headliners: billed('Headliner'),
    support: billed('Support'),
    local: billed('Local'),
    attendees: attendeesOf(show, attendees),
  }
}

/** Letters and digits of any script survive; everything else becomes a single dash. */
export function artworkFileName(title: string, format: string): string {
  const slug = Array.from(title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')).slice(0, 80).join('').replace(/^-+|-+$/g, '')
  return `${slug || 'show'}-${format}.png`
}
