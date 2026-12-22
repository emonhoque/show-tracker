import { isAttended } from '@/lib/attendance'
import { sawArtistAtShow, type PerformanceEntry } from '@/lib/performances'

/*
 * The artist bucket list (WS-G, FT-0140, owner decision D-19). Private to the member; independent of artist tracking and follows.
 * An entry is "complete" only through confirmed attendance: a past show the member answered Going to, whose Artists Seen includes
 * the artist (the same rule as the artist page's "Seen by me"), that started after the entry was added. A show attended BEFORE the
 * entry was added never completes it, so a member can list an artist they have seen already because they want to see them again.
 * Completion is derived on read, never stored: removing the attendance reopens the entry.
 */

export const BUCKET_LIST_MAX = 200
export const BUCKET_UPCOMING_SHOWN = 3

export interface BucketEntry { artist_id: string; created_at: string; alerts: boolean }
export interface BucketShow { id: string; title: string; date_time: string; venue: string; city: string; venue_time_zone?: string | null }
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
  /** The member had already seen this artist before listing them (shown as a quiet note, never a completion). */
  seen_before: boolean
  /** Upcoming shows that list the artist, soonest first (at most BUCKET_UPCOMING_SHOWN). */
  upcoming: Array<{ id: string; title: string; date_time: string; venue: string; city: string; venue_time_zone: string | null; going: boolean }>
}

export interface BucketInputs {
  entries: readonly BucketEntry[]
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

export function deriveBucketList({ entries, lineup, grouped, shows, myStatus, selections, now = new Date() }: BucketInputs): BucketStatus[] {
  const showById = new Map(shows.map((show) => [show.id, show]))
  const byArtist = new Map<string, BucketLineupRow[]>()
  for (const row of lineup) if (row.artist_id) byArtist.set(row.artist_id, [...(byArtist.get(row.artist_id) ?? []), row])
  const groupedByShow = new Map<string, BucketLineupRow[]>()
  for (const row of grouped) groupedByShow.set(row.show_id, [...(groupedByShow.get(row.show_id) ?? []), row])

  return entries.map((entry) => {
    const added = Date.parse(entry.created_at)
    const own = byArtist.get(entry.artist_id) ?? []
    const rowsByShow = new Map<string, BucketLineupRow[]>()
    for (const row of own) rowsByShow.set(row.show_id, [...(rowsByShow.get(row.show_id) ?? []), row])

    const seenShows: BucketShow[] = []
    const upcoming: BucketStatus['upcoming'] = []
    for (const [showId, rows] of rowsByShow) {
      const show = showById.get(showId)
      if (!show) continue
      const status = myStatus.get(showId) ?? null
      if (isAttended(show.date_time, status, now)) {
        if (sawArtistAtShow(rows, groupedByShow.get(showId) ?? [], selections.get(showId))) seenShows.push(show)
      } else if (Date.parse(show.date_time) > now.getTime()) {
        upcoming.push({ id: show.id, title: show.title, date_time: show.date_time, venue: show.venue, city: show.city, venue_time_zone: show.venue_time_zone ?? null, going: status === 'going' })
      }
    }
    const byTime = (a: { date_time: string }, b: { date_time: string }) => Date.parse(a.date_time) - Date.parse(b.date_time)
    seenShows.sort(byTime)
    upcoming.sort(byTime)
    const after = seenShows.find((show) => Date.parse(show.date_time) >= added)
    return {
      artist_id: entry.artist_id, created_at: entry.created_at, alerts: entry.alerts,
      completed_at: after?.date_time ?? null, completed_show_id: after?.id ?? null, completed_time_zone: after?.venue_time_zone ?? null,
      seen_before: seenShows.some((show) => Date.parse(show.date_time) < added),
      upcoming: upcoming.slice(0, BUCKET_UPCOMING_SHOWN),
    }
  })
}
