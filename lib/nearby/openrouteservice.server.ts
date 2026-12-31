import 'server-only'
import { z } from 'zod'
import { answerOf, serviceAnswered } from '@/lib/admin-alerts/services.server'
import { requestProvider, type ProviderFailure, type ProviderResult } from '@/lib/integrations/request.server'
import { cleanPlaceName, kilometersBetween, type FoundPlace, type NearbyPlaces, type Point } from '@/lib/venue-guide'

/*
 * The one place that talks to openrouteservice (HeiGIT; api.heigit.org, which replaced api.openrouteservice.org in November 2026): what is near a
 * venue, and the minutes on foot from there to its entrance (FT-0143, DEC-969). Asked only while an administrator edits a venue's guide. It is
 * sent the venue's coordinates and nothing about a member or a show. What the administrator keeps is stored with the venue, so a visit asks nobody:
 * HeiGIT encourages storing and reusing results (its FAQ), which are licensed CC BY-SA 4.0 and need the line VenueWays prints.
 *
 * One search is two requests for places and one for walking times. The free Standard plan allows 500 of each a day; 60 and 40 a minute.
 * API: https://openrouteservice.org/dev/#/api-docs · limits and terms: https://account.heigit.org/info/plans, /info/tos
 */

const BASE = 'https://api.heigit.org'
const PATIENCE_MS = 8000
const SHOWN = 6
/** Meters around the entrance, as the crow flies. The service allows 2000. */
const RADIUS = { stations: 1500, parking: 900 }
/** The service's own numbers for a kind of place; a train or subway station needs no remark. */
const STATIONS: Record<string, string | null> = { 604: null, 610: null, 605: 'Tram', 587: 'Bus station', 595: 'Ferry' }
const PARKING = { 601: null }

/** On the server only. Without a key the search says so, and the guide is written by hand. */
export const nearbyKey = (): string | null => process.env.OPENROUTESERVICE_API_KEY?.trim() || null

const placesAnswer = z.object({ features: z.array(z.object({
  geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]).rest(z.number()) }),
  properties: z.object({ category_ids: z.record(z.string(), z.unknown()).nullish(), osm_tags: z.object({ name: z.string().nullish() }).nullish() }),
})) })
/** Seconds from each place to the entrance; null where no way on foot is known. */
const walksAnswer = z.object({ durations: z.array(z.tuple([z.number().nonnegative().nullable()])) })

export type NearbyFailure = 'not_set_up' | 'busy' | 'refused' | 'unavailable'
export type NearbyResult = { ok: true; found: NearbyPlaces } | { ok: false; reason: NearbyFailure }

// After a refusal nothing is asked for a while: 429 is the limit of a minute, 403 the limit of the day or a key that is not accepted.
let pausedUntil = 0
let pausedFor: NearbyFailure = 'busy'
function refusal(failure: ProviderFailure, now: number): NearbyFailure {
  const reason = failure.kind === 'rate_limited' ? 'busy' : failure.status === 401 || failure.status === 403 ? 'refused' : 'unavailable'
  if (reason !== 'unavailable') { pausedFor = reason; pausedUntil = now + (reason === 'busy' ? Math.min(failure.retryAfter ?? 60, 300) : 300) * 1000 }
  return reason
}

type Candidate = { name: string; detail: string | null; point: Point; away: number }

export async function findNearby(venue: Point, options: { fetch?: typeof fetch; now?: number } = {}): Promise<NearbyResult> {
  const key = nearbyKey(), now = options.now ?? Date.now()
  if (!key) return { ok: false, reason: 'not_set_up' }
  if (now < pausedUntil) return { ok: false, reason: pausedFor }
  const ask = async <T>(path: string, body: unknown, parse: (answer: unknown) => T): Promise<ProviderResult<T>> => {
    const read = await requestProvider({
      provider: 'openrouteservice', url: `${BASE}${path}`, timeoutMs: PATIENCE_MS, parse, fetch: options.fetch,
      init: { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), cache: 'no-store', redirect: 'error' },
    })
    // 403 is the limit of the day or a key that is not accepted, so no cause is named.
    serviceAnswered('nearby_places', !read.ok && read.failure.status === 403 ? 'rejected' : answerOf(read))
    return read
  }
  const position = (point: Point) => [point.longitude, point.latitude]
  const around = (kinds: Record<string, string | null>, buffer: number) => ask('/openpoiservice/v0/pois', {
    request: 'pois', geometry: { geojson: { type: 'Point', coordinates: position(venue) }, buffer }, filters: { category_ids: Object.keys(kinds).map(Number) }, limit: 100, sortby: 'distance',
  }, (answer) => nearest(placesAnswer.parse(answer).features, kinds, venue))

  const [stations, parking] = await Promise.all([around(STATIONS, RADIUS.stations), around(PARKING, RADIUS.parking)])
  if (!stations.ok) return { ok: false, reason: refusal(stations.failure, now) }
  if (!parking.ok) return { ok: false, reason: refusal(parking.failure, now) }
  const all = [...stations.value, ...parking.value]
  if (all.length === 0) return { ok: true, found: { stations: [], parking: [], timed: true } }

  const walks = await ask('/openrouteservice/v2/matrix/foot-walking', {
    locations: [position(venue), ...all.map(({ point }) => position(point))], sources: all.map((_, index) => index + 1), destinations: [0], metrics: ['duration'],
  }, (answer) => { const { durations } = walksAnswer.parse(answer); if (durations.length !== all.length) throw new Error('rows'); return durations.map(([seconds]) => seconds) })
  // Without the walking times the places are still worth offering; the minutes are then written by hand.
  if (!walks.ok) refusal(walks.failure, now)
  const timed = (places: Candidate[], from: number): FoundPlace[] => places.flatMap(({ name, detail }, index): FoundPlace[] => {
    if (!walks.ok) return [{ name, detail, minutes: null }]
    const seconds = walks.value[from + index]
    // Never shorter than it is: a started minute counts.
    return seconds === null || seconds > 30 * 60 ? [] : [{ name, detail, minutes: Math.max(1, Math.ceil(seconds / 60)) }]
  }).sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0)).slice(0, SHOWN)
  return { ok: true, found: { stations: timed(stations.value, 0), parking: timed(parking.value, stations.value.length), timed: walks.ok } }
}

/** The nearest places with a name, each name once: the entrances and platforms of one station are listed apart. */
function nearest(features: z.infer<typeof placesAnswer>['features'], kinds: Record<string, string | null>, venue: Point): Candidate[] {
  const places = features.flatMap(({ geometry: { coordinates: [longitude, latitude] }, properties }): Candidate[] => {
    const name = cleanPlaceName(properties.osm_tags?.name ?? '')
    if (!name) return []
    const own = Object.keys(properties.category_ids ?? {}).filter((id) => id in kinds)
    const point = { latitude, longitude }
    return [{ name, detail: own.some((id) => kinds[id] === null) ? null : kinds[own[0]] ?? null, point, away: kilometersBetween(venue, point) }]
  }).sort((a, b) => a.away - b.away)
  const seen = new Set<string>()
  return places.filter(({ name }) => { const id = name.toLowerCase(); if (seen.has(id)) return false; seen.add(id); return true }).slice(0, 12)
}
