// The forecast on an upcoming show's page (FT-0393): which place a venue's city is, which hours belong to the show, the words, and that
// every way it can fail ends in no forecast. Both services, the National Weather Service and Pirate Weather, are always stubs here, and the
// key is made up.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const SHOW = '39300000-0000-4000-8000-0000000000a1'
const HOUR = 3_600_000
const root = new URL('../../', import.meta.url)
const stubs = {
  'server-only': '',
  // Next's shared cache, as this feature relies on it: the same arguments are answered from the last success, a failure is not kept.
  'next/cache': `export const unstable_cache = (read, name, options) => async (...given) => {
    const kept = globalThis.weatherTest.kept, key = JSON.stringify([name, given])
    globalThis.weatherTest.cacheOptions = options
    if (!kept.has(key)) kept.set(key, await read(...given))
    return kept.get(key)
  }`,
  '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.weatherTest.demo',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ user: globalThis.weatherTest.user, supabase: globalThis.weatherTest.supabase })',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { placeOf } = await import('../../lib/weather/places.server.ts')
const { hoursBetween, summarize, weatherWords, canHaveForecast } = await import('../../lib/weather/show-weather.ts')
const { fetchForecast, userAgent } = await import('../../lib/weather/service.server.ts')
const { readShowWeather, startThere } = await import('../../lib/weather/read.server.ts')
const { forecastPlace } = await import('../../lib/weather/sources.server.ts')
const { GET } = await import('../../app/api/shows/[id]/weather/route.ts')

const us = (city, region = null) => placeOf({ city, region, country: 'US' })
const words = (hours) => weatherWords(summarize(hours)).join(' · ')
const hour = (iso, temperature, more = {}) => ({ at: Date.parse(iso), temperature, chance: 0, wind: 5, words: 'Clear', ...more })

// ---- The service, as it answers ----
const HOURLY = 'https://api.weather.gov/gridpoints/BOX/71,90/forecast/hourly'
/** Hourly periods from an instant on; `at(index)` changes one. Written with an offset, as the service writes them. */
const periods = (from, count, at = () => ({})) => Array.from({ length: count }, (_, index) => ({
  startTime: new Date(from + index * HOUR).toISOString().replace('.000Z', '+00:00'), temperature: 60, temperatureUnit: 'F',
  probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: 10 }, windSpeed: '5 mph', shortForecast: 'Partly Cloudy', ...at(index),
}))
const place = (timeZone = 'America/New_York', forecastHourly = HOURLY) => Response.json({ properties: { forecastHourly, timeZone } })
const hourly = (list) => Response.json({ properties: { periods: list } })

/** Runs with a stubbed service; `answers` are given in order, a function may throw. Returns what was asked and logged. */
async function withService(t, answers, run, state = {}) {
  const asked = []
  const logged = []
  process.env.PIRATE_WEATHER_API_KEY = state.key ?? ''
  globalThis.weatherTest = { kept: new Map(), demo: false, user: { id: 'u1' }, supabase: null, ...state }
  t.mock.method(console, 'error', (...parts) => logged.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')))
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    asked.push({ url: String(input), init })
    const answer = answers[asked.length - 1]
    if (answer === undefined) throw new Error(`unexpected request to ${input}`)
    return typeof answer === 'function' ? answer(init) : answer
  })
  try { return { result: await run(), asked, logged } } finally { t.mock.restoreAll(); delete process.env.PIRATE_WEATHER_API_KEY }
}

const NOW = new Date('2027-06-10T12:20:00Z')
const START = Date.parse('2027-06-12T00:00:00Z') // Friday 8 PM in Boston
const show = (more = {}, venue = {}) => ({
  date_time: new Date(START).toISOString(), time_local: '20:00:00', schedule: [],
  place: { city: 'Boston', region: 'MA', country: 'US', time_zone: 'America/New_York', ...venue }, ...more,
})
const near = (found, lat, lon) => assert.ok(found && Math.abs(found.lat - lat) < 0.15 && Math.abs(found.lon - lon) < 0.15, JSON.stringify(found))

