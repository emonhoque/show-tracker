// "Open in Maps" for venue pages (P6, DEC-137): a standard Google Maps search URL built from the venue's own text.
// No embedded map, geocoding API, key or dependency. https://developers.google.com/maps/documentation/urls/get-started

import type { MapsService } from '@/lib/link-services'
import { placeLabel } from '@/lib/place-label'
import { pointOf } from '@/lib/venue-guide'

type Place = { name: string; address?: string | null; city?: string | null; region?: string | null; country?: string | null }

/** A venue as one line to paste into a message or a maps app: name, street address and place (lib/place-label.ts), each once. */
export const placeText = (venue: Place): string => placeQuery(venue)

const placeQuery = (venue: Place) => [venue.name, venue.address, placeLabel(venue)]
  .map((part) => (part ?? '').replace(/\s+/g, ' ').trim())
  .filter((part, index, all) => part.length > 0 && all.indexOf(part) === index)
  .join(', ')

export function mapsSearchUrl(venue: Place): string {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: placeQuery(venue) }).toString()
}

/** How somebody gets there. Both services know all three; a bicycle has no link of its own. */
export type TravelMode = 'transit' | 'driving' | 'walking'
const APPLE_MODE: Record<TravelMode, string> = { transit: 'r', driving: 'd', walking: 'w' }
type Destination = Place & { latitude?: number | string | null; longitude?: number | string | null }

/**
 * Directions from where the reader is to the venue (FT-0144): to its stored point when it has one, else to its text. The maps app finds
 * the way and its times; nothing about the reader is asked or sent from here.
 * Google: https://developers.google.com/maps/documentation/urls/get-started · Apple: the map links below, which every system version opens.
 */
export function directionsUrl(service: MapsService, venue: Destination, mode: TravelMode): string {
  const point = pointOf(venue)
  const destination = point ? `${point.latitude},${point.longitude}` : placeQuery(venue)
  return service === 'apple'
    ? 'https://maps.apple.com/?' + new URLSearchParams({ daddr: destination, dirflg: APPLE_MODE[mode] }).toString()
    : 'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination, travelmode: mode }).toString()
}

/** The venue itself in a maps app, found by its name and address. */
export const mapsUrl = (service: MapsService, venue: Place): string => (service === 'apple' ? appleMapsUrl(venue) : mapsSearchUrl(venue))

// The same search in Apple Maps (event companion, FT-0172), from the same text: no geocoding, key or location access.
// https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/MapLinks/MapLinks.html
export function appleMapsUrl(venue: Place): string {
  return 'https://maps.apple.com/?' + new URLSearchParams({ q: placeQuery(venue) }).toString()
}
