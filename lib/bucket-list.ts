import { isAhead, isAttended } from '@/lib/attendance'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { sawArtistAtShow, type PerformanceEntry } from '@/lib/performances'

/*
 * The artist bucket list (WS-G, FT-0140, owner decision D-19). Private to the member; independent of artist tracking and follows.
 * An entry is "complete" only through confirmed attendance: a past show the member answered Going to, whose Artists Seen includes
 * the artist (the same rule as the artist page's "Seen by me"), that started after the entry was added. A show attended BEFORE the
 * entry was added never completes it, so a member can list an artist they have seen already because they want to see them again.
 * Completion is derived on read, never stored: removing the attendance reopens the entry.
 *
 * Listing an artist again after seeing them starts a new entry and closes the earlier one (MIG-107). A closed listing keeps both of its
 * dates, and its night is derived by the same rule, from the shows between them. A night completes one listing only, so nothing is
 * counted twice where two artists or two accounts were brought together.
 */

export const BUCKET_LIST_MAX = 200
export const BUCKET_UPCOMING_SHOWN = 3

export interface BucketEntry { artist_id: string; created_at: string; alerts: boolean }
/** A closed listing: listed, seen, then listed again at `ended_at`. */
export interface BucketCycle { id: string; artist_id: string; listed_at: string; ended_at: string }
export interface BucketShow { id: string; title: string; date_time: string; lifecycle_status?: LifecycleStatus | null; venue: string; city: string; venue_time_zone?: string | null; slug?: string | null; poster_url?: string | null }
export interface BucketNight extends BucketShow { venue_time_zone: string | null; slug: string | null; poster_url: string | null }
export interface BucketLineupRow extends PerformanceEntry { id: string; show_id: string; artist_id: string | null }

export interface BucketStatus {
  artist_id: string
  created_at: string
  alerts: boolean
  /** When the confirmed show started, or null while the entry is open. */
  completed_at: string | null
  completed_show_id: string | null
  /** The zone of the confirmed show's venue, so its day is the day there (FT-0321). */
  completed_time_zone: string | null
  /** The night that completed the entry. */
  completed_show: BucketNight | null
  /** The member had already seen this artist before listing them (shown as a quiet note, never a completion). */
  seen_before: boolean
  /** How many shows that was, and the latest. */
  times_before: number
  last_before: BucketNight | null
  /** Upcoming shows that list the artist, soonest first, and how many there are. At most BUCKET_UPCOMING_SHOWN, always with one the member is going to. */
  upcoming: Array<BucketNight & { going: boolean; maybe: boolean }>
  upcoming_total: number
}

/** A night that completed a listing the member has since closed by listing the artist again. */
export interface BucketEarlier { id: string; artist_id: string; listed_at: string; show: BucketNight }

export interface BucketInputs {
  entries: readonly BucketEntry[]
  /** Closed listings of the same member. */
  history?: readonly BucketCycle[]
  /** Lineup rows of the listed artists (their own entries). */
  lineup: readonly BucketLineupRow[]
  /** Every other entry of the back-to-back sets those rows belong to, so a joint set counts whole. */
  grouped: readonly BucketLineupRow[]
  shows: readonly BucketShow[]
  /** The member's own RSVP status per show. */
  myStatus: ReadonlyMap<string, string | null>
  /** The member's Artists Seen selection per show; a show not in the map means every artist. */
  selections: ReadonlyMap<string, ReadonlySet<string>>
  now?: Date
}

const night = ({ id, title, date_time, venue, city, venue_time_zone, slug, poster_url }: BucketShow): BucketNight =>
  ({ id, title, date_time, venue, city, venue_time_zone: venue_time_zone ?? null, slug: slug ?? null, poster_url: poster_url ?? null })
const byTime = (a: { date_time: string }, b: { date_time: string }) => Date.parse(a.date_time) - Date.parse(b.date_time)

