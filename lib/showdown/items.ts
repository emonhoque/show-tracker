import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { editionDates, hallSetName, type LiveEntry } from '@/lib/hall-of-fame'
import { SHOW_TIME_ZONE, showYear } from '@/lib/show-calendar'

/*
 * What Showdown compares (FT-0394): the experiences a Hall of Fame may be chosen from (lib/hall-of-fame.ts hallCandidates), one category at a time, so
 * a concert is only ever weighed against a concert, a set against a set and a festival edition against another edition. The same list, so what
 * counts as attended and seen, and what a set is, cannot differ between the two.
 *
 *   concert    show:<show>
 *   set        set:<show>:<entry>+<entry>      the whole performance: with another partner it is another set, and its answers are not used
 *   festival   festival:<group>:<first day>    the edition
 */

export interface ShowdownItem {
  key: string
  /** The choice this experience is in the Hall of Fame editor. */
  entry: LiveEntry
  title: string
  /** The second line: where and when, or which show a set was part of. */
  detail: string
  /** The year it falls in, for a round about one year. */
  year: number
  /** The poster of a concert or festival; null draws the show's generated artwork. A set has none: it is drawn by its artists (PickArt). */
  art: string | null
  /** The show whose generated artwork stands in when there is no picture. */
  show: { id: string; title: string; venue: string; city: string }
}

/** Its spaces do not break, so a date stays on one line. */
const dayText = (iso: string, zone?: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: isCalendarTimeZone(zone) ? zone : SHOW_TIME_ZONE }).format(new Date(iso)).replaceAll(' ', '\u00a0')

export function showdownItem(entry: LiveEntry): ShowdownItem {
  if (entry.kind === 'festival') {
    const { text, year } = editionDates(entry)
    return {
      key: `festival:${entry.key}`, entry, title: `${entry.series.name} ${year}`, year, art: entry.series.artwork_url ?? entry.poster_url,
      detail: entry.attended !== null && entry.days > 1 ? `${text} · ${entry.attended} of ${entry.days} days` : text,
      show: { id: entry.pick.show, title: entry.series.name, venue: '', city: '' },
    }
  }
  const { id, title, venue, city, date_time, venue_time_zone, poster_url } = entry.show
  const day = dayText(date_time, venue_time_zone)
  const base = { entry, year: showYear(date_time, venue_time_zone), show: { id, title, venue, city } }
  return entry.kind === 'set'
    ? { ...base, key: `set:${entry.key}`, title: hallSetName(entry), detail: `${title} · ${day}`, art: null }
    : { ...base, key: `show:${entry.key}`, title, detail: `${venue} · ${day}`, art: poster_url }
}

/** The items of one round: the whole category, or the experiences of one year. */
export const poolOf = (items: readonly ShowdownItem[], pool: 'all' | number) => (pool === 'all' ? [...items] : items.filter((item) => item.year === pool))

/** The years a category has experiences in, newest first. */
export const yearsOf = (items: readonly ShowdownItem[]) => [...new Set(items.map((item) => item.year))].sort((a, b) => b - a)
