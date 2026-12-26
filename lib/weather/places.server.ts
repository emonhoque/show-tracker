import 'server-only'
import { normalizeRegion, textRegionOf } from '@/lib/place-identity'
import { placeKey } from '@/lib/weather/place-key'
import { US_PLACES } from '@/lib/weather/us-places'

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

/**
 * Where a venue's city is, or null: outside the United States, no state, a state that contradicts the city's text, a name the list does
 * not know, or one that means several places in its state. Nothing is guessed, and the venue's street address is not used.
 */
export function placeOf(venue: VenueWhere): Coordinates | null {
  if (venue.country !== 'US' || !venue.city) return null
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
