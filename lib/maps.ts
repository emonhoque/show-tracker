// "Open in Maps" for venue pages (P6, DEC-137): a standard Google Maps search URL built from the venue's own text.
// No embedded map, geocoding API, key or dependency. https://developers.google.com/maps/documentation/urls/get-started

export function mapsSearchUrl(venue: { name: string; address?: string | null; city?: string | null }): string {
  const parts = [venue.name, venue.address, venue.city]
    .map((part) => (part ?? '').replace(/\s+/g, ' ').trim())
    .filter((part, index, all) => part.length > 0 && all.indexOf(part) === index)
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: parts.join(', ') }).toString()
}
