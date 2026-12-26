// The Concert Passport as a booklet: which page holds which stamp, and every word printed on a page. It arranges what buildPassport
// (lib/passport.ts) counted and never counts anything itself. Pure: the drawing and the turning are in components/passport.

import { cityCode, foldName } from '@/lib/passport-codes'
import { cityPrints, type PagePrint } from '@/lib/passport-print'
import { stableHash, stampSpecs, type StampSpec } from '@/lib/passport-stamps'
import { UNKNOWN_CITY, type CityStamp, type Passport, type StampShow } from '@/lib/passport'
import { regionName } from '@/lib/place-identity'
import { countryName } from '@/lib/venue-region'

export const STAMPS_PER_PAGE = 4

/** A venue the member has only plans for: a show they answered Going to, at a venue without a stamp. */
export interface PlannedVenue { key: string; name: string; cityKey: string; cityName: string; region: string | null; country: string | null; design?: number | null; shows: StampShow[] }

export interface PassportHolder {
  name: string
  photo: string | null
  /** The day the account was created. */
  since: string | null
  /** Decoration: eight digits, never the account id. */
  number: string
}

export interface BookStamp {
  key: string
  name: string
  city: string
  /** The place under the name in the venue's details: "Boston, Massachusetts". */
  place: string
  code: string
  spec: StampSpec
  shows: StampShow[]
  /** Not visited yet: a dotted outline. */
  planned: boolean
  /** Its page in the book. */
  page: number
}

export type BookPage =
  | { kind: 'endpaper'; label: string }
  | { kind: 'holder'; label: string }
  | { kind: 'city'; label: string; cityKey: string; title: string; subtitle: string; code: string; print: PagePrint; places: number; stamps: BookStamp[] }
  | { kind: 'blank'; label: string; title: string; note: string }

export interface PassportBook {
  pages: BookPage[]
  stamps: BookStamp[]
  /** The visited venues, oldest first visit first. */
  visited: BookStamp[]
  newest: BookStamp | null
  contents: { page: number; label: string; detail: string }[]
}

const fold = (text: string) => text.trim().toLocaleLowerCase('en-US')

/** Region and country as they are known: nothing for what is not set, and a region named like its city once. */
export function placeLine(city: string, region: string | null, country: string | null): string {
  const area = region ? regionName(region, country) : null
  return [area && fold(area) !== fold(city) ? area : null, country ? countryName(country) ?? country : null].filter(Boolean).join(', ')
}

export const EMPTY_PAGE = { title: 'No stamps yet', note: 'When a show you are going to has passed, its venue is stamped here.' } as const
export const NEXT_PAGE = { title: 'Unused page', note: 'For the next city you see a show in' } as const

