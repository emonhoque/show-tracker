// Writes lib/weather/us-places.ts, the list that turns a US city into coordinates for the forecast on a show page (FT-0393).
//
//   node scripts/generate-us-places.mjs <Gaz_place_national.txt> <Gaz_cousubs_national.txt> <acsdt5y2024-b01003.dat>
//
// All three come from the US Census Bureau (public domain). The first two are its Gazetteer; unzip them first:
// https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html
// The third is the total population of every place, American Community Survey 2020-2024, table B01003:
// https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/
// It reads those files and writes one; it needs no network. Run it again when a new edition matters: names rarely change.
import { readFileSync, writeFileSync } from 'node:fs'
import { placeKey } from '../lib/weather/place-key.ts'

const [placeFile, townFile, populationFile] = process.argv.slice(2)
if (!placeFile || !townFile || !populationFile) {
  console.error('Usage: node scripts/generate-us-places.mjs <Gaz_place_national.txt> <Gaz_cousubs_national.txt> <acsdt5y2024-b01003.dat>')
  process.exit(1)
}

/** Where a town or township is what people call the city. The Census lists those apart from its places; New York's boroughs are there too. */
const TOWN_STATES = new Set(['CT', 'MA', 'ME', 'MI', 'MN', 'NH', 'NJ', 'NY', 'PA', 'RI', 'VT', 'WI'])
/** The kind of place, which the Census writes in lower case behind the name: "Boston city", but "Carson City". */
const KIND = /\s+(?:CDP|city and borough|(?:metropolitan|metro|consolidated|unified) government|urban county|city|town|village|borough|township|municipality|corporation|plantation)$/
/** What people write for a place whose official name is another. */
const ALSO = { 'ID boise city': ['boise'], 'HI urban honolulu': ['honolulu'], 'NY new york': ['nyc'] }
/** The Census puts the middle of San Francisco on the Farallon Islands, 45 km out at sea; this is the city. */
const CORRECTED = { 'CA san francisco': { lat: 37.77, lon: -122.42 } }

function* rows(file) {
  const [head, ...lines] = readFileSync(file, 'utf8').split(/\r?\n/)
  const names = head.replace(/^\uFEFF/, '').split('|').map((name) => name.trim())
  for (const line of lines) {
    if (!line.trim()) continue
    const cells = line.split('|')
    yield Object.fromEntries(names.map((name, index) => [name, cells[index].trim()]))
  }
}

/** Every name one place goes by. */
function namesOf(state, official) {
  const full = official.replace(/\s+\(balance\)$/, '')
  const name = full.replace(KIND, '')
  const other = /^(.+?) \((.+)\)$/.exec(name)
  const names = other ? [other[1], other[2]] : [name]
  // A city and county under one government: "Nashville-Davidson metropolitan government", "Macon-Bibb County".
  if (/government$|urban county$|\(balance\)$|County$/.test(official)) names.push(name.split(/[-/,]/)[0])
  // Massachusetts: "Weymouth Town city".
  if (/ Town$/.test(name)) names.push(name.replace(/ Town$/, ''))
  const keys = names.map(placeKey)
  return new Set([...keys, ...keys.flatMap((key) => ALSO[`${state} ${key}`] ?? [])])
}

const populations = new Map([...rows(populationFile)].map((row) => [row.GEO_ID, Number(row.B01003_E001)]))
/** Where one name means several places, people mean the one where most of them live. Land decides between places nobody is counted in. */
const larger = (a, b) => (b.people - a.people || b.land - a.land) > 0 ? b : a

function collect(found, file, share, wanted) {
  for (const row of rows(file)) {
    if (!wanted(row)) continue
    const place = { lat: Number(row.INTPTLAT), lon: Number(row.INTPTLONG), land: Number(row.ALAND), people: (populations.get(row.GEOIDFQ) ?? 0) * share }
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon) || !(place.land >= 0)) throw new Error(`Unreadable row: ${row.USPS} ${row.NAME}`)
    for (const key of namesOf(row.USPS, row.NAME)) {
      const id = `${row.USPS} ${key}`
      found.set(id, [...(found.get(id) ?? []), place])
    }
  }
  return found
}

const places = collect(new Map(), placeFile, 1, (row) => row.USPS !== 'PR')
// A town or township counts for half: Washington, Pennsylvania is the city, not a slightly larger township, but Voorhees, New Jersey is the
// township of 31,000 and not the 2,000 people elsewhere.
collect(places, townFile, 0.5, (row) => TOWN_STATES.has(row.USPS) && KIND.test(row.NAME))
const states = new Map()
for (const [id, candidates] of places) {
  const { lat, lon } = CORRECTED[id] ?? candidates.reduce(larger)
  const state = id.slice(0, 2)
  // Two decimals are about a kilometre; the forecast's own squares are 2.5 km wide.
  states.set(state, [...(states.get(state) ?? []), `${id.slice(3)},${Number(lat.toFixed(2))},${Number(lon.toFixed(2))}`])
}

const lines = [...states].sort(([a], [b]) => (a < b ? -1 : 1)).map(([state, list]) => `  ${state}: '|${list.sort().join('|')}|',`)
writeFileSync(new URL('../lib/weather/us-places.ts', import.meta.url), `// Generated by scripts/generate-us-places.mjs from US Census Bureau files (public domain). Do not edit by hand.
// For each state "|name,latitude,longitude|…", the names as lib/weather/place-key.ts spells them. A name that several places in one state
// share stands for the one with the most people. Large: only lib/weather/places.server.ts may import it.
export const US_PLACES: Readonly<Record<string, string>> = {
${lines.join('\n')}
}
`)
console.log(`${[...states.values()].reduce((sum, list) => sum + list.length, 0)} names in ${states.size} states`)
