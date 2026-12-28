// V2.2 WS-J (FT-0202): the shared pieces for setting a venue's region (state or province) and country. Like the time zone
// (lib/venue-time-zone.ts), a suggestion only prefills the fields; an administrator confirms it by saving, and nothing is ever
// assigned from the city text on its own.

import { normalizeRegion } from '@/lib/place-identity'

export const COUNTRIES: ReadonlyArray<{ code: string; name: string }> = [
  ['US', 'United States'], ['CA', 'Canada'], ['MX', 'Mexico'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['FR', 'France'], ['DE', 'Germany'],
  ['NL', 'Netherlands'], ['BE', 'Belgium'], ['ES', 'Spain'], ['PT', 'Portugal'], ['IT', 'Italy'], ['CH', 'Switzerland'], ['AT', 'Austria'],
  ['DK', 'Denmark'], ['NO', 'Norway'], ['SE', 'Sweden'], ['FI', 'Finland'], ['IS', 'Iceland'], ['PL', 'Poland'], ['CZ', 'Czechia'],
  ['HU', 'Hungary'], ['GR', 'Greece'], ['TR', 'Turkey'], ['JP', 'Japan'], ['KR', 'South Korea'], ['CN', 'China'], ['HK', 'Hong Kong'],
  ['TW', 'Taiwan'], ['SG', 'Singapore'], ['MY', 'Malaysia'], ['TH', 'Thailand'], ['IN', 'India'], ['AE', 'United Arab Emirates'], ['IL', 'Israel'],
  ['AU', 'Australia'], ['NZ', 'New Zealand'], ['BR', 'Brazil'], ['AR', 'Argentina'], ['CL', 'Chile'], ['CO', 'Colombia'], ['ZA', 'South Africa'],
  ['PR', 'Puerto Rico'],
  // The other countries and territories of ISO 3166-1, by name (DR-482).
  ['AF', 'Afghanistan'], ['AX', 'Åland Islands'], ['AL', 'Albania'], ['DZ', 'Algeria'], ['AS', 'American Samoa'], ['AD', 'Andorra'], ['AO', 'Angola'],
  ['AI', 'Anguilla'], ['AQ', 'Antarctica'], ['AG', 'Antigua and Barbuda'], ['AM', 'Armenia'], ['AW', 'Aruba'], ['AZ', 'Azerbaijan'],
  ['BS', 'Bahamas'], ['BH', 'Bahrain'], ['BD', 'Bangladesh'], ['BB', 'Barbados'], ['BY', 'Belarus'], ['BZ', 'Belize'], ['BJ', 'Benin'],
  ['BM', 'Bermuda'], ['BT', 'Bhutan'], ['BO', 'Bolivia'], ['BA', 'Bosnia and Herzegovina'], ['BW', 'Botswana'], ['BV', 'Bouvet Island'],
  ['IO', 'British Indian Ocean Territory'], ['VG', 'British Virgin Islands'], ['BN', 'Brunei'], ['BG', 'Bulgaria'], ['BF', 'Burkina Faso'],
  ['BI', 'Burundi'], ['KH', 'Cambodia'], ['CM', 'Cameroon'], ['CV', 'Cape Verde'], ['BQ', 'Caribbean Netherlands'], ['KY', 'Cayman Islands'],
  ['CF', 'Central African Republic'], ['TD', 'Chad'], ['CX', 'Christmas Island'], ['CC', 'Cocos Islands'], ['KM', 'Comoros'], ['CK', 'Cook Islands'],
  ['CR', 'Costa Rica'], ['HR', 'Croatia'], ['CU', 'Cuba'], ['CW', 'Curaçao'], ['CY', 'Cyprus'], ['DJ', 'Djibouti'], ['DM', 'Dominica'],
  ['DO', 'Dominican Republic'], ['CD', 'DR Congo'], ['EC', 'Ecuador'], ['EG', 'Egypt'], ['SV', 'El Salvador'], ['GQ', 'Equatorial Guinea'],
  ['ER', 'Eritrea'], ['EE', 'Estonia'], ['SZ', 'Eswatini'], ['ET', 'Ethiopia'], ['FK', 'Falkland Islands'], ['FO', 'Faroe Islands'], ['FJ', 'Fiji'],
  ['GF', 'French Guiana'], ['PF', 'French Polynesia'], ['TF', 'French Southern Territories'], ['GA', 'Gabon'], ['GM', 'Gambia'], ['GE', 'Georgia'],
  ['GH', 'Ghana'], ['GI', 'Gibraltar'], ['GL', 'Greenland'], ['GD', 'Grenada'], ['GP', 'Guadeloupe'], ['GU', 'Guam'], ['GT', 'Guatemala'],
  ['GG', 'Guernsey'], ['GN', 'Guinea'], ['GW', 'Guinea-Bissau'], ['GY', 'Guyana'], ['HT', 'Haiti'], ['HM', 'Heard Island and McDonald Islands'],
  ['HN', 'Honduras'], ['ID', 'Indonesia'], ['IR', 'Iran'], ['IQ', 'Iraq'], ['IM', 'Isle of Man'], ['CI', 'Ivory Coast'], ['JM', 'Jamaica'],
  ['JE', 'Jersey'], ['JO', 'Jordan'], ['KZ', 'Kazakhstan'], ['KE', 'Kenya'], ['KI', 'Kiribati'], ['KW', 'Kuwait'], ['KG', 'Kyrgyzstan'],
  ['LA', 'Laos'], ['LV', 'Latvia'], ['LB', 'Lebanon'], ['LS', 'Lesotho'], ['LR', 'Liberia'], ['LY', 'Libya'], ['LI', 'Liechtenstein'],
  ['LT', 'Lithuania'], ['LU', 'Luxembourg'], ['MO', 'Macao'], ['MG', 'Madagascar'], ['MW', 'Malawi'], ['MV', 'Maldives'], ['ML', 'Mali'],
  ['MT', 'Malta'], ['MH', 'Marshall Islands'], ['MQ', 'Martinique'], ['MR', 'Mauritania'], ['MU', 'Mauritius'], ['YT', 'Mayotte'],
  ['FM', 'Micronesia'], ['MD', 'Moldova'], ['MC', 'Monaco'], ['MN', 'Mongolia'], ['ME', 'Montenegro'], ['MS', 'Montserrat'], ['MA', 'Morocco'],
  ['MZ', 'Mozambique'], ['MM', 'Myanmar'], ['NA', 'Namibia'], ['NR', 'Nauru'], ['NP', 'Nepal'], ['NC', 'New Caledonia'], ['NI', 'Nicaragua'],
  ['NE', 'Niger'], ['NG', 'Nigeria'], ['NU', 'Niue'], ['NF', 'Norfolk Island'], ['KP', 'North Korea'], ['MK', 'North Macedonia'],
  ['MP', 'Northern Mariana Islands'], ['OM', 'Oman'], ['PK', 'Pakistan'], ['PW', 'Palau'], ['PS', 'Palestine'], ['PA', 'Panama'],
  ['PG', 'Papua New Guinea'], ['PY', 'Paraguay'], ['PE', 'Peru'], ['PH', 'Philippines'], ['PN', 'Pitcairn Islands'], ['QA', 'Qatar'],
  ['CG', 'Republic of the Congo'], ['RE', 'Réunion'], ['RO', 'Romania'], ['RU', 'Russia'], ['RW', 'Rwanda'], ['WS', 'Samoa'], ['SM', 'San Marino'],
  ['ST', 'São Tomé and Príncipe'], ['SA', 'Saudi Arabia'], ['SN', 'Senegal'], ['RS', 'Serbia'], ['SC', 'Seychelles'], ['SL', 'Sierra Leone'],
  ['SX', 'Sint Maarten'], ['SK', 'Slovakia'], ['SI', 'Slovenia'], ['SB', 'Solomon Islands'], ['SO', 'Somalia'],
  ['GS', 'South Georgia and South Sandwich Islands'], ['SS', 'South Sudan'], ['LK', 'Sri Lanka'], ['BL', 'St. Barthélemy'], ['SH', 'St. Helena'],
  ['KN', 'St. Kitts and Nevis'], ['LC', 'St. Lucia'], ['MF', 'St. Martin'], ['PM', 'St. Pierre and Miquelon'], ['VC', 'St. Vincent and Grenadines'],
  ['SD', 'Sudan'], ['SR', 'Suriname'], ['SJ', 'Svalbard and Jan Mayen'], ['SY', 'Syria'], ['TJ', 'Tajikistan'], ['TZ', 'Tanzania'],
  ['TL', 'Timor-Leste'], ['TG', 'Togo'], ['TK', 'Tokelau'], ['TO', 'Tonga'], ['TT', 'Trinidad and Tobago'], ['TN', 'Tunisia'], ['TM', 'Turkmenistan'],
  ['TC', 'Turks and Caicos Islands'], ['TV', 'Tuvalu'], ['UG', 'Uganda'], ['UA', 'Ukraine'], ['UY', 'Uruguay'], ['UM', 'US Outlying Islands'],
  ['VI', 'US Virgin Islands'], ['UZ', 'Uzbekistan'], ['VU', 'Vanuatu'], ['VA', 'Vatican City'], ['VE', 'Venezuela'], ['VN', 'Vietnam'],
  ['WF', 'Wallis and Futuna'], ['EH', 'Western Sahara'], ['YE', 'Yemen'], ['ZM', 'Zambia'], ['ZW', 'Zimbabwe'],
].map(([code, name]) => ({ code, name }))

/** Case, accents and periods do not matter: "Curacao" is Curaçao and "U.S.A." is USA. */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f.]/g, '').trim().replace(/\s+/g, ' ').toUpperCase()

