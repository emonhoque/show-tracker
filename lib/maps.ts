// "Open in Maps" for venue pages (P6, DEC-137): a standard Google Maps search URL built from the venue's own text.
// No embedded map, geocoding API, key or dependency. https://developers.google.com/maps/documentation/urls/get-started

type Place = { name: string; address?: string | null; city?: string | null }

/** A venue as one line to paste into a message or a maps app: name, street address and city, each once. */
export const placeText = (venue: Place): string => placeQuery(venue)

const placeQuery = (venue: Place) => [venue.name, venue.address, venue.city]
  .map((part) => (part ?? '').replace(/\s+/g, ' ').trim())
  .filter((part, index, all) => part.length > 0 && all.indexOf(part) === index)
  .join(', ')

export function mapsSearchUrl(venue: Place): string {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: placeQuery(venue) }).toString()
}

// The same search in Apple Maps (event companion, FT-0172), from the same text: no geocoding, key or location access.
// https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/MapLinks/MapLinks.html
export function appleMapsUrl(venue: Place): string {
  return 'https://maps.apple.com/?' + new URLSearchParams({ q: placeQuery(venue) }).toString()
}
