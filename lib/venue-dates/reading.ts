// Reading the stored shows as they would be with other zones or start times (FT-0404, DEC-957), and since V2.3.1 with another venue, lineup or
// group. The dry run of the venue-date rule, the preview of a venue's correction and the preview of an import all count twice with the same
// rules, once per reading, and compare. Nothing is written here.

import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { selectionAfter } from '@/lib/artist-attendance'
import { joinedSelection, type JoinedPicks } from '@/lib/statistics-read'

export interface ReadPlace { id: string; name?: string; city: string | null; region?: string | null; country?: string | null; time_zone?: string | null }
export interface ReadGroup { id: string; type: string | null; days: Array<{ id: string; date_time: string; lifecycle_status?: LifecycleStatus | null; venue_id: string | null; place: { time_zone: string | null } | null }> }

export interface DateReading {
  /** Every date in New York, whatever the venue: the rule before 2.2.6. */
  eastern?: boolean
  /** Another time zone for a venue, by venue id. */
  zones?: ReadonlyMap<string, string | null>
  /** Another start, and the written time that goes with it, by show id. */
  starts?: ReadonlyMap<string, { start: string; time: string }>
  /** Another lifecycle status, by show id: null says that the show takes place (V2.3.4). */
  statuses?: ReadonlyMap<string, LifecycleStatus | null>
  /** Another venue, or other text for it, by show id. */
  sites?: ReadonlyMap<string, { venue_id: string | null; venue: string; city: string; place: ReadPlace | null }>
  /** Another city, region or country of a venue, by venue id. */
  places?: ReadonlyMap<string, { city?: string | null; region?: string | null; country?: string | null }>
  /** Another lineup, by show id, each entry with the Spotify id of its artist. */
  lineups?: ReadonlyMap<string, readonly unknown[]>
  /** With another lineup: the artists a member had left out when they were taken off it (left_out, MIG-140), by show and member id. */
  leftOut?: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
  /** Another group, by show id. Every group named here is in `groups`. */
  series?: ReadonlyMap<string, string | null>
  /** Groups with other shows or another type, by group id. */
  groups?: ReadonlyMap<string, ReadGroup>
}

type StoredShow = { id: string; date_time: string; lifecycle_status?: LifecycleStatus | null; venue_id: string | null; time_local?: string | null; place: { time_zone?: string | null } | null
  venue?: string | null; city?: string | null; lineup?: unknown; series_id?: string | null; series?: unknown; group?: unknown; picks?: JoinedPicks }

/** One stored show of a member under a reading. Without one it is the row itself. */
export function readShow<T extends StoredShow>(row: T, reading?: DateReading, member = ''): T {
  if (!reading) return row
  const moved = reading.starts?.get(row.id)
  const site = reading.sites?.get(row.id)
  const venueId = site ? site.venue_id : row.venue_id
  const place = site ? site.place : row.place
  const zone = reading.eastern ? null
    : venueId && reading.zones?.has(venueId) ? reading.zones.get(venueId)! : place?.time_zone
  const lineup = row.lineup === undefined ? undefined : reading.lineups?.get(row.id)
  // The member's own choice follows the lineup as it does when it is saved.
  const chosen = lineup && joinedSelection(row.picks)
  type Entries = Parameters<typeof selectionAfter>[0]
  const picks = chosen && [{ entries: [...selectionAfter(row.lineup as Entries, lineup as Entries, chosen, reading.leftOut?.get(row.id)?.get(member) ?? [])].map((entry_id) => ({ entry_id })) }]
  const regrouped = row.series_id !== undefined && Boolean(reading.series?.has(row.id))
  const seriesId = regrouped ? reading.series!.get(row.id)! : row.series_id
  const group = seriesId ? reading.groups?.get(seriesId) : undefined
  return {
    ...row,
    ...(reading.statuses?.has(row.id) ? { lifecycle_status: reading.statuses.get(row.id)! } : {}),
    ...(site ? { venue_id: site.venue_id, ...(row.venue !== undefined ? { venue: site.venue, city: site.city } : {}) } : {}),
    ...(lineup ? { lineup } : {}),
    ...(picks ? { picks } : {}),
    ...(regrouped ? { series_id: seriesId } : {}),
    ...(regrouped || group ? { ...(row.group !== undefined ? { group: group ?? null } : {}), ...(row.series !== undefined ? { series: group ? { type: group.type } : null } : {}) } : {}),
    ...(moved ? { date_time: moved.start, ...(row.time_local !== undefined ? { time_local: moved.time } : {}) } : {}),
    place: place && { ...place, ...(venueId ? reading.places?.get(venueId) : undefined), time_zone: zone ?? null },
  }
}
