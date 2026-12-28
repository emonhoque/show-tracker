import type { CardFacts } from './document'

// The show as a card prints it. A day is the day at the venue and is never moved into another time zone.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const two = (n: number) => String(n).padStart(2, '0')

export function dayWords(day: string) {
  const [year, month, date] = day.split('-').map(Number), name = MONTHS[month - 1], long = `${name} ${date}, ${year}`
  return {
    year, month, date, name, abbreviation: name.slice(0, 3), long,
    /** With the day of the week. */
    full: `${WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()]}, ${long}`,
    /** 12.04.26 */
    short: `${two(month)}.${two(date)}.${two(year % 100)}`,
  }
}

export const placeOf = ({ venue, city }: Pick<CardFacts, 'venue' | 'city'>) => [venue, city].filter(Boolean).join(', ')

/** The artists beside the show's own name; all of them where the show is named after its only one. */
export function othersOf({ artists, showName }: Pick<CardFacts, 'artists' | 'showName'>): string[] {
  const others = artists.filter((artist) => artist !== showName)
  return others.length ? others : artists
}

/** At most `most` lines; what has no room is counted. */
export const billOf = (artists: readonly string[], most: number): string[] =>
  (artists.length > most ? [...artists.slice(0, most - 1), `and ${artists.length - most + 1} more`] : [...artists])
