import 'server-only'
import { normalizeRegion, regionName, textRegionOf } from '@/lib/place-identity'
import { normalizeCountryInput } from '@/lib/venue-region'
import { placeKey } from '@/lib/weather/place-key'
import { US_PLACES } from '@/lib/weather/us-places'
import { WORLD_PLACES } from '@/lib/weather/world-places'

/** What a venue says about where it is (public.venues). */
export interface VenueWhere { city: string | null; region: string | null; country: string | null }
export interface Coordinates { lat: number; lon: number }

/** The city's own name and the state its text ends in: "Boston, MA", "Boston MA", "Washington, D.C.", "Boston, Massachusetts". */
function cityAndState(text: string): { city: string; state: string | null } {
  const plain = text.replace(/\./g, '').trim().replace(/,\s*(?:USA?|United States)$/i, '')
  const coded = textRegionOf(plain)
  if (coded?.country === 'US') return { city: coded.base, state: coded.region }
  const comma = plain.lastIndexOf(',')
  const state = comma > 0 ? normalizeRegion(plain.slice(comma + 1), 'US') : ''
  return Object.hasOwn(US_PLACES, state) ? { city: plain.slice(0, comma), state } : { city: plain, state: null }
}

/** A city text abroad without the country it may end in ("London, England"), and the region behind its comma or in a province's code. */
function cityAbroad(text: string, country: string): { city: string; region: string | null } {
  const parts = text.replace(/\./g, '').split(',').map((part) => part.trim()).filter(Boolean)
  while (parts.length > 1 && normalizeCountryInput(parts[parts.length - 1]) === country) parts.pop()
  const coded = textRegionOf(parts.join(', '))
  if (coded && coded.country === country) return { city: coded.base, region: coded.region }
  return { city: parts[0] ?? '', region: parts.length > 1 ? parts[parts.length - 1] : null }
}

/** A city outside the United States. Of several in one country, the one in the venue's region; where no region is given, the most populous. */
function placeAbroad(venue: { city: string; region: string | null; country: string }): Coordinates | null {
  const list = Object.hasOwn(WORLD_PLACES, venue.country) ? WORLD_PLACES[venue.country] : null
  if (!list) return null
  const written = cityAbroad(venue.city, venue.country)
  const regions = [venue.region, written.region].flatMap((region) => (region?.trim() ? [placeKey(regionName(region, venue.country))] : []))
  // A province is known by its code or name, so there venue, text and list have to agree. Elsewhere a region can be written in many ways,
  // so it only decides between places of one name: none of them in the region given means no forecast, not that of another city.
  const strict = venue.country === 'CA'
  if (strict && new Set(regions).size > 1) return null
  const key = placeKey(written.city)
  const found = [key, key.replace(/ city$/, '')].filter(Boolean).map((name) => list.split('|').filter((entry) => entry.startsWith(`${name},`))
    .map((entry) => entry.split(','))).find((entries) => entries.length > 0) ?? []
  const entry = found.find(([, region]) => region && regions.includes(region)) ?? (regions.length > 0 && (strict || found.length > 1) ? undefined : found[0])
  return entry ? { lat: Number(entry[2]), lon: Number(entry[3]) } : null
}

/**
 * Where a venue's city is, or null: no country, no state, a state that contradicts the city's text, or a name the list
 * does not know. The venue's street address is not used.
 */
export function placeOf(venue: VenueWhere | null | undefined): Coordinates | null {
  if (!venue?.country || !venue.city) return null
  if (venue.country !== 'US') return placeAbroad({ city: venue.city, region: venue.region, country: venue.country })
  const written = cityAndState(venue.city)
  const set = venue.region?.trim() ? normalizeRegion(venue.region, 'US') : null
  if (set && written.state && set !== written.state) return null
  const state = set ?? written.state
  const list = state && Object.hasOwn(US_PLACES, state) ? US_PLACES[state] : null
  if (!list) return null
  const key = placeKey(written.city)
  // "New York City" is listed as New York, "The Bronx" as Bronx; "Kansas City" and "The Woodlands" are found as they are.
  for (const name of [key, key.replace(/ city$/, ''), key.replace(/^the /, '')]) {
    const at = name ? list.indexOf(`|${name},`) : -1
    if (at < 0) continue
    const [, lat, lon] = list.slice(at + 1, list.indexOf('|', at + 1)).split(',')
    return { lat: Number(lat), lon: Number(lon) }
  }
  return null
}

