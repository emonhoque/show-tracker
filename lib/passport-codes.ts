// The three-letter city code on a Passport stamp and page. Well-known cities use the letters people know; every other city gets a code
// from its own name, so a new city never needs anything added here. Pure.

/** By folded city name. A second value limits the code to the countries it is known in, when the name is shared. */
const KNOWN: Record<string, readonly [code: string, ...countries: string[]]> = {
  'new york': ['NYC', 'US'], 'new york city': ['NYC', 'US'], brooklyn: ['BKN', 'US'], queens: ['QNS', 'US'], 'los angeles': ['LAX', 'US'], 'san francisco': ['SFO', 'US'],
  washington: ['WDC', 'US'], 'washington dc': ['WDC', 'US'], 'las vegas': ['LAS', 'US'], philadelphia: ['PHL', 'US'], atlanta: ['ATL', 'US'], dallas: ['DFW', 'US'],
  minneapolis: ['MSP', 'US'], 'saint louis': ['STL', 'US'], 'st louis': ['STL', 'US'], pittsburgh: ['PIT', 'US'], nashville: ['BNA', 'US'], 'new orleans': ['MSY', 'US'],
  'salt lake city': ['SLC', 'US'], 'kansas city': ['MKC', 'US'], london: ['LDN', 'GB'], montreal: ['MTL', 'CA'], toronto: ['TOR', 'CA'], vancouver: ['VAN', 'CA'],
  quebec: ['QUE', 'CA'], 'quebec city': ['QUE', 'CA'], paris: ['PAR', 'FR'], berlin: ['BER', 'DE'], amsterdam: ['AMS', 'NL'], barcelona: ['BCN', 'ES'], tokyo: ['TYO', 'JP'],
  'mexico city': ['MEX', 'MX'], 'ciudad de mexico': ['MEX', 'MX'], 'hong kong': ['HKG', 'HK'], singapore: ['SIN', 'SG'], 'tel aviv': ['TLV', 'IL'], 'rio de janeiro': ['RIO', 'BR'],
  'sao paulo': ['SAO', 'BR'], copenhagen: ['CPH', 'DK'], sydney: ['SYD', 'AU'],
}

/** Shown when a stamp's city is not known at all. */
export const NO_CITY_CODE = 'N/A'

const SPECIAL: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i' }

/** Lower case without accents or punctuation, for comparing names and reading letters out of them. */
export const foldName = (text: string) => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[ßæœøđðłþı]/g, (letter) => SPECIAL[letter])
  .replace(/['’.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * One word gives its first three letters (Boston: BOS); several words their initials, filled to three from the last word (San Diego: SDI,
 * Salt Lake City: SLC). A name in another script keeps its own first letters. Never empty.
 */
export function cityCode(city: string | null | undefined, country?: string | null): string {
  const name = foldName(city ?? '')
  const known = Object.hasOwn(KNOWN, name) ? KNOWN[name] : null
  if (known && (!country || known.includes(country, 1))) return known[0]
  const all = name.split(' ').filter(Boolean)
  // "Paris 75011" is Paris; a name that is only digits keeps them.
  const words = all.some((word) => /\p{L}/u.test(word)) ? all.filter((word) => /\p{L}/u.test(word)) : all
  if (words.length === 0) return country && /^[A-Z]{2}$/.test(country) ? country : NO_CITY_CODE
  const letters = words.map((word) => Array.from(word))
  const last = letters[letters.length - 1]
  const code = words.length === 1 ? last.slice(0, 3) : [...letters.slice(0, 3).map((word) => word[0]), ...(words.length === 2 ? last.slice(1, 2) : [])]
  return code.join('').toUpperCase()
}