// ---- Places ----
test('a city is found in its state, however its name is usually written', () => {
  near(us('Boston', 'MA'), 42.36, -71.06)
  near(us('  boston ', 'Massachusetts'), 42.36, -71.06)
  assert.notDeepEqual(us('Springfield', 'IL'), us('Springfield', 'MO'), 'the same name in two states is two places')
  // City, town, village, CDP, borough, and governments shared with a county, all without their kind.
  near(us('Rosemont', 'IL'), 41.99, -87.87)
  near(us('Atlantic City', 'NJ'), 39.38, -74.45)
  near(us('Kansas City', 'MO'), 39.12, -94.55)
  near(us('The Woodlands', 'TX'), 30.17, -95.5)
  near(us('State College', 'PA'), 40.79, -77.86)
  near(us('Nashville', 'TN'), 36.17, -86.78)
  near(us('Louisville', 'KY'), 38.2, -85.7)
  near(us('Honolulu', 'HI'), 21.31, -157.85)
  // Towns and New York's boroughs, which the Census lists apart from its places.
  near(us('Mansfield', 'MA'), 42.02, -71.22)
  near(us('Brooklyn', 'NY'), 40.65, -73.95)
  near(us('The Bronx', 'NY'), 40.85, -73.86)
  // Spellings.
  for (const name of ['St. Louis', 'St Louis', 'Saint Louis']) near(us(name, 'MO'), 38.64, -90.24)
  assert.deepEqual(us('Foxboro', 'MA'), us('Foxborough', 'MA'))
  assert.deepEqual(us('New York City', 'NY'), us('New York', 'NY'))
  assert.deepEqual(us('Coeur d’Alene', 'ID'), us("Coeur d'Alene", 'ID'))
  assert.ok(us('Ft. Lauderdale', 'FL') && us('Winston-Salem', 'NC'))
  near(us('San Francisco', 'CA'), 37.77, -122.42) // the city, not its islands far out at sea
})

test('the state may stand in the city text; when venue and text disagree there is no place', () => {
  for (const text of ['Boston, MA', 'Boston MA', 'Boston, Massachusetts', 'Boston, MA, USA']) assert.deepEqual(us(text), us('Boston', 'MA'), text)
  assert.deepEqual(us('Washington, D.C.'), us('Washington', 'DC'))
  assert.deepEqual(us('Boston, MA', 'MA'), us('Boston', 'MA'))
  assert.equal(us('Boston, NY', 'MA'), null)
})

test('a name that several places in one state share is the one where most people live', () => {
  near(us('Mountain View', 'CA'), 37.4, -122.08) // the city, not two smaller places of the name
  near(us('Burbank', 'CA'), 34.19, -118.33)
  near(us('Mesquite', 'TX'), 32.76, -96.58)
  near(us('Hamilton', 'NJ'), 40.21, -74.68)
  // Between a city and a township: a township of about the same size does not take the name, a much larger one does.
  near(us('Washington', 'PA'), 40.17, -80.25)
  near(us('Voorhees', 'NJ'), 39.85, -74.95)
})

test('nothing is guessed: unknown names, no state, no country, a country that is not the city’s', () => {
  assert.equal(us('Allston', 'MA'), null, 'a neighborhood')
  assert.equal(us('Boston'), null)
  assert.equal(us('Boston', 'XX'), null)
  assert.equal(us('Boston', 'constructor'), null)
  assert.equal(us('', 'MA'), null)
  assert.equal(us('|', 'MA'), null)
  assert.equal(us('City', 'MA'), null)
  assert.equal(placeOf({ city: 'Boston, MA', region: 'MA', country: null }), null)
  assert.equal(placeOf({ city: 'Toronto', region: null, country: 'GB' }), null)
  assert.equal(placeOf({ city: 'London', region: null, country: 'constructor' }), null)
  assert.equal(placeOf({ city: null, region: 'MA', country: 'US' }), null)
  assert.equal(placeOf(null), null)
})

test('a city abroad is found in its country, with or without its accents, its region and its country behind it', () => {
  const abroad = (country, city, region = null) => placeOf({ city, region, country })
  near(abroad('CA', 'Montreal', 'QC'), 45.5, -73.59)
  for (const [city, region] of [['Montréal', 'Québec'], ['Montreal, QC', null], ['Montreal QC', 'QC'], ['Montréal, QC, Canada', null], ['Montreal', null]]) {
    assert.deepEqual(abroad('CA', city, region), abroad('CA', 'Montreal', 'QC'), `${city} ${region}`)
  }
  near(abroad('MY', 'Kuala Lumpur'), 3.17, 101.7)
  near(abroad('GB', 'London'), 51.5, -0.12)
  assert.deepEqual(abroad('GB', 'London, England', 'England'), abroad('GB', 'London'))
  assert.deepEqual(abroad('DE', 'Köln'), abroad('DE', 'Cologne'))
  assert.deepEqual(abroad('DE', 'München', 'BY'), abroad('DE', 'Munich'))
  assert.deepEqual(abroad('PL', 'Łódź'), abroad('PL', 'Lodz'))
  near(abroad('AU', 'Sydney, NSW'), -33.87, 151.21)
  near(abroad('MX', 'Mexico City'), 19.43, -99.13)
  near(abroad('SG', 'Singapore'), 1.29, 103.85)
})

