// FT-0056: shows already in Show Tracker that look like the one being added by hand. Pure and client-safe. The rule is
// Bulk Import's duplicate rule (lib/show-import/review.ts `compareShows`, the same as private.import_duplicate_kind in SQL): same
// Eastern calendar date, and the same venue, the same title or a shared lineup artist. Here it only informs: nothing
// that matches ever blocks a save, so a second show on the same day stays possible.
import { showDay } from '@/lib/show-calendar'
import { compareShows, duplicateKeyOf } from '@/lib/show-import/review'
import { showPlace, type VenuePlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'

/** A show read for one day by GET /api/shows/similar. */
export interface SimilarShowRow {
  id: string
  slug?: string | null
  title: string
  date_time: string
  time_local: string
  venue: string
  city: string
  venue_place?: VenuePlace | null
  /** The venue's time zone; null or absent is Eastern. */
  time_zone?: string | null
  venue_id: string | null
  show_artists: Array<{ artist: string; artist_id?: string | null }>
}

/** What the member has entered so far. `date` is the calendar day at the venue, `yyyy-MM-dd`. */
export interface SimilarShowDraft {
  date: string
  title: string
  time: string
  venue: string
  city: string
  venue_id: string | null
  artists: ReadonlyArray<{ name: string; artist_id: string | null }>
}

export interface SimilarShow {
  id: string
  path: string
  title: string
  date_time: string
  time_local: string
  time_zone: string | null
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts); the comparison uses the stored city. */
  city: string
  lineup: string[]
  /** `confirmed`: same venue, title and time. `possible`: any one of the other signals. */
  kind: 'confirmed' | 'possible'
  reasons: string[]
}

/** Entries that name nobody (a blank lineup row still being typed) never count as a shared artist. */
const named = <T extends { name: string }>(artists: ReadonlyArray<T>) => artists.filter((entry) => entry.name.trim() !== '')

export function findSimilarShows(draft: SimilarShowDraft, rows: readonly SimilarShowRow[]): SimilarShow[] {
  const key = duplicateKeyOf({ ...draft, artists: named(draft.artists) })
  const found: SimilarShow[] = []
  for (const row of rows) {
    const date = showDay(row.date_time, row.time_zone)
    if (date !== draft.date) continue
    const match = compareShows(key, duplicateKeyOf({
      date, title: row.title, time: row.time_local, venue_id: row.venue_id, venue: row.venue, city: row.city,
      artists: named(row.show_artists.map((entry) => ({ name: entry.artist, artist_id: entry.artist_id ?? null }))),
    }))
    if (!match) continue
    found.push({
      id: row.id,
      path: showPath(row),
      title: row.title,
      date_time: row.date_time,
      time_local: row.time_local,
      time_zone: row.time_zone ?? null,
      venue: row.venue,
      city: showPlace(row),
      lineup: row.show_artists.map((entry) => entry.artist).filter(Boolean),
      kind: match.kind,
      reasons: match.reasons,
    })
  }
  // The likeliest repeat first, then in the order the day runs.
  return found.sort((a, b) => Number(b.kind === 'confirmed') - Number(a.kind === 'confirmed') || a.date_time.localeCompare(b.date_time))
}
