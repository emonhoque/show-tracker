// Global search (Phase 8A.1): the limits, and what a database answer becomes on the way to the browser. Shared by the
// route and the search component, so it imports nothing server-only. Matching and ranking are in public.global_search.
import { formatInTimeZone } from 'date-fns-tz'
import { z } from 'zod'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { artistPath, isSpotifyImageUrl, isTrustedArtworkUrl, memberPath, venuePath } from '@/lib/entities'
import { SEARCH_MAX, SEARCH_MIN } from '@/lib/global-search-limits'
import { placeLabel, type VenuePlace } from '@/lib/place-label'
import { zoneOfShow } from '@/lib/show-calendar'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { countWords, STATUS_LABELS } from '@/lib/show-lifecycle-text'
import { seriesPath, showPath } from '@/lib/show-share'

export { SEARCH_MAX, SEARCH_MIN }
export const SEARCH_PER_GROUP = 5

export const globalSearchQuery = z.string().trim().min(SEARCH_MIN).max(SEARCH_MAX)

/** The tie order of the groups; a group with a better match moves ahead of it. */
const GROUPS = [
  ['shows', 'Shows'], ['artists', 'Artists'], ['venues', 'Venues'], ['series', 'Groups'], ['members', 'Members'],
] as const
export type SearchGroupType = (typeof GROUPS)[number][0]

export interface SearchResult {
  id: string
  name: string
  context: string
  imageUrl: string | null
  href: string
}
export interface SearchGroup {
  type: SearchGroupType
  label: string
  results: SearchResult[]
  /** There are matches beyond the ones listed. */
  more: boolean
}

/** `slug`: the readable address (MAINT-15, MIG-043); members have none and use their username. */
type Row = { id: string; rank: number; image_url?: string | null; slug?: string | null }
/** The shows of an artist, venue or group that take or took place, and those that do not. */
type ShowTally = { show_count: number; cancelled_count?: number; postponed_count?: number }
export interface SearchRows {
  shows: Array<Row & { title: string; venue: string; city: string; date_time: string; lifecycle_status?: LifecycleStatus | null; poster_url: string | null }>
  artists: Array<Row & { name: string; disambiguation: string | null; on_spotify: boolean } & ShowTally>
  venues: Array<Row & { name: string; city: string } & ShowTally>
  series: Array<Row & { name: string } & ShowTally>
  members: Array<Row & { name: string; username: string }>
}

const shows = ({ show_count, cancelled_count, postponed_count }: ShowTally) =>
  (show_count || cancelled_count || postponed_count ? countWords({ shows: show_count, cancelled: cancelled_count, postponed: postponed_count }) : 'No shows yet')
const when = (value: string, zone?: string | null) => formatInTimeZone(value, zoneOfShow(zone), 'EEE MMM d, yyyy')
const line = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ')

/** Display fields only: a name, one line of context, a trusted image and where it leads. `places` is the venue's place, and a show's venue zone, by show or venue id. */
export function searchGroups(rows: SearchRows, places: ReadonlyMap<string, VenuePlace & { time_zone?: string | null }> = new Map()): SearchGroup[] {
  const place = (row: { id: string; city: string }) => placeLabel({ city: row.city, ...places.get(row.id) })
  // Two artists listed under one name need telling apart even without a note.
  const names = new Map<string, number>()
  for (const artist of rows.artists) names.set(artist.name.toLowerCase(), (names.get(artist.name.toLowerCase()) ?? 0) + 1)

  const results: Record<SearchGroupType, () => SearchResult[]> = {
    shows: () => rows.shows.map((show) => ({
      id: show.id,
      name: show.title,
      context: line(show.lifecycle_status ? STATUS_LABELS[show.lifecycle_status] : when(show.date_time, places.get(show.id)?.time_zone), [show.venue, place(show)].filter(Boolean).join(', ')),
      imageUrl: isTrustedArtworkUrl(show.poster_url) && !isSpotifyImageUrl(show.poster_url) ? show.poster_url : null,
      href: showPath(show),
    })),
    artists: () => rows.artists.map((artist) => ({
      id: artist.id,
      name: artist.name,
      context: line(
        artist.disambiguation,
        (names.get(artist.name.toLowerCase()) ?? 0) > 1 ? (artist.on_spotify ? 'Spotify' : 'No Spotify profile') : null,
        shows(artist),
      ),
      imageUrl: isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null,
      href: artistPath(artist),
    })),
    venues: () => rows.venues.map((venue) => ({
      id: venue.id,
      name: venue.name,
      context: line(place(venue), shows(venue)),
      imageUrl: isTrustedBlobUrl(venue.image_url) ? venue.image_url! : null,
      href: venuePath(venue),
    })),
    series: () => rows.series.map((series) => ({
      id: series.id,
      name: series.name,
      context: shows(series),
      imageUrl: isTrustedBlobUrl(series.image_url) ? series.image_url! : null,
      href: seriesPath(series),
    })),
    members: () => rows.members.map((member) => ({
      id: member.id,
      name: member.name,
      context: `@${member.username}`,
      imageUrl: trustedAvatarUrl(member.image_url),
      href: memberPath({ userId: member.id, username: member.username }),
    })),
  }

  return GROUPS
    .filter(([type]) => rows[type].length > 0)
    // Rows arrive best first, so the first one is the group's best match. The sort is stable.
    .map(([type, label]) => ({ type, label, best: rows[type][0].rank }))
    .sort((a, b) => a.best - b.best)
    .map(({ type, label }) => ({
      type,
      label,
      results: results[type]().slice(0, SEARCH_PER_GROUP),
      more: rows[type].length > SEARCH_PER_GROUP,
    }))
}
