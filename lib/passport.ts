// V2.2 WS-J (FT-0202): the Concert Passport. Stamps for the venues, cities, regions and countries a member has been to, from the same
// attended facts as goals (lib/goal-facts.ts). Pure. A place is placed only by the country, and the region if any, an administrator set
// on the venue: nothing is guessed, and a venue without one still gets its stamp, in a "Country not set" group. A city is the same identity Goals count
// (lib/place-identity.ts): "Boston" and "Boston, MA" are one stamp when their place is established, and two cities of one name in
// different regions or countries are different stamps.

import type { AttendedFact } from '@/lib/goals'
import { venueDay } from '@/lib/show-calendar'

/** One attended show behind a stamp. */
export interface StampShow {
  id: string
  slug: string | null
  /** The day it counts by and is ordered by, in the one show zone. Never shown: a stamp's place, look and number follow from it. */
  day: string
  /** The day as printed: the venue's own. A 10 PM show in Los Angeles is stamped with its own evening. */
  printed: string
  title: string
}
export interface VenueStamp { key: string; name: string; /** The number of its stamp design, as stored with the venue. */ design: number | null; first: string; visits: number; /** Every visit, oldest first. */ shows: StampShow[] }
export interface CityStamp { key: string; name: string; first: string; visits: number; venues: VenueStamp[] }
export interface RegionGroup { region: string | null; cities: CityStamp[] }
export interface CountryGroup { country: string | null; regions: RegionGroup[] }
export interface Passport {
  totals: { venues: number; cities: number; regions: number; countries: number }
  /** Countries in the order first visited; a country with no region data last. Within it, regions with a name first. */
  groups: CountryGroup[]
  /** Venues whose country is not set (they still have stamps). A country without a region is a place: some have none. */
  unplacedVenues: number
}

export const UNKNOWN_CITY = 'Unknown city'
/** What counts as one city's page. */
export const passportCityKey = (city: string | null, country: string | null) => city ?? (country ? `city:unknown|${country}` : 'city:unknown')

export function buildPassport(facts: readonly AttendedFact[]): Passport {
  type Venue = VenueStamp & { cityKey: string; cityName: string; region: string | null; country: string | null }
  const venues = new Map<string, Venue>()
  for (const fact of [...facts].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
    if (!fact.venue) continue
    const show: StampShow = { id: fact.id, slug: fact.show?.slug ?? null, day: fact.day, printed: venueDay(fact.startsAt, fact.show?.time_zone), title: fact.show?.title || 'Untitled show' }
    const existing = venues.get(fact.venue)
    if (existing) { existing.visits += 1; existing.shows.push(show); continue }
    const place = fact.place
    venues.set(fact.venue, {
      key: fact.venue, name: place?.venueName || 'Unnamed venue', design: place?.stampDesign ?? null, first: fact.day, visits: 1, shows: [show],
      // An unnamed city is one stamp per country, so a country is never hidden behind another one's unnamed city.
      cityKey: passportCityKey(fact.city, place?.country ?? null), cityName: place?.city || UNKNOWN_CITY, region: place?.region ?? null, country: place?.country ?? null,
    })
  }

  // One stamp per city identity. Its place is the one an administrator set on any of its venues; a city none of whose venues has one
  // is shown under "Country not set".
  const cities = new Map<string, { stamp: CityStamp; region: string | null; country: string | null }>()
  for (const venue of venues.values()) {
    const city = cities.get(venue.cityKey) ?? { stamp: { key: venue.cityKey, name: venue.cityName, first: venue.first, visits: 0, venues: [] }, region: null, country: null }
    city.stamp.visits += venue.visits
    if (venue.first < city.stamp.first) city.stamp.first = venue.first
    city.stamp.venues.push({ key: venue.key, name: venue.name, design: venue.design, first: venue.first, visits: venue.visits, shows: venue.shows })
    // A country alone places the city; a venue that also has the region completes it.
    if (venue.country && (!city.country || (!city.region && city.country === venue.country))) { city.region = venue.region; city.country = venue.country }
    cities.set(venue.cityKey, city)
  }

  const countries = new Map<string, { country: string | null; first: string; regions: Map<string, { region: string | null; first: string; cities: CityStamp[] }> }>()
  for (const city of cities.values()) {
    const countryKey = city.country ?? ''
    const country = countries.get(countryKey) ?? { country: city.country, first: city.stamp.first, regions: new Map() }
    if (city.stamp.first < country.first) country.first = city.stamp.first
    countries.set(countryKey, country)
    const regionKey = city.region ? city.region.toLowerCase() : ''
    const region = country.regions.get(regionKey) ?? { region: city.region, first: city.stamp.first, cities: [] }
    if (city.stamp.first < region.first) region.first = city.stamp.first
    region.cities.push(city.stamp)
    country.regions.set(regionKey, region)
  }

  const byFirst = <T extends { first: string }>(a: T, b: T) => a.first.localeCompare(b.first)
  const groups: CountryGroup[] = [...countries.values()]
    .sort((a, b) => (a.country === null ? 1 : 0) - (b.country === null ? 1 : 0) || byFirst(a, b))
    .map((country) => ({
      country: country.country,
      regions: [...country.regions.values()]
        .sort((a, b) => (a.region === null ? 1 : 0) - (b.region === null ? 1 : 0) || byFirst(a, b))
        .map((region) => ({ region: region.region, cities: [...region.cities].sort(byFirst).map((city) => ({ ...city, venues: [...city.venues].sort(byFirst) })) })),
    }))

  const regionKeys = new Set<string>()
  const countryKeys = new Set<string>()
  for (const group of groups) {
    if (!group.country) continue
    countryKeys.add(group.country)
    for (const region of group.regions) if (region.region) regionKeys.add(`${group.country}|${region.region.toLowerCase()}`)
  }
  const unplacedVenues = [...venues.values()].filter((venue) => !venue.country).length
  return { totals: { venues: venues.size, cities: cities.size, regions: regionKeys.size, countries: countryKeys.size }, groups, unplacedVenues }
}
