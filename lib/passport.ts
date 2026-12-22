// V2.2 WS-J (FT-0202): the Concert Passport. Stamps for the venues, cities, regions and countries a member has been to, from the same
// attended facts as goals (lib/goal-facts.ts). Pure. A place is placed only by a region an administrator set on the venue: nothing
// is guessed, and a venue without one still gets its stamp, in a "Region not set" group. Two cities of one name in different
// regions (or countries) are different stamps.

import type { AttendedFact } from '@/lib/goals'

export interface VenueStamp { key: string; name: string; first: string; visits: number }
export interface CityStamp { key: string; name: string; first: string; visits: number; venues: VenueStamp[] }
export interface RegionGroup { region: string | null; cities: CityStamp[] }
export interface CountryGroup { country: string | null; regions: RegionGroup[] }
export interface Passport {
  totals: { venues: number; cities: number; regions: number; countries: number }
  /** Countries in the order first visited; a country with no region data last. Within it, regions with a name first. */
  groups: CountryGroup[]
  /** Venues whose region or country is not set (they still have stamps). */
  unplacedVenues: number
}

const normalize = (text: string) => text.normalize('NFKC').replace(/\./g, '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US')

export function buildPassport(facts: readonly AttendedFact[]): Passport {
  type Venue = VenueStamp & { city: string; region: string | null; country: string | null }
  const venues = new Map<string, Venue>()
  for (const fact of [...facts].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
    if (!fact.venue) continue
    const existing = venues.get(fact.venue)
    if (existing) { existing.visits += 1; continue }
    const place = fact.place
    const region = place?.region ?? null
    const country = place?.country ?? null
    venues.set(fact.venue, {
      key: fact.venue, name: place?.venueName || 'Unnamed venue', first: fact.day, visits: 1,
      city: place?.city || 'Unknown city', region: region && country ? region : null, country,
    })
  }

  const countries = new Map<string, { country: string | null; first: string; regions: Map<string, { region: string | null; first: string; cities: Map<string, CityStamp> }> }>()
  for (const venue of venues.values()) {
    const countryKey = venue.country ?? ''
    const country = countries.get(countryKey) ?? { country: venue.country, first: venue.first, regions: new Map() }
    if (venue.first < country.first) country.first = venue.first
    countries.set(countryKey, country)
    const regionKey = venue.region ? normalize(venue.region) : ''
    const region = country.regions.get(regionKey) ?? { region: venue.region, first: venue.first, cities: new Map() }
    if (venue.first < region.first) region.first = venue.first
    country.regions.set(regionKey, region)
    const cityKey = normalize(venue.city)
    const city = region.cities.get(cityKey) ?? { key: `${countryKey}|${regionKey}|${cityKey}`, name: venue.city, first: venue.first, visits: 0, venues: [] }
    city.visits += venue.visits
    if (venue.first < city.first) city.first = venue.first
    city.venues.push({ key: venue.key, name: venue.name, first: venue.first, visits: venue.visits })
    region.cities.set(cityKey, city)
  }

  const byFirst = <T extends { first: string }>(a: T, b: T) => a.first.localeCompare(b.first)
  const groups: CountryGroup[] = [...countries.values()]
    .sort((a, b) => (a.country === null ? 1 : 0) - (b.country === null ? 1 : 0) || byFirst(a, b))
    .map((country) => ({
      country: country.country,
      regions: [...country.regions.values()]
        .sort((a, b) => (a.region === null ? 1 : 0) - (b.region === null ? 1 : 0) || byFirst(a, b))
        .map((region) => ({
          region: region.region,
          cities: [...region.cities.values()].sort(byFirst).map((city) => ({ ...city, venues: [...city.venues].sort(byFirst) })),
        })),
    }))

  const regionKeys = new Set<string>()
  const countryKeys = new Set<string>()
  let cities = 0
  let unplacedVenues = 0
  for (const country of groups) {
    if (country.country) countryKeys.add(country.country)
    for (const region of country.regions) {
      if (region.region && country.country) regionKeys.add(`${country.country}|${normalize(region.region)}`)
      cities += region.cities.length
      if (!region.region || !country.country) unplacedVenues += region.cities.reduce((sum, city) => sum + city.venues.length, 0)
    }
  }
  return { totals: { venues: venues.size, cities, regions: regionKeys.size, countries: countryKeys.size }, groups, unplacedVenues }
}
