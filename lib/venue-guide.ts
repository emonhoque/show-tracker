// Where a venue is and what helps on the way there (FT-0296, FT-0144, FT-0143, FT-0146; MIG-128). Administrators curate it in the app or with an
// import file; members only read it. A map service is asked only while an administrator edits (lib/nearby). Pure and client-safe.
import { zoneOffsetMinutes } from '@/lib/calendar-time-zone'

export const POINT_KINDS = ['entrance', 'venue'] as const
export type PointKind = (typeof POINT_KINDS)[number]

export interface VenueGuide {
  latitude: number | null
  longitude: number | null
  /** Where the point is from, for example "OpenStreetMap". */
  coordinates_source: string | null
  /** What the point marks: the entrance, or the venue in general. Null: nobody said (MIG-138). */
  coordinates_point: PointKind | null
  coordinates_checked_on: string | null
  website_url: string | null
  directions_url: string | null
  /** One line each, nearest first: "Name; lines; minutes on foot". */
  stations: string[] | null
  transit_note: string | null
  /** One line each: "Name; address or remark; minutes on foot". */
  parking_places: string[] | null
  parking_note: string | null
  /** Where stations, parking and minutes are from, when a map service gave them. */
  places_source: string | null
  entry_note: string | null
  access_note: string | null
  guide_checked_on: string | null
  /** The guides are off for members and an administrator is looking at them (lib/venue-guide-access.server.ts). Not a column. */
  guide_preview?: boolean
}
export const VENUE_GUIDE_COLUMNS = 'latitude, longitude, coordinates_source, coordinates_point, coordinates_checked_on, website_url, directions_url, stations, transit_note, parking_places, parking_note, places_source, entry_note, access_note, guide_checked_on'

/** The fields an administrator writes, by the name they have in the form, in a file and in the database. */
export const GUIDE_FIELDS = ['coordinates', 'coordinates_source', 'coordinates_point', 'website_url', 'directions_url', 'stations', 'transit_note', 'parking_places', 'parking_note', 'places_source', 'entry_note', 'access_note'] as const
export type GuideField = (typeof GUIDE_FIELDS)[number]
export const GUIDE_LINES_MAX = 8
export const GUIDE_NOTE_MAX = 600

export interface Point { latitude: number; longitude: number }
type Placed = { latitude?: number | string | null; longitude?: number | string | null }
export const pointOf = (venue: Placed | null | undefined): Point | null =>
  venue?.latitude == null || venue.longitude == null ? null : { latitude: Number(venue.latitude), longitude: Number(venue.longitude) }
/** "42.3467, -71.0972": the one way a point is written, in files, in the form and in links. */
export const pointText = (point: Point | null): string | null => (point ? `${point.latitude}, ${point.longitude}` : null)

