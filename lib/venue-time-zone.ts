// Venue time zones (FT-0321): the shared pieces for setting one. A suggestion only prefills the field; an administrator confirms it.
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'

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

const CITY_ZONES: Record<string, string> = {
  'boston': 'America/New_York', 'new york': 'America/New_York', 'brooklyn': 'America/New_York', 'philadelphia': 'America/New_York',
  'washington': 'America/New_York', 'atlanta': 'America/New_York', 'miami': 'America/New_York', 'orlando': 'America/New_York',
  'tampa': 'America/New_York', 'detroit': 'America/New_York', 'toronto': 'America/Toronto', 'montreal': 'America/Toronto',
  'chicago': 'America/Chicago', 'austin': 'America/Chicago', 'dallas': 'America/Chicago', 'houston': 'America/Chicago',
  'san antonio': 'America/Chicago', 'nashville': 'America/Chicago', 'new orleans': 'America/Chicago', 'minneapolis': 'America/Chicago',
  'st. louis': 'America/Chicago', 'kansas city': 'America/Chicago', 'milwaukee': 'America/Chicago', 'memphis': 'America/Chicago',
  'denver': 'America/Denver', 'salt lake city': 'America/Denver', 'phoenix': 'America/Phoenix',
  'los angeles': 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', 'oakland': 'America/Los_Angeles', 'san diego': 'America/Los_Angeles',
  'seattle': 'America/Los_Angeles', 'portland': 'America/Los_Angeles', 'las vegas': 'America/Los_Angeles', 'vancouver': 'America/Vancouver',
  'london': 'Europe/London', 'dublin': 'Europe/Dublin', 'paris': 'Europe/Paris', 'berlin': 'Europe/Berlin', 'amsterdam': 'Europe/Amsterdam',
  'tokyo': 'Asia/Tokyo', 'sydney': 'Australia/Sydney', 'melbourne': 'Australia/Melbourne', 'mexico city': 'America/Mexico_City',
}

/** A zone to offer for a venue's city, or null when none is certain. Understands "Austin", "Austin, TX" and "Austin TX". */
export function suggestTimeZone(city: string): string | null {
  const text = city.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!text) return null
  const [name, ...rest] = text.split(/\s*,\s*/)
  if (CITY_ZONES[name]) return CITY_ZONES[name]
  const tail = (rest.join(' ') || name.split(' ').pop() || '').toUpperCase().replace(/[^A-Z]/g, '')
  return STATE_ZONES[tail] ?? null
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
