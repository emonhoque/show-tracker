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
