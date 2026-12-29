// Venue time zones (FT-0321): the shared pieces for setting one. A suggestion only prefills the field; an administrator confirms it.
import { isCalendarTimeZone, zoneOffsetMinutes } from '@/lib/calendar-time-zone'
import { CA_PROVINCE_CODES, US_STATE_CODES, normalizeRegion, textRegionOf } from '@/lib/place-identity'
import { zoneOfShow } from '@/lib/show-calendar'

/** United States states that sit in one zone. Split states (for example Texas, Florida, Indiana) are left out so nothing is guessed. */
const STATE_ZONES: Record<string, string> = {
  CT: 'America/New_York', DE: 'America/New_York', DC: 'America/New_York', GA: 'America/New_York', ME: 'America/New_York', MD: 'America/New_York',
  MA: 'America/New_York', NH: 'America/New_York', NJ: 'America/New_York', NY: 'America/New_York', NC: 'America/New_York', OH: 'America/New_York',
  PA: 'America/New_York', RI: 'America/New_York', SC: 'America/New_York', VT: 'America/New_York', VA: 'America/New_York', WV: 'America/New_York',
  AL: 'America/Chicago', AR: 'America/Chicago', IL: 'America/Chicago', IA: 'America/Chicago', LA: 'America/Chicago', MN: 'America/Chicago',
  MS: 'America/Chicago', MO: 'America/Chicago', OK: 'America/Chicago', WI: 'America/Chicago',
  CO: 'America/Denver', MT: 'America/Denver', NM: 'America/Denver', UT: 'America/Denver', WY: 'America/Denver', AZ: 'America/Phoenix',
  CA: 'America/Los_Angeles', WA: 'America/Los_Angeles', HI: 'Pacific/Honolulu', AK: 'America/Anchorage',
}

/** Canadian provinces that sit in one zone, as far as a venue is concerned. */
const PROVINCE_ZONES: Record<string, string> = { AB: 'America/Edmonton', MB: 'America/Winnipeg', NB: 'America/Moncton', NS: 'America/Halifax', PE: 'America/Halifax', QC: 'America/Toronto', YT: 'America/Whitehorse' }

/** The states and provinces that keep more than one clock, with the ones they keep, the usual one first. Only to tell a zone that fits from one that cannot. */
const SPLIT_ZONES: Record<'US' | 'CA', Record<string, readonly string[]>> = {
  US: {
    FL: ['America/New_York', 'America/Chicago'], IN: ['America/New_York', 'America/Chicago'], KY: ['America/New_York', 'America/Chicago'], MI: ['America/New_York', 'America/Chicago'],
    TN: ['America/Chicago', 'America/New_York'], TX: ['America/Chicago', 'America/Denver'], KS: ['America/Chicago', 'America/Denver'], NE: ['America/Chicago', 'America/Denver'],
    ND: ['America/Chicago', 'America/Denver'], SD: ['America/Chicago', 'America/Denver'], ID: ['America/Denver', 'America/Los_Angeles'],
    OR: ['America/Los_Angeles', 'America/Denver'], NV: ['America/Los_Angeles', 'America/Denver'],
  },
  CA: {
    ON: ['America/Toronto', 'America/Winnipeg'], BC: ['America/Vancouver', 'America/Edmonton', 'America/Phoenix'], SK: ['America/Regina', 'America/Edmonton'],
    NL: ['America/St_Johns', 'America/Halifax'],
  },
}