test('one name in two countries, or twice in one: the country decides, then the region, then the number of people', () => {
  const abroad = (country, city, region = null) => placeOf({ city, region, country })
  near(abroad('CA', 'London', 'ON'), 42.97, -81.25)
  assert.equal(abroad('CA', 'London', 'BC'), null, 'a province where the list has no such city')
  assert.equal(abroad('CA', 'Montreal, QC', 'ON'), null, 'venue and text disagree')
  near(abroad('AU', 'Richmond'), -33.6, 150.74)
  near(abroad('AU', 'Richmond', 'Queensland'), -20.72, 143.13)
  assert.equal(abroad('AU', 'Richmond', 'Victoria'), null, 'two of that name, neither in this region')
  assert.equal(abroad('AU', 'Richmond, Victoria'), null)
  near(abroad('CN', 'Suzhou'), 31.3, 120.62)
  // Names the source gives to a wrong place as well.
  near(abroad('MX', 'Mazatlán'), 23.22, -106.42)
  near(abroad('BR', 'Vila Velha'), -20.37, -40.32)
  near(abroad('MX', 'Guanajuato'), 21.02, -101.28)
})

test('the list of places covers every state, holds plausible coordinates, and only the server can import it', async () => {
  const { US_PLACES } = await import('../../lib/weather/us-places.ts')
  assert.equal(Object.keys(US_PLACES).length, 51)
  for (const [state, list] of Object.entries(US_PLACES)) {
    assert.match(list, /^\|(?:[a-z0-9]+(?: [a-z0-9]+)*,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?\|)+$/, state)
    for (const entry of list.slice(1, -1).split('|')) {
      const [name, lat, lon] = entry.split(',')
      assert.ok(+lat > 18 && +lat < 72 && (+lon < -66 || +lon > 172), `${state} ${name}`)
    }
  }
  const { WORLD_PLACES } = await import('../../lib/weather/world-places.ts')
  assert.ok(Object.keys(WORLD_PLACES).length > 200 && !('US' in WORLD_PLACES))
  for (const [country, list] of Object.entries(WORLD_PLACES)) {
    assert.match(country, /^[A-Z]{2}$/)
    assert.match(list, /^\|(?:[a-z0-9]+(?: [a-z0-9]+)*,(?:[a-z0-9]+(?: [a-z0-9]+)*)?,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?\|)+$/, country)
    for (const entry of list.slice(1, -1).split('|')) { const [name, , lat, lon] = entry.split(','); assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, `${country} ${name}`) }
  }
  const importers = ['app', 'components', 'lib'].flatMap((folder) => readdirSync(new URL(folder, root), { recursive: true })
    .map((file) => `${folder}/${String(file).replaceAll('\\', '/')}`)).filter((file) => /\.tsx?$/.test(file) && /['"/](?:us|world)-places['"]/.test(readFileSync(new URL(file, root), 'utf8')))
  assert.deepEqual(importers, ['lib/weather/places.server.ts'])
  assert.match(readFileSync(new URL('lib/weather/places.server.ts', root), 'utf8'), /^import 'server-only'/)
})

// ---- Hours ----
test('the hours of a show are the ones it touches, across midnight, and only when the forecast covers all of them', () => {
  const night = Array.from({ length: 12 }, (_, index) => hour(new Date(START + (index - 2) * HOUR).toISOString(), 70 - index))
  const at = (list) => list?.map((one) => new Date(one.at).toISOString().slice(8, 13)).join(' ')
  assert.equal(at(hoursBetween(night, START, START + 6 * HOUR)), '12T00 12T01 12T02 12T03 12T04 12T05')
  assert.equal(at(hoursBetween(night, START + HOUR / 2, START + 2.5 * HOUR)), '12T00 12T01 12T02', 'a start at half past')
  assert.equal(hoursBetween(night, START - 3 * HOUR, START), null, 'it begins before the forecast')
  assert.equal(hoursBetween(night, START + 8 * HOUR, START + 11 * HOUR), null, 'it ends after the forecast')
  assert.equal(hoursBetween(night.filter((_, index) => index !== 4), START, START + 6 * HOUR), null, 'an hour is missing')
  assert.equal(hoursBetween([], START, START + HOUR), null)
})

test('a forecast is expected before the start and as far as the hours of the service reach a whole show: 153 hours less six', () => {
  const can = (dateTime) => canHaveForecast(dateTime, NOW)
  assert.equal(can('2027-06-12T00:00:00Z'), true)
  assert.equal(can('2027-06-16T15:20:00Z'), true)
  assert.equal(can('2027-06-16T15:21:00Z'), false, 'the evening would end after the last hour')
  assert.equal(can('2027-06-10T12:19:00Z'), false, 'it has begun')
})

test('where a line is expected, the service has the hours: the farthest show still gets its forecast from an answer three hours old', async (t) => {
  const from = Date.parse('2027-06-10T09:00:00Z')
  const { result } = await withService(t, [place(), hourly(periods(from, 156))], () => readShowWeather(show({ date_time: '2027-06-16T15:00:00Z', time_local: '11:00' }), NOW))
  assert.ok(result)
})

test('a venue without a time zone: the clock on the page is read in the zone of the place, summer and winter', () => {
  const at = (more, venue, zone) => new Date(startThere(show(more, venue), zone)).toISOString()
  assert.equal(at({}, {}, 'America/New_York'), '2027-06-12T00:00:00.000Z')
  // Saved as 8 PM Eastern; the show is at 8 PM in Denver.
  assert.equal(at({}, { time_zone: null }, 'America/Denver'), '2027-06-12T02:00:00.000Z')
  assert.equal(at({ date_time: '2027-12-11T01:00:00Z' }, { time_zone: null }, 'America/Denver'), '2027-12-11T03:00:00.000Z')
  // The venue's own zone was used when the show was saved, so its instant is right as it is.
  assert.equal(at({ date_time: '2027-06-12T02:00:00Z' }, { time_zone: 'America/Denver' }, 'America/Denver'), '2027-06-12T02:00:00.000Z')
  assert.equal(at({ time_local: null }, { time_zone: null }, 'America/Denver'), '2027-06-12T00:00:00.000Z')
  assert.equal(at({}, { time_zone: null }, 'not a zone'), '2027-06-12T00:00:00.000Z')
})

// ---- Words ----
test('the line: temperatures, the chance of rain, and the wind only when it is strong', () => {
  const at = (index) => new Date(START + index * HOUR).toISOString()
  assert.equal(words([hour(at(0), 68), hour(at(1), 64), hour(at(2), 59)]), '59 to 68°F · 0% chance of rain')
  assert.equal(words([hour(at(0), 65), hour(at(1), 65)]), '65°F · 0% chance of rain')
  assert.equal(words([hour(at(0), 65, { chance: 20 }), hour(at(1), 60, { chance: 40, words: 'Rain Showers Likely' })]), '60 to 65°F · 40% chance of rain')
  assert.equal(words([hour(at(0), 65, { wind: 19 })]), '65°F · 0% chance of rain')
  assert.equal(words([hour(at(0), 65, { wind: 20 }), hour(at(1), 65, { wind: 25 })]), '65°F · 0% chance of rain · wind 25 mph')
  assert.equal(words([hour(at(0), 65, { chance: null, wind: null })]), '65°F', 'what the service does not say is left out')
  assert.equal(words([hour(at(0), -3)]), '-3°F · 0% chance of snow')
})

test('snow is called snow', () => {
  const falls = (...all) => summarize(all.map((text, index) => hour(new Date(START + index * HOUR).toISOString(), 33, { words: text }))).falling
  assert.equal(falls('Snow Showers Likely', 'Mostly Cloudy'), 'snow')
  assert.equal(falls('Rain Showers', 'Rain And Snow'), 'rain or snow')
  assert.equal(falls('Chance Rain Showers', 'Light Snow'), 'rain or snow')
  assert.equal(falls('Wintry Mix'), 'rain or snow')
  assert.equal(falls('Slight Chance Showers And Thunderstorms'), 'rain')
  assert.equal(falls('Clear'), 'rain')
  assert.equal(summarize([hour('2027-01-10T00:00:00Z', 30)]).falling, 'snow', 'frost all evening and nothing named')
})

// ---- The service ----
test('the service is told the application and its public address, and nothing about a person', () => {
  assert.equal(userAgent({ VERCEL_PROJECT_PRODUCTION_URL: 'shows.example.org' }), 'Show Tracker (https://shows.example.org)')
  assert.equal(userAgent({}), 'Show Tracker')
  assert.equal(userAgent({ VERCEL_PROJECT_PRODUCTION_URL: 'someone@example.org' }), 'Show Tracker')
})

test('a show is read with two requests: the place, then the forecast it names; the hours of the show make the line', async (t) => {
  const from = Date.parse('2027-06-10T12:00:00Z')
  const list = periods(from, 156, (index) => {
    const at = from + index * HOUR - START
    if (at === -HOUR) return { temperature: 90, windSpeed: '50 mph' } // just before
    if (at === 6 * HOUR) return { temperature: 20 } // just after
    return at >= 0 && at < 6 * HOUR ? { temperature: 68 - at / HOUR, windSpeed: at ? '10 to 25 mph' : '5 mph', shortForecast: 'Chance Light Rain', probabilityOfPrecipitation: { value: 30 + at / HOUR } } : {}
  })
  const { result, asked } = await withService(t, [place(), hourly(list)], () => readShowWeather(show(), NOW))
  assert.deepEqual(result, { low: 63, high: 68, chance: 35, falling: 'rain', wind: 25 })
  assert.deepEqual(asked.map(({ url }) => url), ['https://api.weather.gov/points/42.34,-71.02', HOURLY])
  for (const { init } of asked) {
    assert.deepEqual(Object.keys(init.headers), ['User-Agent', 'Accept'])
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    assert.equal(init.body, undefined)
  }
})

test('a published timetable says when the show is over; without one it is the six hours used everywhere else', async (t) => {
  const from = Date.parse('2027-06-10T12:00:00Z')
  const cooling = () => hourly(periods(from, 156, (index) => ({ temperature: 100 - Math.round((from + index * HOUR - START) / HOUR) })))
  const lowOf = async (schedule) => (await withService(t, [place(), cooling()], () => readShowWeather(show({ schedule }), NOW))).result.low
  assert.equal(await lowOf([]), 95)
  assert.equal(await lowOf([{ kind: 'set', starts_at: '2027-06-12T01:00:00Z', ends_at: '2027-06-12T03:00:00Z' }]), 98)
})

test('daylight saving: a night on which the clocks change has the hours that really pass', async (t) => {
  // 10 PM Eastern on 13 March 2027; at 2 AM the clocks go forward, so six hours later it is 5 AM.
  const start = Date.parse('2027-03-14T03:00:00Z')
  const now = new Date('2027-03-12T12:00:00Z')
  const list = periods(now.getTime(), 100, (index) => ({ temperature: 40 - Math.round((now.getTime() + index * HOUR - start) / HOUR) }))
  // As the service writes them: each with the offset of its own hour.
  const local = list.map((period) => {
    const at = Date.parse(period.startTime)
    const offset = at < Date.parse('2027-03-14T07:00:00Z') ? 5 : 4
    return { ...period, startTime: new Date(at - offset * HOUR).toISOString().replace('.000Z', `-0${offset}:00`) }
  })
  const { result } = await withService(t, [place(), hourly(local)], () => readShowWeather(show({ date_time: new Date(start).toISOString(), time_local: '22:00' }), now))
  assert.deepEqual([result.low, result.high], [35, 40])
})

test('a forecast is shared for its hour and read anew in the next; a failure is not kept', async (t) => {
  const list = () => hourly(periods(Date.parse('2027-06-10T12:00:00Z'), 156))
  const { asked } = await withService(t, [new Response(null, { status: 503 }), place(), list(), place(), list()], async () => {
    assert.equal(await readShowWeather(show(), NOW), null)
    assert.ok(await readShowWeather(show(), NOW), 'asked again after the failure')
    assert.ok(await readShowWeather(show(), new Date('2027-06-10T12:59:00Z')), 'the same hour')
    assert.ok(await readShowWeather(show({}, { city: 'Boston, MA', region: null }), NOW), 'another venue in the same city')
    assert.ok(await readShowWeather(show(), new Date('2027-06-10T13:00:00Z')), 'the next hour')
    assert.equal(globalThis.weatherTest.cacheOptions.revalidate, 3600)
  })
  assert.equal(asked.length, 5)
})

test('every failure of the service ends in no forecast, and the log names neither show nor place', async (t) => {
  const good = () => hourly(periods(Date.parse('2027-06-10T12:00:00Z'), 156))
  const late = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }
  const ways = {
    'no connection': [() => { throw new TypeError('fetch failed') }],
    'too slow': [late],
    'too slow at the second request': [place(), late],
    'busy': [new Response('busy', { status: 503 })],
    'too many requests': [new Response(null, { status: 429 })],
    'forecast unavailable': [place(), new Response(null, { status: 500 })],
    'not JSON': [new Response('<html></html>')],
    'another shape': [Response.json({ properties: {} })],
    'no hourly forecast for the place': [Response.json({ properties: { forecastHourly: null, timeZone: 'America/New_York' } })],
    'no periods': [place(), hourly([])],
    'periods of another shape': [place(), hourly([{ startTime: 'soon' }])],
    'an address elsewhere': [place('America/New_York', 'https://example.org/gridpoints/BOX/71,90/forecast/hourly'), good()],
    'an address that only looks like the service': [place('America/New_York', 'https://api.weather.gov.example.org/gridpoints/BOX/71,90/forecast/hourly'), good()],
  }
  for (const [way, answers] of Object.entries(ways)) {
    const { result, asked, logged } = await withService(t, answers, () => readShowWeather(show(), NOW))
    assert.equal(result, null, way)
    assert.ok(asked.every(({ url }) => url.startsWith('https://api.weather.gov/')), way)
    assert.equal(logged.length, 1, way)
    assert.match(logged[0], /^National Weather Service request failed: /, way)
    assert.doesNotMatch(logged[0], /Boston|42\.34|3930/, way)
  }
})