const BY_KEY = new Map<string, string>([
  ...COUNTRIES.flatMap(({ code, name }): Array<[string, string]> => [[code, code], [fold(name), code]]),
  ...([
    ['USA', 'US'], ['America', 'US'], ['United States of America', 'US'], ['UK', 'GB'], ['Great Britain', 'GB'], ['England', 'GB'], ['Scotland', 'GB'], ['Wales', 'GB'],
    ['Northern Ireland', 'GB'], ['Holland', 'NL'], ['Czech Republic', 'CZ'], ['Türkiye', 'TR'], ['Korea', 'KR'], ['UAE', 'AE'], ['Côte d’Ivoire', 'CI'], ['Cote d\'Ivoire', 'CI'],
    ['Democratic Republic of the Congo', 'CD'], ['Congo', 'CG'], ['Cabo Verde', 'CV'], ['Burma', 'MM'], ['Macau', 'MO'], ['East Timor', 'TL'], ['Swaziland', 'SZ'], ['Vatican', 'VA'],
  ] as const).map(([name, code]): [string, string] => [fold(name), code]),
])

/** The two-letter code for what an administrator typed (a code, a name or a common alias); null for empty text; undefined when it is not recognised. */
export function normalizeCountryInput(input: string): string | null | undefined {
  const key = fold(input)
  return key === '' ? null : BY_KEY.get(key)
}

