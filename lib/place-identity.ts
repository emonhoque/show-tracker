// V2.2 WS-J refinements (DEC-747): one way to say which city a show was in, for Goals and the Passport alike.
// "Boston" and "Boston, MA" are one city when the place can be established reliably: the venue's administrator-set country
// (with its region when it has one), or a state or province code written in the city text itself ("Boston, MA", "Toronto ON"). A bare name with neither stays
// the city it was written as: nothing is guessed, no lookup service is used, and a same-named city in another region or country
// is always a different city.

import { isPlaceholderVenueText } from '@/lib/entities'

const US = Object.entries({
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska',
  NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas',
  UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
})
const CA = Object.entries({
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories',
  NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
})
export const US_STATE_CODES = US.map(([code]) => code), CA_PROVINCE_CODES = CA.map(([code]) => code)
const CODES: Record<string, ReadonlySet<string>> = { US: new Set(US.map(([code]) => code)), CA: new Set(CA.map(([code]) => code)) }
const NAMES: Record<string, ReadonlyMap<string, string>> = {
  US: new Map(US.map(([code, name]) => [name.toLowerCase(), code])),
  CA: new Map(CA.map(([code, name]) => [name.toLowerCase(), code])),
}

/** City text compared without case, accents' compatibility forms, periods and repeated spaces. */
export const normalizeCityText = (text: string) => text.normalize('NFKC').replace(/\./g, '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US')

/** A region in one spelling: a US state or Canadian province, by name or code, becomes its code; anything else is kept as written. */
export function normalizeRegion(region: string, country: string | null): string {
  const text = region.trim().replace(/\s+/g, ' ')
  if (country && CODES[country]) {
    const upper = text.toUpperCase()
    if (CODES[country].has(upper)) return upper
    const named = NAMES[country].get(text.toLowerCase())
    if (named) return named
  }
  return text
}

/** A region as it is written out: a US state's or Canadian province's full name for its code; anything else as set. */
export function regionName(region: string, country: string | null): string {
  const code = normalizeRegion(region, country)
  return (country === 'US' ? US : country === 'CA' ? CA : []).find(([known]) => known === code)?.[1] ?? code
}

/** The state or province code a city text ends with ("Boston, MA", "Toronto ON"), the country it belongs to, and the name before it. */
export function textRegionOf(city: string): { base: string; region: string; country: 'US' | 'CA' } | null {
  const match = /^(.*?\S)(?:\s*,\s*|\s+)([A-Z]{2})\.?$/.exec(city.trim())
  if (!match) return null
  const [, base, code] = match
  if (CODES.US.has(code)) return { base: base.trim(), region: code, country: 'US' }
  if (CODES.CA.has(code)) return { base: base.trim(), region: code, country: 'CA' }
  return null
}

/**
 * The country a visit to a venue counts toward, for the Passport and the country achievements alike: the one an administrator set on
 * the venue, with or without a region (Singapore has none). A venue without one counts for no country; nothing is read out of the text.
 */
export function countedCountry(venue: { region?: string | null; country?: string | null } | null | undefined): string | null {
  return venue?.country || null
}

export interface CityIdentity {
  /** What counts as one city. */
  key: string
  /** The name to show (the written name without a state code it was stripped of). */
  name: string
}

export function cityIdentity(input: { city?: string | null; region?: string | null; country?: string | null }): CityIdentity | null {
  const raw = input.city?.trim() ?? ''
  const plain = normalizeCityText(raw)
  if (!plain || isPlaceholderVenueText(plain)) return null
  const text = textRegionOf(raw)
  const country = countedCountry(input)
  if (country) {
    // The text agrees with the venue (or says nothing): one identity. When it names a different region, both stay as written.
    // A venue with a country and no region takes the region its text names in that country; otherwise the city is known by its country alone.
    const set = input.region?.trim() ? normalizeRegion(input.region, country) : null
    const agrees = text && text.country === country && (set === null || text.region === set)
    const region = set ?? (agrees ? text.region : '')
    const name = agrees ? text.base : raw
    return { key: `city:${country}|${region.toLowerCase()}|${normalizeCityText(name)}`, name }
  }
  if (text) return { key: `city:${text.country}|${text.region.toLowerCase()}|${normalizeCityText(text.base)}`, name: text.base }
  return { key: `city:${plain}`, name: raw }
}