test('a place the service does not cover is remembered for the hour, and hours it does not reach yet are no failure', async (t) => {
  const uncovered = await withService(t, [new Response(null, { status: 404 })], async () => [await readShowWeather(show(), NOW), await readShowWeather(show(), NOW)])
  assert.deepEqual([uncovered.result, uncovered.asked.length], [[null, null], 1])
  const short = await withService(t, [place(), hourly(periods(NOW.getTime(), 20))], () => readShowWeather(show(), NOW))
  assert.deepEqual([short.result, short.logged], [null, []])
})

test('nothing is asked for a show that cannot have a forecast', async (t) => {
  const none = [show({}, { country: null }), show({}, { city: 'Allston' }), show({ place: null }),
    show({ date_time: '2027-06-20T00:00:00Z' }), show({ date_time: '2027-06-10T00:00:00Z' })]
  const { asked } = await withService(t, [], async () => { for (const one of none) assert.equal(await readShowWeather(one, NOW), null) })
  assert.equal(asked.length, 0)
})

test('both requests share one time limit on top of their own, and temperatures in Celsius are turned into Fahrenheit', async (t) => {
  const limits = []
  const timeout = AbortSignal.timeout
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return timeout.call(AbortSignal, ms) })
  const { result } = await withService(t, [
    place(),
    hourly(periods(START, 1, () => ({ temperature: 20, temperatureUnit: 'C', probabilityOfPrecipitation: null, windSpeed: null, shortForecast: null }))),
  ], () => fetchForecast({ lat: 42.34, lon: -71.02 }))
  assert.deepEqual(limits, [5000, 5000, 5000], 'one for both, and one in each guarded request')
  assert.deepEqual(result.hours, [{ at: START, temperature: 68, chance: null, wind: null, words: '' }])
})

