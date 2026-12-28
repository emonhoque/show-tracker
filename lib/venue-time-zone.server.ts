import 'server-only'
import lookUp from '@photostructure/tz-lookup'
import { zoneOffsetMinutes } from '@/lib/calendar-time-zone'
import { regionName } from '@/lib/place-identity'
import { kilometersBetween, type Point } from '@/lib/venue-guide'
import { countryName } from '@/lib/venue-region'
import { stateOf, suggestTimeZone, zoneOfState, type VenuePlace } from '@/lib/venue-time-zone'
import { placesNamed, pointsOfCountry, type NamedPlace } from '@/lib/weather/places.server'

/*
 * The time zone to offer for a venue (V2.3.1): from its verified point, else from its city, region and country, with the place lists the
 * weather uses and a table of zone borders. No service is asked. Where what is known leaves several clocks open, all of them are offered with the
 * place each stands for, and none is chosen. It is a suggestion in every case: an administrator saves it, and for a venue with shows checks their dates.
 */

export interface ZoneOption { zone: string; why: string }
export interface ZoneSuggestion { zone: string | null; options: ZoneOption[]; note: string }

const OPTIONS = 6
/** Further than this from the city it names, a point belongs to another place. */
const FAR_KM = 120

const zoneAt = (point: Point): string => lookUp(point.latitude, point.longitude)
/** Two names for one clock: the same hours in winter and summer, now and when the oldest shows were. */
const clockOf = (zone: string) => [2010, new Date().getUTCFullYear()].flatMap((year) => [0, 3, 6, 10].map((month) => zoneOffsetMinutes(zone, Date.UTC(year, month, 15)))).join()
const sameClock = (a: string, b: string) => clockOf(a) === clockOf(b)

const sure = (zone: string, note: string): ZoneSuggestion => ({ zone, options: [], note })
const none = (note: string): ZoneSuggestion => ({ zone: null, options: [], note })
/** One clock is an answer; several are a question. */
function choose(options: readonly ZoneOption[], sureNote: (option: ZoneOption) => string, question: string): ZoneSuggestion {
  const clocks: ZoneOption[] = []
  for (const option of options) if (!clocks.some((known) => sameClock(known.zone, option.zone))) clocks.push(option)
  if (clocks.length === 1) return sure(clocks[0].zone, sureNote(clocks[0]))
  return { zone: null, options: clocks.slice(0, OPTIONS), note: question }
}

const placeWords = ({ name, region, country }: NamedPlace) => [name, region && regionName(region, country), countryName(country) ?? country].filter(Boolean).join(', ')

/** The zones of a country by how many of its known places keep them. */
function zonesOfCountry(country: string): string[] {
  const count = new Map<string, number>()
  for (const point of pointsOfCountry(country)) { const zone = zoneAt(point); count.set(zone, (count.get(zone) ?? 0) + 1) }
  return [...count].sort((a, b) => b[1] - a[1]).map(([zone]) => zone)
}

export function suggestVenueZone(place: VenuePlace, point: Point | null = null): ZoneSuggestion {
  const city = place.city.trim(), cityName = city.split(',')[0].trim()
  const byName = city ? fromPlace({ ...place, city }) : none('Enter the city first.')
  if (!point) return byName
  const zone = zoneAt(point)
  const named = city ? placesNamed(place) : []
  const near = named.length === 0 || named.some((known) => kilometersBetween(point, known) <= FAR_KM)
  if (!near || (byName.zone && !sameClock(byName.zone, zone))) {
    return { zone: null, options: [{ zone, why: 'Where the coordinates are' }, ...(byName.zone ? [{ zone: byName.zone, why: `Where ${cityName} is` }] : byName.options)].slice(0, OPTIONS),
      note: `The coordinates and ${cityName} are not in the same place. Check both first.` }
  }
  // Where both say the same clock, the usual name of the place is kept.
  return sure(byName.zone ?? zone, 'From the venue’s coordinates.')
}

function fromPlace(place: VenuePlace): ZoneSuggestion {
  const cityName = place.city.split(',')[0].trim()
  const state = stateOf(place)
  if (state === 'unclear') return none('The city text and the region name different states. Correct one of them first.')
  const single = state && zoneOfState(state)
  if (single) return sure(single, `From ${regionName(state.code, state.country)}.`)
  const named = placesNamed(place)
  if (named.length > 0) {
    const usual = state || place.country || place.region?.trim() ? null : suggestTimeZone(place.city)
    const options = named.map((known) => ({ zone: zoneAt(known), why: placeWords(known) }))
    // The best known city of this name comes first, and is still only one of the answers.
    if (usual) options.sort((a, b) => Number(sameClock(b.zone, usual)) - Number(sameClock(a.zone, usual)))
    return choose(options, ({ why }) => `From ${why}.`, `There are several places called ${cityName}. Choose one, or add the region and country.`)
  }
  const country = state?.country ?? place.country ?? null
  if (!country) return none(`${cityName} is not in the list of known places. Add the region and country, or choose a time zone from the list.`)
  const where = state ? regionName(state.code, state.country) : countryName(country) ?? country
  if (country === 'US' || country === 'CA') return none(state ? `${where} has more than one time zone, and ${cityName} is not in the list of known places. Choose the time zone from the list.` : `${where} has several time zones. Add the ${country === 'US' ? 'state' : 'province'} as the region.`)
  const zones = zonesOfCountry(country)
  if (zones.length === 0) { const known = suggestTimeZone(place.city, { country }); return known ? sure(known, `From ${where}.`) : none(`No time zone is known for ${where}. Choose one from the list.`) }
  return choose(zones.map((zone) => ({ zone, why: `${zone.split('/').at(-1)!.replaceAll('_', ' ')}, ${where}` })), () => `From ${where}, which has one time zone.`, `${where} has several time zones, and ${cityName} is not in the list of known places.`)
}
