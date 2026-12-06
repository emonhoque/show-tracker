// The only data the show artwork renderer receives (MAINT-08.2). Attendance, ticket records, ticket links,
// notes and member data are not part of this type, so no layout can draw them.
import { formatShowClock } from '@/lib/time'
import type { Show } from '@/lib/types'

export interface ArtworkInput {
  /** Chooses the Billing colorway, so a show always exports the same way. */
  seed: string
  title: string
  date: { weekday: string; month: string; day: string; year: string } | null
  /** The show's local clock time, or '' when none was entered. */
  time: string
  venue: string
  city: string
  flyerUrl: string | null
  headliners: string[]
  support: string[]
  local: string[]
}

export type ArtworkSource = Pick<Show,
  'id' | 'title' | 'date_time' | 'time_local' | 'venue' | 'city' | 'poster_url' | 'show_artists'>

const tidy = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()

function dateParts(iso: string): ArtworkInput['date'] {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options }).format(date)
  return {
    weekday: part({ weekday: 'short' }),
    month: part({ month: 'short' }),
    day: part({ day: 'numeric' }),
    year: part({ year: 'numeric' }),
  }
}

export function artworkInput(show: ArtworkSource): ArtworkInput {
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

  const date = dateParts(show.date_time)
  return {
    seed: show.id,
    title: tidy(show.title),
    date,
    time: date ? formatShowClock(show.date_time, show.time_local) : '',
    venue: tidy(show.venue),
    city: tidy(show.city),
    flyerUrl: show.poster_url || null,
    headliners: billed('Headliner'),
    support: billed('Support'),
    local: billed('Local'),
  }
}

/** Letters and digits of any script survive; everything else becomes a single dash. */
export function artworkFileName(title: string, format: string): string {
  const slug = Array.from(title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')).slice(0, 80).join('').replace(/^-+|-+$/g, '')
  return `${slug || 'show'}-${format}.png`
}
