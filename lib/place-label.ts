// V2.2 (FT-0368): the one way a venue's place is written on a page, in a shared text or in a calendar file.
//   * United States: the city and the state's code, "Boston, MA".
//   * Anywhere else: the city and the country's name, "Toronto, Canada", without a province or region.
//   * Country not set on the venue (or no venue record): the stored city text exactly as it is. Nothing is guessed, because the codes
//     people write are ambiguous ("Tijuana, BC", "Amsterdam, NL", "Darwin, NT").
// Display only. Searching, matching, counting, forms and exports keep using the stored values. Pure and client-safe.

import { isPlaceholderVenueText } from '@/lib/entities'
import { normalizeRegion, textRegionOf } from '@/lib/place-identity'
import { countryName, normalizeCountryInput } from '@/lib/venue-region'

/** The region and country an administrator set on a venue (public.venues, MIG-094). */
export interface VenuePlace { region: string | null; country: string | null }

/** Embedded on a `shows` select: the place of the show's venue record, many-to-one (null when the show has none). */
export const VENUE_PLACE_EMBED = 'venue_place:venues(region, country)'

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f.]/g, '').trim()

export function placeLabel(place: { city?: string | null; region?: string | null; country?: string | null }): string {
  const stored = place.city ?? ''
  const city = stored.trim().replace(/\s+/g, ' ')
  const country = place.country?.trim() || null
  const name = countryName(country)
  if (!city || !country || !name || isPlaceholderVenueText(city)) return stored

  const regionKey = (text: string) => normalizeRegion(plain(text), country).toLowerCase()
  const region = place.region?.trim() ? normalizeRegion(place.region, country) : null
  const parts = city.split(',').map((part) => part.trim()).filter(Boolean)
  if (parts.length === 0) return stored

  // The country, when the text already ends in it ("London, England", "London UK"), is written once.
  while (parts.length > 1 && normalizeCountryInput(plain(parts[parts.length - 1])) === country) parts.pop()
  const end = parts.length - 1
  const tail = /^(.*\S)\s+([A-Z]{2,3})$/.exec(parts[end])
  if (tail && normalizeCountryInput(tail[2]) === country) parts[end] = tail[1]

  // The state or province the text itself ends in: after a comma in any spelling, or a code after a space ("Boston MA").
  let written: string | null = null
  if (parts.length > 1) {
    const last = plain(parts[end])
    const code = normalizeRegion(last, country)
    if (region && regionKey(last) === regionKey(region)) written = region
    else if (textRegionOf(`x, ${code}`)?.country === country) written = code
    // It names a state or province of another country: the text and the venue disagree, so nothing is rewritten.
    else if (textRegionOf(`x, ${last}`)) return stored
    // Another country's own region code ("Sydney, NSW").
    else if (country !== 'US' && /^[A-Z]{2,3}$/.test(last)) written = last
    if (written) parts.pop()
  } else {
    const spaced = textRegionOf(plain(parts[0]))
    if (spaced) {
      if (spaced.country !== country && !(region && regionKey(spaced.region) === regionKey(region))) return stored
      written = spaced.region
      parts[0] = parts[0].replace(/\s+\S+$/, '')
    }
  }

  const base = parts.join(', ')
  if (country === 'US') {
    // The text names one state and the venue another: as stored.
    if (written && region && regionKey(written) !== regionKey(region)) return stored
    const state = region ?? written
    return state ? `${base}, ${state}` : base
  }
  return plain(base).toLowerCase() === plain(name).toLowerCase() ? base : `${base}, ${name}`
}

/** The place of a show: its own city text with the region and country of its venue record, when the read carried them. */
export const showPlace = (show: { city?: string | null; venue_place?: VenuePlace | null }): string =>
  placeLabel({ city: show.city, region: show.venue_place?.region, country: show.venue_place?.country })