// ---- Every place of a name (V2.3.1) ----------------------------------------------------------------------------------------
// placeOf answers with one city or none, for a forecast. A question about several is answered with all of them here.

export interface NamedPlace { name: string; region: string | null; country: string; latitude: number; longitude: number }

const entriesOf = (list: string) => list.split('|').filter(Boolean).map((entry) => entry.split(','))
const inStates = (key: string, states: readonly string[]): NamedPlace[] => states.flatMap((state) => {
  if (!Object.hasOwn(US_PLACES, state)) return []
  const list = US_PLACES[state], at = list.indexOf(`|${key},`)
  if (at < 0) return []
  const [, latitude, longitude] = list.slice(at + 1, list.indexOf('|', at + 1)).split(',')
  return [{ name: '', region: state, country: 'US', latitude: Number(latitude), longitude: Number(longitude) }]
})
const inCountries = (key: string, countries: readonly string[]): NamedPlace[] => countries.flatMap((country) => (Object.hasOwn(WORLD_PLACES, country) ? entriesOf(WORLD_PLACES[country]) : [])
  .filter(([name]) => name === key).map(([, region, latitude, longitude]) => ({ name: '', region: region || null, country, latitude: Number(latitude), longitude: Number(longitude) })))

/** The known places a venue's city can mean, with what its region and country leave open. Those of the country come first when none is named. */
export function placesNamed({ city, region = null, country = null }: { city: string | null; region?: string | null; country?: string | null }): NamedPlace[] {
  if (!city?.trim()) return []
  const us = cityAndState(city)
  const abroad = country && country !== 'US' ? cityAbroad(city, country) : null
  const tail = textRegionOf(city.replace(/\./g, '').trim())
  const written = abroad?.city || (tail ? tail.base : us.city.split(',')[0])
  const given = region?.trim() || abroad?.region || null
  const state = (region?.trim() ? normalizeRegion(region, 'US') : us.state) ?? null
  const isState = state !== null && Object.hasOwn(US_PLACES, state)
  const province = placeKey(regionName(given ?? tail?.region ?? '', 'CA'))
  const isProvince = !country && !isState && tail?.country === 'CA'
  const label = written.trim()
  const key = placeKey(written)
  for (const name of [...new Set([key, key.replace(/ city$/, ''), key.replace(/^the /, '')])].filter(Boolean)) {
    let found: NamedPlace[]
    if (country === 'US' || (!country && isState)) found = inStates(name, isState ? [state] : region?.trim() ? [] : Object.keys(US_PLACES))
    else if (country || isProvince) {
      const all = inCountries(name, [country ?? 'CA'])
      const inside = given || isProvince ? all.filter((place) => place.region === (country === 'CA' || isProvince ? province : placeKey(given!))) : []
      // A region is written in many ways abroad, so it only narrows down places of one name. A Canadian province has to be right.
      found = inside.length > 0 ? inside : country === 'CA' && given ? [] : all
    } else found = region?.trim() ? inCountries(name, Object.keys(WORLD_PLACES)).filter((place) => place.region === placeKey(region)) : [...inStates(name, Object.keys(US_PLACES)), ...inCountries(name, Object.keys(WORLD_PLACES))]
    if (found.length > 0) return found.map((place) => ({ ...place, name: label }))
  }
  return []
}

/** Where the known places of a country are. */
export const pointsOfCountry = (country: string): Array<{ latitude: number; longitude: number }> =>
  (Object.hasOwn(WORLD_PLACES, country) ? entriesOf(WORLD_PLACES[country]) : []).map(([, , latitude, longitude]) => ({ latitude: Number(latitude), longitude: Number(longitude) }))
