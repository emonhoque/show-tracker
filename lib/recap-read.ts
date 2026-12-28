import type { RecapArtistRow, RecapLineupRow, RecapShowRow, RecapVenueRow } from '@/lib/recap-stats'
import { bySlot, LINEUP_COLUMNS, type StatisticsLineupRow } from '@/lib/statistics-read'

// The Recap's shows with everything a Recap is counted from, joined by the database in the one read that finds them: the group, the
// lineup with its artists' identities, and the venue. Both reads leave postponed and cancelled shows out (lifecycle_status is null). The year and the earlier year it is compared with read the same shape.

export const RECAP_SHOW_COLUMNS = `id, title, date_time, venue, city, venue_id, show_artists, poster_url, series:show_series(type), place:venues(id, name, city, image_url, region, country, time_zone), lineup:show_lineup(${LINEUP_COLUMNS}, identity:artists(id, artist_name, disambiguation, image_url))`

export type JoinedRecapShow = Omit<RecapShowRow, 'series'> & {
  series: { type: string | null } | null
  place: RecapVenueRow | null
  lineup: Array<StatisticsLineupRow & { identity: RecapArtistRow | null }> | null
}

/** The joined rows as the calculation takes them (lib/recap-stats.ts). A linked record that did not arrive is an incomplete read. */
export function splitRecapShows(rows: readonly JoinedRecapShow[]) {
  const lineup: RecapLineupRow[] = []
  const artists = new Map<string, RecapArtistRow>()
  const venues = new Map<string, RecapVenueRow>()
  const shows = rows.map(({ lineup: billed, place, series, ...show }): RecapShowRow => {
    if (show.venue_id && !place) throw new Error('Incomplete venues')
    if (place) venues.set(place.id, place)
    for (const { identity, ...entry } of [...(billed ?? [])].sort(bySlot)) {
      if (entry.artist_id && !identity) throw new Error('Incomplete artists')
      if (identity) artists.set(identity.id, identity)
      lineup.push(entry)
    }
    // A Festival group makes a show a festival day (V2.1 Task 6); the group itself is not returned.
    return { ...show, venue_time_zone: place?.time_zone ?? null, festival: series?.type === 'festival' }
  })
  return { shows, lineup, artists, venues }
}