/** The soonest ones; when the member is going only to a later one, it takes the last place. */
function shown(upcoming: BucketStatus['upcoming']): BucketStatus['upcoming'] {
  const first = upcoming.slice(0, BUCKET_UPCOMING_SHOWN)
  const going = upcoming.find((show) => show.going)
  return !going || first.includes(going) ? first : [...first.slice(0, -1), going]
}

export function deriveBucketList({ entries, history = [], lineup, grouped, shows, myStatus, selections, now = new Date() }: BucketInputs): { entries: BucketStatus[]; earlier: BucketEarlier[] } {
  const showById = new Map(shows.map((show) => [show.id, show]))
  const byArtist = new Map<string, BucketLineupRow[]>()
  for (const row of lineup) if (row.artist_id) byArtist.set(row.artist_id, [...(byArtist.get(row.artist_id) ?? []), row])
  const groupedByShow = new Map<string, BucketLineupRow[]>()
  for (const row of grouped) groupedByShow.set(row.show_id, [...(groupedByShow.get(row.show_id) ?? []), row])

  const nightsOf = (artistId: string) => {
    const own = byArtist.get(artistId) ?? []
    const rowsByShow = new Map<string, BucketLineupRow[]>()
    for (const row of own) rowsByShow.set(row.show_id, [...(rowsByShow.get(row.show_id) ?? []), row])

    const seenShows: BucketShow[] = []
    const upcoming: BucketStatus['upcoming'] = []
    for (const [showId, rows] of rowsByShow) {
      const show = showById.get(showId)
      if (!show) continue
      const status = myStatus.get(showId) ?? null
      if (isAttended(show, status, now)) {
        if (sawArtistAtShow(rows, groupedByShow.get(showId) ?? [], selections.get(showId))) seenShows.push(show)
      } else if (isAhead(show, now)) {
        upcoming.push({ ...night(show), going: status === 'going', maybe: status === 'maybe' })
      }
    }
    return { seenShows: seenShows.sort(byTime), upcoming: upcoming.sort(byTime) }
  }
  const nights = new Map([...new Set([...entries, ...history].map((row) => row.artist_id))].map((id) => [id, nightsOf(id)]))

  // Closed listings first, the one that ended first before the others: each takes its first night, which no other listing can then take.
  const taken = new Set<string>()
  const earlier: BucketEarlier[] = []
  for (const cycle of [...history].sort((a, b) => Date.parse(a.ended_at) - Date.parse(b.ended_at) || Date.parse(a.listed_at) - Date.parse(b.listed_at))) {
    const show = nights.get(cycle.artist_id)!.seenShows.find((candidate) => !taken.has(`${cycle.artist_id}:${candidate.id}`)
      && Date.parse(candidate.date_time) >= Date.parse(cycle.listed_at) && Date.parse(candidate.date_time) < Date.parse(cycle.ended_at))
    if (!show) continue
    taken.add(`${cycle.artist_id}:${show.id}`)
    earlier.push({ id: cycle.id, artist_id: cycle.artist_id, listed_at: cycle.listed_at, show: night(show) })
  }

  const open = entries.map((entry) => {
    const added = Date.parse(entry.created_at)
    const { seenShows, upcoming } = nights.get(entry.artist_id)!
    const after = seenShows.find((show) => Date.parse(show.date_time) >= added && !taken.has(`${entry.artist_id}:${show.id}`))
    const before = seenShows.filter((show) => Date.parse(show.date_time) < added)
    return {
      artist_id: entry.artist_id, created_at: entry.created_at, alerts: entry.alerts,
      completed_at: after?.date_time ?? null, completed_show_id: after?.id ?? null, completed_time_zone: after?.venue_time_zone ?? null,
      completed_show: after ? night(after) : null,
      seen_before: before.length > 0, times_before: before.length, last_before: before.length > 0 ? night(before.at(-1)!) : null,
      upcoming: shown(upcoming), upcoming_total: upcoming.length,
    }
  })
  return { entries: open, earlier: earlier.sort((a, b) => byTime(b.show, a.show)) }
}