test('the demo makes its weather up, abroad as well and without a key, and asks nobody', async (t) => {
  const { result, asked } = await withService(t, [], async () => [await readShowWeather(show(), NOW), await readShowWeather(show(), NOW), await readShowWeather(toronto(), NOW)], { demo: true })
  assert.deepEqual(result[0], result[1], 'the same show has the same weather')
  assert.ok(result[2])
  assert.ok(result[0].high > 50 && result[0].high < 95, 'an evening in June')
  assert.equal(asked.length, 0)
})

// ---- Abroad: Pirate Weather, shaped as its documentation describes the answer ----
const KEY = 'made-up-key-1234567890'
const toronto = (more = {}, venue = {}) => show(more, { city: 'Toronto', region: 'ON', country: 'CA', time_zone: 'America/Toronto', ...venue })
/** Hourly data from an instant on; `at(index)` changes one. */
const abroadAnswer = (from, count, at = () => ({}), timezone = 'America/Toronto') => Response.json({
  latitude: 43.7, longitude: -79.42, timezone, offset: -4, elevation: 250,
  hourly: { summary: 'Light rain until tonight.', icon: 'rain', data: Array.from({ length: count }, (_, index) => ({
    time: from / 1000 + index * 3600, summary: 'Light Rain', icon: 'rain', precipIntensity: 0.01, precipProbability: 0.1, precipType: 'none',
    temperature: 60.4, apparentTemperature: 60, windSpeed: 5.2, windGust: 40, windBearing: 288, ...at(index),
  })) },
})

