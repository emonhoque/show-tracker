/**
 * The shared presentation order for ranked artists and venues (MAINT-09.3c, DEC-194 group F). The count is the
 * statistic; everything after it only decides which of two equal entries is listed first. Every input must come from
 * the same attendance as the count (same member or community, same year, same billing view), so a tie-break never
 * borrows another scope's figures. No popularity of any kind is an input.
 */
export interface ArtistOrderFacts {
  key: string
  name: string
  /** Eligible shows (for the community: attendances). One per artist and show, at the highest billing. */
  count: number
  headlined: number
  supported: number
  /** Start of the most recent eligible show, in milliseconds. */
  lastSeen: number
}

export type VenueOrderFacts = Pick<ArtistOrderFacts, 'key' | 'name' | 'count' | 'lastSeen'>

// A fixed locale, so the server and every browser list equal names the same way.
const byName = (a: VenueOrderFacts, b: VenueOrderFacts) => a.name.localeCompare(b.name, 'en-US')
const byKey = (a: VenueOrderFacts, b: VenueOrderFacts) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/** Shows, headlining, support, most recent, name, stable identifier. */
export const compareArtistAttendance = (a: ArtistOrderFacts, b: ArtistOrderFacts): number =>
  b.count - a.count || b.headlined - a.headlined || b.supported - a.supported || b.lastSeen - a.lastSeen
  || byName(a, b) || byKey(a, b)

/** Visits, most recent visit, name, stable identifier. */
export const compareVenueAttendance = (a: VenueOrderFacts, b: VenueOrderFacts): number =>
  b.count - a.count || b.lastSeen - a.lastSeen || byName(a, b) || byKey(a, b)