const NAMES = new Map(COUNTRIES.map(({ code, name }) => [code, name]))

export const countryName = (code: string | null | undefined): string | null => (code && NAMES.get(code)) || null

const US_STATES = new Set(['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'])
const CA_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'])

/**
 * Why a typed country cannot be taken as it stands, or null. Many country codes are also a state's or a province's: "GA" is Gabon and
 * Georgia, "CA" Canada and California. Next to a Region field a bare one of these says nothing, so the name is asked for (DR-482).
 */
export function countryInputProblem(input: string): string | null {
  const code = fold(input)
  if (US_STATES.has(code) || CA_PROVINCES.has(code)) {
    const name = countryName(code)
    return `“${code}” is also a state or province. Write the country’s name${name ? `, for example ${name}` : ''}.`
  }
  return normalizeCountryInput(input) === undefined ? 'Choose a country from the list, or leave it empty.' : null
}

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

/**
 * What the venue forms offer: as `suggestRegion`, and also a state or province written out after a comma ("Bridgeview, Illinois", "Montréal,
 * Québec"). The comma keeps the city Washington from being read as a state. A name that is also a country's, Georgia, says neither.
 * Files and packages keep `suggestRegion`: what they contain is never read more freely than it is written.
 */
export function suggestVenueRegion(city: string): { region: string; country: string } | null {
  const coded = suggestRegion(city)
  if (coded) return coded
  const written = city.includes(',') ? fold(city.slice(city.lastIndexOf(',') + 1)) : ''
  if (written.length <= 2 || normalizeCountryInput(written)) return null
  for (const [country, codes] of [['US', US_STATES], ['CA', CA_PROVINCES]] as const) {
    const code = normalizeRegion(written, country)
    if (codes.has(code)) return { region: code, country }
  }
  return null
}