const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)`
const PLAIN = new RegExp(`^(?:geo:)?${NUMBER}\\s*[,;\\s]\\s*${NUMBER}(?:[?;].*)?$`, 'i')
const DEGREES = /^(\d{1,3}(?:\.\d+)?)°?\s*([NS])\s*[,;\s]\s*(\d{1,3}(?:\.\d+)?)°?\s*([EW])$/i
const OSM = /^https?:\/\/(?:www\.)?(?:openstreetmap\.org|osm\.org)\//i

/** Reads a point somebody typed or pasted: two numbers, a geo: address, degrees with N/S and E/W, or a link to OpenStreetMap. */
export function readCoordinates(input: string): { ok: true; value: string; decimals: number } | { ok: false; error: string } {
  const text = input.trim()
  const bad = (error: string) => ({ ok: false as const, error })
  let pair: [string, string] | null = null
  if (OSM.test(text)) {
    const marker = /[?&]mlat=(-?[\d.]+)&mlon=(-?[\d.]+)/.exec(text) ?? /#map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(text)
    if (!marker) return bad('This OpenStreetMap link has no point in it. Use "Share", or type the two numbers.')
    pair = [marker[1], marker[2]]
  } else {
    const degrees = DEGREES.exec(text)
    const plain = PLAIN.exec(text)
    if (degrees) pair = [`${/s/i.test(degrees[2]) ? '-' : ''}${degrees[1]}`, `${/w/i.test(degrees[4]) ? '-' : ''}${degrees[3]}`]
    else if (plain) pair = [plain[1], plain[2]]
  }
  if (!pair) return bad('Write latitude and longitude, for example 42.34670, -71.09720.')
  const [latitude, longitude] = pair.map((part) => Math.round(Number(part) * 1e6) / 1e6)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return bad('Latitude is between -90 and 90 and longitude between -180 and 180. Latitude comes first.')
  return { ok: true, value: pointText({ latitude: latitude || 0, longitude: longitude || 0 })!, decimals: Math.max(...pair.map((part) => part.split('.')[1]?.length ?? 0)) }
}

const ROUGH = ['100 kilometers', '10 kilometers', 'a kilometer', '100 meters']
/**
 * What the digits of a written point say about it, or null when they are fine. Never a reason to refuse it: a number that ends in zeros loses them
 * in JSON and in the database (42.3500 is 42.35), so few decimals are a doubt, not an error, and none are ever added.
 */
export function coordinateWarning(input: string): string | null {
  const read = readCoordinates(input)
  return read.ok && read.decimals < ROUGH.length
    ? `Written with ${read.decimals === 0 ? 'no decimals' : read.decimals === 1 ? 'one decimal' : `${read.decimals} decimals`}, which is exact to about ${ROUGH[read.decimals]} unless zeros at the end were dropped. Check the point on a map` : null
}

export interface GuidePlace { name: string; detail: string | null; minutes: number | null }
/** "Kenmore; Green Line B, C, D; 4" as name, lines (or address) and minutes on foot. */
export function readGuidePlace(line: string): GuidePlace {
  const parts = line.split(';').map((part) => part.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const walk = parts.length > 1 ? /^(\d{1,3})(?:\s*min(?:ute)?s?\.?)?$/i.exec(parts.at(-1)!) : null
  if (walk) parts.pop()
  return { name: parts[0] ?? '', detail: parts.slice(1).join('; ') || null, minutes: walk ? Number(walk[1]) : null }
}
export const guidePlaceLine = ({ name, detail, minutes }: GuidePlace) => [name, detail, minutes === null ? null : String(minutes)].filter(Boolean).join('; ')

/** Several places, separated by "|" in a file and by a new line in the form. */
export function readGuidePlaces(input: string): { ok: true; value: string[] } | { ok: false; error: string } {
  const places = input.split(/[|\n]/).map(readGuidePlace).filter((place) => place.name)
  if (places.length > GUIDE_LINES_MAX) return { ok: false, error: `List at most ${GUIDE_LINES_MAX}.` }
  const lines = places.map(guidePlaceLine)
  if (lines.some((line) => line.length > 160)) return { ok: false, error: 'One line has at most 160 characters.' }
  if (places.some(({ minutes }) => minutes !== null && minutes > 120)) return { ok: false, error: 'That is too far to walk. Minutes on foot are at most 120.' }
  return { ok: true, value: lines }
}

// ---- What a map service proposes (lib/nearby) --------------------------------------------------------------------------------

export type FoundPlace = GuidePlace
export interface NearbyPlaces {
  stations: FoundPlace[]
  parking: FoundPlace[]
  /** False: the places were found, their walking times were not. */
  timed: boolean
}
/** A name as one part of a line: without the signs that separate parts and lines. */
export const cleanPlaceName = (name: string) => name.replace(/[;|\s]+/g, ' ').trim().slice(0, 100).trim()
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const isListed = (text: string, name: string) => text.split('\n').some((line) => sameName(readGuidePlace(line).name, name))
/** The form's lines with the chosen places: a new one is added below, and one that is listed keeps its words and takes the new minutes. */
export function addPlaces(text: string, chosen: readonly FoundPlace[]): string {
  const places = text.split('\n').map(readGuidePlace).filter((place) => place.name)
  for (const place of chosen) {
    const listed = places.find(({ name }) => sameName(name, place.name))
    if (!listed) places.push(place)
    else if (place.minutes !== null) listed.minutes = place.minutes
  }
  return places.map(guidePlaceLine).join('\n')
}

const CHECKED = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
/** "Dec 26, 2026" for a stored calendar day. */
export const formatCheckedOn = (day: string) => CHECKED.format(new Date(`${day.slice(0, 10)}T00:00:00Z`))

type Guided = Partial<VenueGuide>
/** Whether there is anything to read beside the address. */
export const hasGuide = (venue: Guided): boolean =>
  Boolean(venue.website_url || venue.directions_url || venue.stations?.length || venue.transit_note || venue.parking_places?.length || venue.parking_note || venue.entry_note || venue.access_note)

/** OpenStreetMap's licence asks for its name beside data that comes from it. */
export const isFromOpenStreetMap = (source: string | null | undefined) => /openstreetmap|\bosm\b|nominatim/i.test(source ?? '')

/** openrouteservice's licence asks for its line beside places and walking times that come from it. */
export const ORS_SOURCE = 'openrouteservice'
export const isFromOpenRouteService = (source: string | null | undefined) => /open\s?route\s?service|heigit/i.test(source ?? '')

// ---- Diagnostics (FT-0239) --------------------------------------------------------------------------------------------------

/** Kilometers between two points, along the ground. */
export function kilometersBetween(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}

type Located = Placed & { id: string; city: string; country?: string | null; time_zone?: string | null }
const FAR_KM = 80
/** Why a stored point is probably wrong, or null: it lies outside its time zone, or far from every other venue of its city. */
export function coordinateDoubt(venue: Located, others: readonly Located[], now = new Date()): string | null {
  const point = pointOf(venue)
  if (!point) return null
  if (venue.time_zone) {
    const hours = Math.abs(point.longitude / 15 - zoneOffsetMinutes(venue.time_zone, now.getTime()) / 60)
    if (Math.min(hours, 24 - hours) > 3.5) return 'Coordinates are not in its time zone'
  }
  const town = (value: Located) => `${value.city.split(',')[0].trim().toLowerCase()}|${value.country ?? ''}`
  const near = others.flatMap((other) => { const its = other.id !== venue.id && town(other) === town(venue) ? pointOf(other) : null; return its ? [kilometersBetween(point, its)] : [] })
  return near.length > 0 && Math.min(...near) > FAR_KM ? `Coordinates are far from the other venues in ${venue.city.split(',')[0].trim()}` : null
}