test('a show abroad is asked of Pirate Weather and one in the United States of the National Weather Service', async (t) => {
  const from = Date.parse('2027-06-10T12:00:00Z')
  const rain = (index) => {
    const at = (from + index * HOUR - START) / HOUR
    return at >= 0 && at < 6 ? { temperature: 68.4 - at, precipProbability: 0.3 + at / 100, precipType: 'rain', windSpeed: 19.6 } : { temperature: 20, windSpeed: 60 }
  }
  const abroad = await withService(t, [abroadAnswer(from, 168, rain)], () => readShowWeather(toronto(), NOW), { key: KEY })
  assert.deepEqual(abroad.result, { low: 63, high: 68, chance: 35, falling: 'rain', wind: 20 })
  assert.deepEqual(abroad.asked.map(({ url }) => url), ['https://api.pirateweather.net/forecast/key-in-header/43.7,-79.42?units=us&extend=hourly&exclude=currently,minutely,daily,alerts,flags'])
  const { init } = abroad.asked[0]
  assert.deepEqual(init.headers, { apikey: KEY, Accept: 'application/json' })
  assert.equal(init.redirect, 'error', 'the key goes to no other address')
  assert.ok(init.signal instanceof AbortSignal)
  assert.equal(init.body, undefined)

  const home = await withService(t, [place(), hourly(periods(from, 156))], () => readShowWeather(show(), NOW), { key: KEY })
  assert.ok(home.result)
  assert.ok(home.asked.every(({ url, init: sent }) => url.startsWith('https://api.weather.gov/') && !JSON.stringify(sent.headers).includes(KEY)))
})