export function buildBook(passport: Passport, planned: readonly PlannedVenue[]): PassportBook {
  interface City { key: string; name: string; region: string | null; country: string | null; visited: CityStamp['venues']; planned: PlannedVenue[] }
  const cities: City[] = passport.groups.flatMap((group) => group.regions.flatMap((region) => region.cities.map((city) => (
    { key: city.key, name: city.name, region: region.region, country: group.country, visited: city.venues, planned: [] }))))
  const byKey = new Map(cities.map((city) => [city.key, city]))
  const stamped = new Set(cities.flatMap((city) => city.visited.map((venue) => venue.key)))
  const later: City[] = []
  for (const venue of [...planned].sort((a, b) => a.shows[0].day.localeCompare(b.shows[0].day) || a.key.localeCompare(b.key))) {
    if (stamped.has(venue.key)) continue
    let city = byKey.get(venue.cityKey)
    if (!city) {
      city = { key: venue.cityKey, name: venue.cityName, region: venue.region, country: venue.country, visited: [], planned: [] }
      byKey.set(venue.cityKey, city)
      later.push(city)
    }
    city.planned.push(venue)
  }
  // Cities the member has only plans for follow the visited ones; among them too, a city without a country is last.
  cities.push(...later.filter((city) => city.country), ...later.filter((city) => !city.country))

  const pages: BookPage[] = [{ kind: 'endpaper', label: 'Inside cover' }, { kind: 'holder', label: 'Holder' }]
  const contents: PassportBook['contents'] = [{ page: 1, label: 'Holder', detail: '' }]
  const stamps: BookStamp[] = []
  const prints = cityPrints(cities.map((city) => city.key))
  const specs = stampSpecs(cities.flatMap((city) => [...city.visited, ...city.planned]))
  cities.forEach((city, index) => {
    const unknown = city.name === UNKNOWN_CITY
    const code = cityCode(unknown ? null : city.name, city.country)
    const line = placeLine(city.name, city.region, city.country)
    const place = [city.name, line].filter(Boolean).join(', ')
    const venues = [...city.visited.map((venue) => ({ key: venue.key, name: venue.name, shows: venue.shows, planned: false })),
      ...city.planned.map((venue) => ({ key: venue.key, name: venue.name, shows: venue.shows, planned: true }))]
    contents.push({ page: pages.length, label: city.name, detail: city.visited.length === 0 ? 'Upcoming' : city.visited.length === 1 ? '1 venue' : `${city.visited.length} venues` })
    for (let at = 0, part = 0; at < venues.length; at += STAMPS_PER_PAGE, part++) {
      const onPage = venues.slice(at, at + STAMPS_PER_PAGE).map((venue): BookStamp => ({ ...venue, city: city.name, place, code, spec: specs.get(venue.key)!, page: pages.length }))
      stamps.push(...onPage)
      pages.push({ kind: 'city', label: city.name, cityKey: city.key, title: city.name, subtitle: part ? 'Continued' : line, code, print: { ...prints[index], part }, places: stableHash(city.key, 3) % 2, stamps: onPage })
    }
  })
  pages.push({ kind: 'blank', label: stamps.length ? 'Unused page' : 'First page', ...(stamps.length ? NEXT_PAGE : EMPTY_PAGE) })
  const visited = stamps.filter((stamp) => !stamp.planned).sort((a, b) => a.shows[0].day.localeCompare(b.shows[0].day))
  return { pages, stamps, visited, newest: visited.at(-1) ?? null, contents }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** A calendar day ("2026-03-21") as it is stamped. */
export const stampDate = (day: string) => ({ monthDay: `${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''} ${Number(day.slice(8, 10))}`.trim(), year: day.slice(0, 4) })
export const longDate = (day: string) => { const { monthDay, year } = stampDate(day); return `${monthDay}, ${year}` }
export const monthYear = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''} ${day.slice(0, 4)}`

/** Eight digits for decoration. One way: the account id is hashed with a salt and only part of the result is kept. */
export const holderNumber = (accountId: string) => String((stableHash(accountId, 7331) ^ (stableHash(`passport:${accountId}`, 977) >>> 3)) >>> 0).padStart(10, '0').slice(-8)

const machine = (text: string) => foldName(text).toUpperCase().replace(/[^A-Z]+/g, '<').replace(/^<+|<+$/g, '')

/** The two machine-readable lines at the foot of the holder's page: 42 characters each, only A to Z, digits and "<". */
export function machineLines(holder: Pick<PassportHolder, 'name' | 'number'>, passport: Passport, first: string | null, newest: string | null): [string, string] {
  const words = machine(holder.name).split('<').filter(Boolean)
  const last = words.length > 1 ? words[words.length - 1] : ''
  const name = words.length === 0 ? 'HOLDER' : last ? `${last}<<${words.slice(0, -1).join('<')}` : words[0]
  const two = (value: number) => String(value).padStart(2, '0')
  const { venues, cities, regions, countries } = passport.totals
  const days = [first, newest].map((day) => (day ? `<${day.replaceAll('-', '')}` : '')).join('')
  const body = `${holder.number}<V${two(venues)}C${two(cities)}R${two(regions)}N${two(countries)}${days}`.padEnd(41, '<').slice(0, 41)
  const check = Array.from(body).reduce((sum, sign, i) => sum + (sign === '<' ? 0 : /\d/.test(sign) ? Number(sign) : sign.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10
  return [`P<STR${name}`.slice(0, 42).padEnd(42, '<'), body + check]
}

/** The initials in the portrait when there is no photo. */
export function holderInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean)
  const first = (word: string | undefined) => (word ? Array.from(word)[0] : '')
  return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : '')).toUpperCase() || '?'
}