/** Countries with one clock, for the ones most venues abroad are in. The server knows the others (lib/venue-time-zone.server.ts). */
const COUNTRY_ZONES: Record<string, string> = {
  GB: 'Europe/London', IE: 'Europe/Dublin', FR: 'Europe/Paris', DE: 'Europe/Berlin', NL: 'Europe/Amsterdam', BE: 'Europe/Brussels', IT: 'Europe/Rome', CH: 'Europe/Zurich',
  AT: 'Europe/Vienna', DK: 'Europe/Copenhagen', NO: 'Europe/Oslo', SE: 'Europe/Stockholm', FI: 'Europe/Helsinki', IS: 'Atlantic/Reykjavik', PL: 'Europe/Warsaw', CZ: 'Europe/Prague',
  HU: 'Europe/Budapest', GR: 'Europe/Athens', TR: 'Europe/Istanbul', JP: 'Asia/Tokyo', KR: 'Asia/Seoul', HK: 'Asia/Hong_Kong', TW: 'Asia/Taipei', SG: 'Asia/Singapore',
  TH: 'Asia/Bangkok', IN: 'Asia/Kolkata', AE: 'Asia/Dubai', IL: 'Asia/Jerusalem', CO: 'America/Bogota', ZA: 'Africa/Johannesburg', PR: 'America/Puerto_Rico',
}

/** Cities known by name alone, with the state, province or country that has to agree when the venue names one. */
const CITY_ZONES: Record<string, readonly [zone: string, where: string]> = {
  'boston': ['America/New_York', 'MA'], 'new york': ['America/New_York', 'NY'], 'brooklyn': ['America/New_York', 'NY'], 'philadelphia': ['America/New_York', 'PA'],
  'washington': ['America/New_York', 'DC'], 'atlanta': ['America/New_York', 'GA'], 'miami': ['America/New_York', 'FL'], 'orlando': ['America/New_York', 'FL'],
  'tampa': ['America/New_York', 'FL'], 'detroit': ['America/New_York', 'MI'], 'toronto': ['America/Toronto', 'ON'], 'montreal': ['America/Toronto', 'QC'],
  'chicago': ['America/Chicago', 'IL'], 'austin': ['America/Chicago', 'TX'], 'dallas': ['America/Chicago', 'TX'], 'houston': ['America/Chicago', 'TX'],
  'san antonio': ['America/Chicago', 'TX'], 'nashville': ['America/Chicago', 'TN'], 'new orleans': ['America/Chicago', 'LA'], 'minneapolis': ['America/Chicago', 'MN'],
  'st. louis': ['America/Chicago', 'MO'], 'kansas city': ['America/Chicago', 'MO KS'], 'milwaukee': ['America/Chicago', 'WI'], 'memphis': ['America/Chicago', 'TN'],
  'denver': ['America/Denver', 'CO'], 'salt lake city': ['America/Denver', 'UT'], 'phoenix': ['America/Phoenix', 'AZ'],
  'los angeles': ['America/Los_Angeles', 'CA'], 'san francisco': ['America/Los_Angeles', 'CA'], 'oakland': ['America/Los_Angeles', 'CA'], 'san diego': ['America/Los_Angeles', 'CA'],
  'seattle': ['America/Los_Angeles', 'WA'], 'las vegas': ['America/Los_Angeles', 'NV'], 'vancouver': ['America/Vancouver', 'BC'],
  'london': ['Europe/London', 'GB'], 'dublin': ['Europe/Dublin', 'IE'], 'paris': ['Europe/Paris', 'FR'], 'berlin': ['Europe/Berlin', 'DE'], 'amsterdam': ['Europe/Amsterdam', 'NL'],
  'tokyo': ['Asia/Tokyo', 'JP'], 'sydney': ['Australia/Sydney', 'AU'], 'melbourne': ['Australia/Melbourne', 'AU'], 'mexico city': ['America/Mexico_City', 'MX'],
}

export interface VenuePlace { city: string; region?: string | null; country?: string | null }