test('snow, sleet and missing values abroad', async (t) => {
  const from = Date.parse('2027-06-10T12:00:00Z')
  const read = async (more) => (await withService(t, [abroadAnswer(from, 168, () => more)], () => readShowWeather(toronto(), NOW), { key: KEY })).result
  assert.equal((await read({ precipType: 'snow', temperature: 34 })).falling, 'snow')
  assert.equal((await read({ precipType: 'sleet' })).falling, 'rain or snow')
  assert.deepEqual(await read({ precipProbability: -999, windSpeed: -999 }), { low: 60, high: 60, chance: null, falling: 'rain', wind: null })
  assert.equal(await read({ temperature: -999 }), null, 'no temperature is no forecast')
  assert.equal(await read({ temperature: null }), null)
})

test('a venue abroad without a time zone has its clock read in the zone the service gives, also one of half an hour', async (t) => {
  // Saved as 8 PM Eastern; the show is at 8 PM in Mumbai, 14:30 UTC on 11 June.
  const start = Date.parse('2027-06-11T14:30:00Z')
  const mumbai = show({}, { city: 'Mumbai', region: null, country: 'IN', time_zone: null })
  const { result } = await withService(t, [abroadAnswer(Date.parse('2027-06-10T12:00:00Z'), 168, (index) => {
    const at = Date.parse('2027-06-10T12:00:00Z') + index * HOUR
    return { temperature: at + HOUR > start && at < start + 6 * HOUR ? 85 : 50 }
  }, 'Asia/Kolkata')], () => readShowWeather(mumbai, NOW), { key: KEY })
  assert.deepEqual([result.low, result.high], [85, 85])
})

test('without a key a show abroad has no forecast, no request and no error, and the page is not told to expect one', async (t) => {
  for (const key of ['', '  ']) {
    const { result, asked, logged } = await withService(t, [], async () => [await readShowWeather(toronto(), NOW), forecastPlace(toronto().place)], { key })
    assert.deepEqual([result, asked, logged], [[null, null], [], []])
  }
  const { result } = await withService(t, [], async () => [forecastPlace(toronto().place), forecastPlace(show().place), forecastPlace(null)], { key: KEY })
  assert.deepEqual(result, [{ lat: 43.7, lon: -79.42, abroad: true }, { ...us('Boston', 'MA'), abroad: false }, null])
})

test('one city abroad is asked for once an hour, a failure is not kept, and the key is not in what the cache holds', async (t) => {
  const good = () => abroadAnswer(Date.parse('2027-06-10T12:00:00Z'), 168)
  const { asked } = await withService(t, [new Response(null, { status: 500 }), good(), good()], async () => {
    assert.equal(await readShowWeather(toronto(), NOW), null)
    assert.ok(await readShowWeather(toronto(), NOW))
    assert.ok(await readShowWeather(toronto({}, { city: 'Toronto, ON', region: null }), NOW), 'another venue in the same city')
    assert.ok(await readShowWeather(toronto(), new Date('2027-06-10T13:00:00Z')), 'the next hour')
    assert.ok(!JSON.stringify([...globalThis.weatherTest.kept]).includes(KEY))
  }, { key: KEY })
  assert.equal(asked.length, 3)
})

test('every failure abroad ends in no forecast, and neither log nor answer holds the key', async (t) => {
  const ways = {
    'no connection': () => { throw new TypeError(`fetch failed for ${KEY}`) },
    'too slow': () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') },
    'a wrong key': new Response(`{"message":"Unauthorized ${KEY}"}`, { status: 401 }),
    'the month is used up': new Response(null, { status: 429 }),
    'down': new Response(null, { status: 503 }),
    'not found': new Response(null, { status: 404 }),
    'not JSON': new Response(`<html>${KEY}</html>`),
    'another shape': Response.json({ hourly: { data: [] }, key: KEY }),
    'no hours': Response.json({ timezone: 'America/Toronto', hourly: { data: [] } }),
  }
  for (const [way, answer] of Object.entries(ways)) {
    const { result, logged } = await withService(t, [answer], async () => {
      const response = await ask()
      return [response.status, await response.text()]
    }, { key: KEY, supabase: client(toronto({ date_time: soon().date_time })) })
    assert.deepEqual(result, [200, '{"weather":null}'], way)
    assert.equal(logged.length, 1, way)
    assert.match(logged[0], /^Pirate Weather request failed: /, way)
    assert.doesNotMatch(logged.join(), new RegExp(`${KEY}|Toronto|43\\.7|${SHOW}`), way)
  }
  // A key with a character no header may hold: refused before it is sent, and the refusal, which would quote it, is not logged.
  const real = globalThis.fetch
  const broken = await withService(t, [(init) => { new Headers(init.headers); return real('data:,') }], () => readShowWeather(toronto(), NOW), { key: `${KEY}\n${KEY}` })
  assert.equal(broken.result, null)
  assert.ok(!broken.logged.join().includes(KEY))
})

