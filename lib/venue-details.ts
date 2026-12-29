// V2.2: the one rule for what a venue's record still lacks, used by the Missing details view of Venue Management for its list, its
// counts and the labels on its rows, so the three can never disagree. Pure and client-safe; it only reports, nothing is filled in.
//   * Location: the country is not set, or the venue is in the United States or Canada and its state or province is not.
//     Elsewhere the country alone is complete (lib/place-label.ts writes "Paris, France").
//   * Street address, time zone and artwork: empty. A time zone the application cannot read (EST) counts as one of its own: it is not empty,
//     and Data Management counts it apart (the rule of private function admin_data_overview, venues_unknown_time_zone).
//   * Coordinates (FT-0239): none, or a point that is probably wrong (lib/venue-guide.ts).
//   * A placeholder ("TBA", "Secret location") is not a place, so it never lacks anything. Only its time zone can be wrong.
import { z } from 'zod'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { isPlaceholderVenueText } from '@/lib/entities'
import { venueDirectoryQuery, type DirectoryVenue, type VenueDirectoryPage } from '@/lib/admin-directories'

/** In the order the venue form asks for them, so the first one is the first field to fill in. */
export const VENUE_DETAILS = ['address', 'time_zone', 'zone_unknown', 'location', 'coordinates', 'artwork'] as const
export type VenueDetail = (typeof VENUE_DETAILS)[number]

type VenueRecord = Pick<DirectoryVenue, 'name' | 'address' | 'image_url' | 'region' | 'country' | 'time_zone' | 'latitude' | 'coordinate_doubt'>
const empty = (value: string | null | undefined) => !value?.trim()
const needsRegion = (country: string | null | undefined) => country === 'US' || country === 'CA'

/** What the venue lacks. A field the read did not carry (`undefined`) is unknown, not missing. */
export function missingDetails(venue: VenueRecord): VenueDetail[] {
  // A fault wherever it stands: a placeholder's shows are read on its clock too.
  const zoneUnknown = !empty(venue.time_zone) && !isCalendarTimeZone(venue.time_zone)
  if (isPlaceholderVenueText(venue.name)) return zoneUnknown ? ['zone_unknown'] : []
  const missing: VenueDetail[] = []
  if (venue.address !== undefined && empty(venue.address)) missing.push('address')
  if (venue.time_zone !== undefined && empty(venue.time_zone)) missing.push('time_zone')
  if (zoneUnknown) missing.push('zone_unknown')
  if (venue.country !== undefined && (empty(venue.country) || (needsRegion(venue.country) && empty(venue.region)))) missing.push('location')
  if (venue.latitude === null || venue.coordinate_doubt) missing.push('coordinates')
  if (venue.image_url !== undefined && empty(venue.image_url)) missing.push('artwork')
  return missing
}

/** The quick filters. "Anything missing" leaves artwork and coordinates out: directions work from the address, and counting either would list nearly every venue. */
export const MISSING_FILTERS = ['any', 'location', 'address', 'time_zone', 'zone_unknown', 'coordinates', 'artwork'] as const
const OPTIONAL: ReadonlySet<VenueDetail> = new Set(['coordinates', 'artwork'])
/** Whether a row of this filter names the detail: an optional one only where it was asked for, a doubtful point always. */
export const namedIn = (filter: MissingFilter, detail: VenueDetail, venue: Pick<VenueRecord, 'coordinate_doubt'>) =>
  !OPTIONAL.has(detail) || filter === detail || (detail === 'coordinates' && Boolean(venue.coordinate_doubt))
export type MissingFilter = (typeof MISSING_FILTERS)[number]
export const MISSING_FILTER_LABELS: Record<MissingFilter, string> = {
  any: 'Anything missing',
  location: 'Location',
  address: 'Street address',
  time_zone: 'Time zone',
  zone_unknown: 'Unknown time zone',
  coordinates: 'Coordinates',
  artwork: 'Artwork',
}
export const lacks = (missing: readonly VenueDetail[], filter: MissingFilter): boolean =>
  filter === 'any' ? missing.some((detail) => !OPTIONAL.has(detail)) : missing.includes(filter)

/** The short label on a row. A location that lacks only one part says which. */
export function missingLabel(venue: Pick<VenueRecord, 'country' | 'region' | 'coordinate_doubt'>, detail: VenueDetail): string {
  if (detail === 'address') return 'No address'
  if (detail === 'time_zone') return 'No time zone'
  if (detail === 'zone_unknown') return 'Unknown time zone'
  if (detail === 'coordinates') return venue.coordinate_doubt ?? 'No coordinates'
  if (detail === 'artwork') return 'No artwork'
  if (venue.country === 'US') return 'No state'
  if (venue.country === 'CA') return 'No province'
  return empty(venue.region) ? 'No location' : 'No country'
}

/** The field of the venue form to start on: the one the chosen filter is about, or the first of what is missing. */
export type VenueField = 'address' | 'time_zone' | 'region' | 'country' | 'coordinates' | 'artwork'
export function firstMissingField(venue: VenueRecord, filter: MissingFilter): VenueField | undefined {
  const missing = missingDetails(venue)
  const detail = filter !== 'any' && missing.includes(filter) ? filter : missing[0]
  if (detail === 'zone_unknown') return 'time_zone'
  return detail === 'location' ? (empty(venue.region) ? 'region' : 'country') : detail
}

export type MissingCounts = Record<MissingFilter, number>
export interface VenueMissingPage extends VenueDirectoryPage { counts: MissingCounts }

export const venueMissingQuery = venueDirectoryQuery.omit({ filter: true }).extend({ view: z.literal('missing'), missing: z.enum(MISSING_FILTERS).optional() })

/** One page of the venues that lack what `filter` asks for, in the order given, with the count of every filter over the same venues. */
export function missingPage(venues: readonly DirectoryVenue[], filter: MissingFilter, offset: number, limit: number): VenueMissingPage {
  const counts: MissingCounts = { any: 0, location: 0, address: 0, time_zone: 0, zone_unknown: 0, coordinates: 0, artwork: 0 }
  const listed: DirectoryVenue[] = []
  for (const venue of venues) {
    const missing = missingDetails(venue)
    for (const key of MISSING_FILTERS) if (lacks(missing, key)) counts[key]++
    if (lacks(missing, filter)) listed.push(venue)
  }
  return { total: listed.length, offset, limit, venues: listed.slice(offset, offset + limit), counts }
}

export type VenueView = 'directory' | 'missing' | 'duplicates' | 'stamps' | 'guides'
/** What an address asks for. The filters this view replaced (?filter=no_address, ?filter=no_region) and the duplicates filter open their view. */
export function venueStart(params: URLSearchParams): { view: VenueView; missing: MissingFilter } {
  const view = params.get('view')
  const filter = params.get('filter')
  const missing = MISSING_FILTERS.find((candidate) => candidate === params.get('missing')) ?? 'any'
  if (view === 'missing') return { view, missing }
  if (view === 'stamps' || view === 'guides') return { view, missing: 'any' }
  if (view === 'duplicates' || filter === 'duplicates') return { view: 'duplicates', missing: 'any' }
  if (filter === 'no_address') return { view: 'missing', missing: 'address' }
  if (filter === 'no_region') return { view: 'missing', missing: 'location' }
  return { view: 'directory', missing: 'any' }
}
