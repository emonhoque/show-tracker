// On this day (FT-0392): the shows a member went to on today's date in earlier years, for Home. Pure and client-safe.
import { showDay, venueDay } from '@/lib/show-calendar'

export interface Memory {
  id: string
  href: string
  title: string
  venue: string | null
  city: string | null
  artworkUrl: string | null
  /** Whole years since then, at least one. */
  years: number
  /** The other members who went, by name. Empty says nothing: Show Tracker does not know who else came along. */
  people: string[]
}

/** The shows of today's date in earlier years, the latest year first, each with how many years ago it was. A show's date is the one its page shows. */
export function onThisDay<T extends { id: string; date_time: string; place?: { time_zone: string | null } | null }>(shows: readonly T[], now: Date): Array<{ show: T; years: number }> {
  const today = showDay(now)
  return shows
    .map((show) => ({ show, day: venueDay(show.date_time, show.place?.time_zone) }))
    .filter(({ day }) => day.slice(5) === today.slice(5) && day < today)
    .sort((a, b) => b.day.localeCompare(a.day) || a.show.date_time.localeCompare(b.show.date_time) || a.show.id.localeCompare(b.show.id))
    .map(({ show, day }) => ({ show, years: Number(today.slice(0, 4)) - Number(day.slice(0, 4)) }))
}

const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']

/** "One year ago", "Three years ago", "12 years ago". */
export const yearsAgo = (years: number) => `${WORDS[years - 1] ?? years} ${years === 1 ? 'year' : 'years'} ago`
