// How the bucket list page is arranged (FT-0140): who comes first, who has a date, who is waiting, and the nights that were seen. Pure and
// client-safe; what an entry is and when it completes is lib/bucket-list.ts.
import type { BucketEarlier, BucketNight, BucketStatus } from '@/lib/bucket-list'

interface Named { artist_name: string; image_url: string | null }
export type PageEntry = BucketStatus & Named
export type PageEarlier = BucketEarlier & Named
export type UpcomingShow = PageEntry['upcoming'][number]

/** One completed listing. `history` is the id of an earlier one; without it the night belongs to the entry on the list now. */
export interface SeenNight extends Named { key: string; artist_id: string; listed_at: string; show: BucketNight; history: string | null }

export interface BucketPage {
  open: PageEntry[]
  /** With a date: the ones the member is going to see first, then the others, each soonest first. */
  dated: PageEntry[]
  /** Without one, newest on the list first. */
  waiting: PageEntry[]
  /** Newest night first, earlier listings included. */
  seen: SeenNight[]
  /** The listings completed on the latest night, while it is less than a week ago. */
  fresh: SeenNight[]
}

const WEEK = 7 * 86_400_000

/** The show an entry is known by: the first one the member is going to, or the soonest. */
export const nextShow = (entry: PageEntry): UpcomingShow | undefined => entry.upcoming.find((show) => show.going) ?? entry.upcoming[0]
/** Its shows with that one first. */
export const showsInOrder = (entry: PageEntry): UpcomingShow[] => {
  const first = nextShow(entry)
  return first ? [first, ...entry.upcoming.filter((show) => show !== first)] : []
}

export function arrangeBucket(entries: readonly PageEntry[], earlier: readonly PageEarlier[], now: Date): BucketPage {
  const open = entries.filter((entry) => !entry.completed_show).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.artist_name.localeCompare(b.artist_name))
  const seen = [
    ...entries.flatMap((entry): SeenNight[] => (entry.completed_show ? [{ key: entry.artist_id, artist_id: entry.artist_id, artist_name: entry.artist_name, image_url: entry.image_url, listed_at: entry.created_at, show: entry.completed_show, history: null }] : [])),
    ...earlier.map((item): SeenNight => ({ key: item.id, artist_id: item.artist_id, artist_name: item.artist_name, image_url: item.image_url, listed_at: item.listed_at, show: item.show, history: item.id })),
  ].sort((a, b) => Date.parse(b.show.date_time) - Date.parse(a.show.date_time) || a.artist_name.localeCompare(b.artist_name))
  const latest = seen[0]
  const fresh = latest && now.getTime() - Date.parse(latest.show.date_time) < WEEK ? seen.filter((night) => night.show.id === latest.show.id) : []
  return {
    open, seen, fresh,
    dated: open.filter((entry) => entry.upcoming.length > 0).sort((a, b) => {
      const [x, y] = [nextShow(a)!, nextShow(b)!]
      return Number(y.going) - Number(x.going) || Date.parse(x.date_time) - Date.parse(y.date_time) || a.artist_name.localeCompare(b.artist_name)
    }),
    waiting: open.filter((entry) => entry.upcoming.length === 0),
  }
}

const sortName = (name: string) => name.replace(/^the\s+(?=\S)/i, '')
/** A to Z, "The" aside and accents on their letter; everything that starts with something else is under #, last. */
export function byLetter<T extends { artist_name: string }>(entries: readonly T[]): Array<{ letter: string; entries: T[] }> {
  const groups = new Map<string, T[]>()
  for (const entry of [...entries].sort((a, b) => sortName(a.artist_name).localeCompare(sortName(b.artist_name), 'en', { sensitivity: 'base', numeric: true }))) {
    const first = sortName(entry.artist_name).normalize('NFD')[0]?.toUpperCase() ?? ''
    const letter = /^[A-Z]$/.test(first) ? first : '#'
    groups.set(letter, [...(groups.get(letter) ?? []), entry])
  }
  return [...groups].map(([letter, list]) => ({ letter, entries: list })).sort((a, b) => Number(a.letter === '#') - Number(b.letter === '#') || a.letter.localeCompare(b.letter))
}

/** How long an artist was on the list, in whole days, months or years: "33 days", "11 months", "2 years". */
export function timeOnList(from: string, until: string): string {
  const days = Math.max(1, Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000))
  const [n, unit] = days < 60 ? [days, 'day'] : days < 700 ? [Math.round(days / 30.4), 'month'] : [Math.round(days / 365), 'year']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export const nameList = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
