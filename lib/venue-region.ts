// V2.2 WS-J (FT-0202): the shared pieces for setting a venue's region (state or province) and country. Like the time zone
// (lib/venue-time-zone.ts), a suggestion only prefills the fields; an administrator confirms it by saving, and nothing is ever
// assigned from the city text on its own.

export const COUNTRIES: ReadonlyArray<{ code: string; name: string }> = [
  ['US', 'United States'], ['CA', 'Canada'], ['MX', 'Mexico'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['FR', 'France'], ['DE', 'Germany'],
  ['NL', 'Netherlands'], ['BE', 'Belgium'], ['ES', 'Spain'], ['PT', 'Portugal'], ['IT', 'Italy'], ['CH', 'Switzerland'], ['AT', 'Austria'],
  ['DK', 'Denmark'], ['NO', 'Norway'], ['SE', 'Sweden'], ['FI', 'Finland'], ['IS', 'Iceland'], ['PL', 'Poland'], ['CZ', 'Czechia'],
  ['HU', 'Hungary'], ['GR', 'Greece'], ['TR', 'Turkey'], ['JP', 'Japan'], ['KR', 'South Korea'], ['CN', 'China'], ['HK', 'Hong Kong'],
  ['TW', 'Taiwan'], ['SG', 'Singapore'], ['TH', 'Thailand'], ['IN', 'India'], ['AE', 'United Arab Emirates'], ['IL', 'Israel'],
  ['AU', 'Australia'], ['NZ', 'New Zealand'], ['BR', 'Brazil'], ['AR', 'Argentina'], ['CL', 'Chile'], ['CO', 'Colombia'], ['ZA', 'South Africa'],
  ['PR', 'Puerto Rico'],
].map(([code, name]) => ({ code, name }))

const ALIASES: Record<string, string> = { USA: 'US', 'U.S.': 'US', 'U.S.A.': 'US', AMERICA: 'US', UK: 'GB', 'GREAT BRITAIN': 'GB', ENGLAND: 'GB', SCOTLAND: 'GB', WALES: 'GB' }

/** The two-letter code for what an administrator typed (a code, a name or a common alias); null for empty text; undefined when it is not recognised. */
export function normalizeCountryInput(input: string): string | null | undefined {
  const text = input.trim().replace(/\s+/g, ' ')
  if (text === '') return null
  const key = text.toUpperCase()
  if (ALIASES[key]) return ALIASES[key]
  const found = COUNTRIES.find((country) => country.code === key || country.name.toUpperCase() === key)
  return found?.code
}

export const countryName = (code: string | null | undefined): string | null => COUNTRIES.find((country) => country.code === code)?.name ?? null

const US_STATES = new Set(['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'])
const CA_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'])

/**
 * A region and country to offer for a venue's city text, only when the text itself ends in a state or province code ("Austin, TX",
 * "Austin TX", "Toronto, ON"). Anything else, and any city written without one, gets no suggestion: nothing is guessed from a city name.
 */
export function suggestRegion(city: string): { region: string; country: string } | null {
  const match = /(?:,\s*|\s+)([A-Z]{2})\.?$/.exec(city.trim())
  if (!match) return null
  const code = match[1]
  if (US_STATES.has(code)) return { region: code, country: 'US' }
  if (CA_PROVINCES.has(code)) return { region: code, country: 'CA' }
  return null
}

/** The place as a short label, "MA, United States" or "United Kingdom"; empty when neither is set. */
export function regionLabel(region: string | null | undefined, country: string | null | undefined): string {
  return [region?.trim() || null, countryName(country) ?? country ?? null].filter(Boolean).join(', ')
}