test('the key is read on the server only and has no public name', () => {
  const named = ['app', 'components', 'lib'].flatMap((folder) => readdirSync(new URL(folder, root), { recursive: true }).map((file) => `${folder}/${String(file).replaceAll('\\', '/')}`))
    .filter((file) => /\.tsx?$/.test(file) && readFileSync(new URL(file, root), 'utf8').includes('PIRATE_WEATHER_API_KEY'))
  assert.deepEqual(named.sort(), ['lib/supabase/project-guard.ts', 'lib/weather/abroad.server.ts'])
  assert.match(readFileSync(new URL('lib/weather/abroad.server.ts', root), 'utf8'), /^import 'server-only'/)
  assert.doesNotMatch(readFileSync(new URL('env.example', root), 'utf8'), /NEXT_PUBLIC_PIRATE|PIRATE_WEATHER_API_KEY=\S/)
})

test('the privacy page names both services, what they are sent, and the agencies behind the second', () => {
  const page = readFileSync(new URL('app/(legal)/privacy/page.tsx', root), 'utf8').replace(/\s+/g, ' ')
  for (const service of ['National Weather Service', 'Pirate Weather']) assert.match(page, new RegExp(`<strong>${service}</strong>:[^<]*location of the show&rsquo;s city only, nothing about you`))
  for (const agency of ['ECMWF', 'DWD', 'NOAA', 'Environment and Climate Change Canada']) assert.ok(page.includes(agency), agency)
})

// ---- The route ----
const ask = (id = SHOW) => GET(new NextRequest(`http://localhost/api/shows/${id}/weather?city=Miami&lat=1&lon=2`), { params: Promise.resolve({ id }) })
/** The session's client: one show, as row-level security would answer. */
const client = (row, error = null) => {
  const query = { select() { return query }, eq(column, value) { globalThis.weatherTest.eq = [column, value]; return query }, maybeSingle: async () => ({ data: row, error }) }
  return { from: (table) => { globalThis.weatherTest.table = table; return query } }
}
const soon = () => { const at = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR; return show({ date_time: new Date(at).toISOString() }) }

test('the route answers a signed-in member for a show they can see, and takes the place from its venue alone', async (t) => {
  const { result, asked } = await withService(t, [place(), hourly(periods(Math.floor(Date.now() / HOUR) * HOUR, 156))], async () => {
    const response = await ask()
    return [response.status, response.headers.get('cache-control'), await response.json(), globalThis.weatherTest.table, globalThis.weatherTest.eq]
  }, { supabase: client(soon()) })
  assert.deepEqual(result, [200, 'private, no-store', { weather: { low: 60, high: 60, chance: 10, falling: 'rain', wind: null } }, 'shows', ['id', SHOW]])
  assert.equal(asked[0].url, 'https://api.weather.gov/points/42.34,-71.02')
})

test('the route: signed out, a wrong id, a show that is not visible, a failed read, a service that is down', async (t) => {
  const answer = async (answers, state, id) => (await withService(t, answers, async () => {
    const response = await ask(id)
    return [response.status, await response.json()]
  }, state))
  for (const [state, id, status] of [[{ user: null, supabase: {} }, SHOW, 401], [{ supabase: client(soon()) }, 'boston', 400], [{ supabase: client(null) }, SHOW, 404], [{ supabase: client(null, { code: 'XX000' }) }, SHOW, 500]]) {
    const { result, asked } = await answer([], state, id)
    assert.equal(result[0], status)
    assert.equal(asked.length, 0, `${status}: nothing leaves the server`)
  }
  const { result } = await answer([new Response(null, { status: 500 })], { supabase: client(soon()) })
  assert.deepEqual(result, [200, { weather: null }])
})

test('the show itself says whether its venue is in a place with forecasts, and nothing more of where that is', async () => {
  globalThis.weatherTest = { demo: false }
  const { readShow } = await import('../../lib/show-read.ts')
  const read = async (venue_link) => {
    const row = { id: SHOW, title: 'Midnight Session', date_time: '2027-06-12T00:00:00Z', city: 'Elsewhere', venue_link }
    const query = new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : name === 'maybeSingle' ? async () => ({ data: row, error: null }) : () => query) })
    const empty = Object.assign(Promise.resolve({ data: [], error: null }), { select: () => empty, in: () => empty, eq: () => empty, order: () => empty })
    const { status, show: found } = await readShow({ from: (table) => (table === 'shows' ? query : empty), rpc: () => empty }, 'u1', SHOW)
    assert.equal(status, 'ok')
    return found
  }
  const boston = { slug: 'hall', time_zone: null, city: 'Boston', region: 'MA', country: 'US' }
  const found = await read(boston)
  assert.equal(found.forecast_place, true)
  assert.doesNotMatch(JSON.stringify(found), /42\.34/)
  for (const venue of [{ ...boston, city: 'Allston' }, { ...boston, city: 'Toronto', region: 'ON', country: 'CA' }, { ...boston, region: null, country: null }, null]) {
    assert.ok(!('forecast_place' in await read(venue)), JSON.stringify(venue))
  }
})