/** The state or province a venue is in, from its own field or from the end of its city text; the two have to agree. */
export function stateOf({ city, region, country }: VenuePlace): { code: string; country: 'US' | 'CA' } | 'unclear' | null {
  const known = (['US', 'CA'] as const).flatMap((one) => {
    if (!region?.trim() || (country && country !== one)) return []
    const code = normalizeRegion(region.replace(/\./g, ''), one)
    return Object.hasOwn(one === 'US' ? STATES : PROVINCES, code) ? [{ code, country: one }] : []
  })
  const tail = textRegionOf(city.trim())
  const written = tail && (!country || country === tail.country) ? { code: tail.region, country: tail.country } : null
  if (known[0] && written && (known[0].code !== written.code || known[0].country !== written.country)) return 'unclear'
  return known[0] ?? written
}
const STATES = Object.fromEntries(US_STATE_CODES.map((code) => [code, true])), PROVINCES = Object.fromEntries(CA_PROVINCE_CODES.map((code) => [code, true]))

/** The zone of a state or province that has only one. */
export const zoneOfState = ({ code, country }: { code: string; country: 'US' | 'CA' }): string | null => (country === 'US' ? STATE_ZONES : PROVINCE_ZONES)[code] ?? null

/**
 * A zone to offer for a venue, or null when what is known leaves a doubt. The state or province may stand in its own field or at the end of
 * the city ("Austin", "Austin, TX", "Austin TX"). For lists and packages; the venue forms ask the server, which knows more places.
 */
export function suggestTimeZone(city: string, where: { region?: string | null; country?: string | null } = {}): string | null {
  const text = city.trim().replace(/\s+/g, ' ')
  if (!text) return null
  const state = stateOf({ city: text, ...where })
  if (state === 'unclear') return null
  const country = state?.country ?? where.country ?? null
  const single = state ? zoneOfState(state) : country ? COUNTRY_ZONES[country] : null
  if (single) return single
  const known = CITY_ZONES[(state ? textRegionOf(text)?.base ?? text : text).split(',')[0].trim().toLowerCase()]
  if (!known) return null
  const agrees = known[1].split(' ').includes(state?.code ?? country ?? '')
  // A name alone is enough only when nothing beside it says otherwise: "Vancouver, Washington" is not the one in Canada.
  return agrees || (!state && !country && !where.region?.trim() && !text.includes(',')) ? known[0] : null
}

/** Two names for one clock: the same hours in winter and summer, now and when the oldest shows were. */
const clockOf = (zone: string) => [2010, new Date().getUTCFullYear()].flatMap((year) => [0, 3, 6, 10].map((month) => zoneOffsetMinutes(zone, Date.UTC(year, month, 15)))).join()
export const sameClock = (a: string, b: string): boolean => a === b || clockOf(a) === clockOf(b)

/** The clocks a venue at this place can be on, the likeliest first, or null when the place does not tell. */
function zonesOfPlace(place: VenuePlace): readonly string[] | null {
  const sure = suggestTimeZone(place.city, place)
  if (sure) return [sure]
  const state = stateOf(place)
  if (state === 'unclear') return null
  return state ? SPLIT_ZONES[state.country][state.code] ?? null : null
}

/**
 * Why a venue's clock needs a person's word before times are read in it. `unknown`: it has no time zone and its place does not tell which one.
 * `differs`: its place keeps other clocks (`zones`) than the one it would be read in. Null: nothing speaks against it.
 */
export type ZoneDoubt = { why: 'unknown' } | { why: 'differs'; zones: readonly string[] }
export function zoneDoubt(place: VenuePlace, zone: string | null | undefined): ZoneDoubt | null {
  const zones = zonesOfPlace(place)
  if (!zones) return isCalendarTimeZone(zone) ? null : { why: 'unknown' }
  if (!zones.some((one) => sameClock(one, zoneOfShow(zone)))) return { why: 'differs', zones }
  return isCalendarTimeZone(zone) || zones.length === 1 ? null : { why: 'unknown' }
}

export function normalizeTimeZoneInput(value: string): string | null | undefined {
  const text = value.trim()
  if (text === '') return null
  return isCalendarTimeZone(text) ? text : undefined
}

/** Every zone name this device knows, for the field's suggestions. */
export function knownTimeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone')
  } catch {
    return []
  }
}
