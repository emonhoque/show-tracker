// FT-0368: one way to write a venue's place. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { placeLabel, showPlace } = await import('../../lib/place-label.ts')

// [stored city, region, country, label, what the row is about]
const rows = [
  // United States: city and state.
  ['Boston, MA', 'MA', 'US', 'Boston, MA', 'the state in the text and on the venue'],
  ['Boston', 'MA', 'US', 'Boston, MA', 'the state on the venue only'],
  ['Boston', 'Massachusetts', 'US', 'Boston, MA', 'the state by name'],
  ['Boston, MA', null, 'US', 'Boston, MA', 'the state in the text only'],
  ['Boston MA', null, 'US', 'Boston, MA', 'the state after a space'],
  ['Boston, Massachusetts', 'MA', 'US', 'Boston, MA', 'the state by name in the text'],
  ['Boston, MA, USA', 'MA', 'US', 'Boston, MA', 'the country in the text'],
  ['Boston, MA USA', null, 'US', 'Boston, MA', 'the country after a space'],
  ['boston, ma', 'MA', 'US', 'boston, MA', 'the state in lower case'],
  ['Boston', null, 'US', 'Boston', 'no state anywhere'],
  ['New York', 'New York', 'US', 'New York, NY', 'a city named like its state'],
  ['New York, New York', 'NY', 'US', 'New York, NY', 'a city and state of one name'],
  ['Washington, D.C.', 'DC', 'US', 'Washington, DC', 'a code with periods'],
  ['Washington D.C.', 'DC', 'US', 'Washington, DC', 'a code with periods after a space'],
  ['St. Louis MO', 'MO', 'US', 'St. Louis, MO', 'periods in the name stay'],
  ['San Juan', 'PR', 'US', 'San Juan, PR', 'a region outside the list'],
  // Everywhere else: city and country.
  ['Toronto, ON', 'ON', 'CA', 'Toronto, Canada', 'Canada, the province in the text'],
  ['Toronto ON', null, 'CA', 'Toronto, Canada', 'Canada, the province after a space'],
  ['Toronto', 'ON', 'CA', 'Toronto, Canada', 'Canada, the province on the venue only'],
  ['Toronto, Ontario, Canada', 'Ontario', 'CA', 'Toronto, Canada', 'already ends in the country'],
  ['Toronto, Canada', null, 'CA', 'Toronto, Canada', 'already formatted'],
  ['Montréal, Québec', 'QC', 'CA', 'Montréal, Canada', 'accents'],
  ['Montréal QC', null, 'CA', 'Montréal, Canada', 'accents stay in the name'],
  ['London', null, 'GB', 'London, United Kingdom', 'the United Kingdom'],
  ['London', 'England', 'GB', 'London, United Kingdom', 'the United Kingdom with a region'],
  ['London, UK', null, 'GB', 'London, United Kingdom', 'a short country name'],
  ['London UK', null, 'GB', 'London, United Kingdom', 'a short country name after a space'],
  ['London, England', null, 'GB', 'London, United Kingdom', 'a country alias'],
  ['Berlin, DE', null, 'DE', 'Berlin, Germany', 'a country code that is also a state code'],
  ['Sydney, NSW', null, 'AU', 'Sydney, Australia', 'a region code of another country'],
  ['Perth, WA', 'WA', 'AU', 'Perth, Australia', 'a region code that is also a state code, set on the venue'],
  ['Kensington, London', null, 'GB', 'Kensington, London, United Kingdom', 'a district keeps its city'],
  ['Singapore', null, 'SG', 'Singapore', 'the country is the city'],
  ['Singapore, Singapore', null, 'SG', 'Singapore', 'the country is the city, written twice'],
  // Not known, or the text and the venue disagree: the stored text, untouched.
  ['Boston, MA', null, null, 'Boston, MA', 'no country, a state'],
  ['Toronto, ON', null, null, 'Toronto, ON', 'no country, a province'],
  ['Amsterdam, NL', null, null, 'Amsterdam, NL', 'no country, an ambiguous code'],
  [' London ', null, null, ' London ', 'no country, spacing kept'],
  ['London', 'England', null, 'London', 'a region without a country'],
  ['Tbilisi', null, 'GE', 'Tbilisi, Georgia', 'a country from the full list (DR-482)'],
  ['Somewhere', null, 'XX', 'Somewhere', 'a code that is no country'],
  ['Toronto, ON', 'MA', 'US', 'Toronto, ON', 'the text names another country'],
  ['Boston, MA', null, 'GB', 'Boston, MA', 'the text names a state, the venue is abroad'],
  ['Providence, RI', 'MA', 'US', 'Providence, RI', 'the text names another state'],
  ['TBA', 'MA', 'US', 'TBA', 'a placeholder'],
  ['', 'MA', 'US', '', 'empty'],
  [null, 'MA', 'US', '', 'null'],
  [undefined, null, null, '', 'missing'],
]

for (const [city, region, country, label, about] of rows) {
  test(`${JSON.stringify(city)} · ${region ?? '-'} · ${country ?? '-'} reads ${JSON.stringify(label)} (${about})`, () => {
    assert.equal(placeLabel({ city, region, country }), label)
  })
}

test('writing a label again changes nothing', () => {
  for (const [city, region, country] of rows) {
    const once = placeLabel({ city, region, country })
    assert.equal(placeLabel({ city: once, region, country }), once)
  }
})

test('a show reads the place of its venue record, and its own text without one', () => {
  assert.equal(showPlace({ city: 'Toronto, ON', venue_place: { region: 'ON', country: 'CA' } }), 'Toronto, Canada')
  assert.equal(showPlace({ city: 'Toronto, ON', venue_place: null }), 'Toronto, ON')
  assert.equal(showPlace({ city: 'Toronto, ON' }), 'Toronto, ON')
})

// ---- The surfaces that write a place ----------------------------------------------------------------------------------

const { showToCalendarEvent } = await import('../../lib/calendar.ts')
const { formatShowAsText, formatLineupAsText } = await import('../../lib/show-share.ts')
const { searchGroups } = await import('../../lib/global-search.ts')
const { mapsSearchUrl, placeText } = await import('../../lib/maps.ts')
const { summarizeSeries } = await import('../../lib/series.ts')
const { artworkInput } = await import('../../lib/artwork/input.ts')
const { findSimilarShows } = await import('../../lib/show-similar.ts')

const show = {
  id: '00000000-0000-4000-8000-000000000001', title: 'Northern Lights', date_time: '2027-03-06T01:00:00Z', time_local: '20:00', venue: 'Lake Hall', city: 'Toronto, ON',
  venue_id: 'v1', venue_place: { region: 'ON', country: 'CA' }, show_artists: [{ artist: 'Aurora Test', position: 'Headliner' }], created_at: '2026-12-01T00:00:00Z',
}

test('calendar file, share texts, artwork, series line and duplicate notice write the same place', () => {
  assert.equal(showToCalendarEvent(show).location, 'Lake Hall, Toronto, Canada')
  assert.match(formatShowAsText(show, 'https://example.test'), /^Lake Hall, Toronto, Canada$/m)
  assert.match(formatLineupAsText(show), /· Lake Hall, Toronto, Canada$/m)
  assert.equal(artworkInput(show).city, 'Toronto, Canada')
  assert.equal(summarizeSeries([show]).places, 'Toronto, Canada')
  const [similar] = findSimilarShows({ date: '2027-03-05', title: 'Northern Lights', time: '20:00', venue: 'Lake Hall', city: 'Toronto, ON', venue_id: 'v1', artists: [] }, [show])
  assert.equal(similar.city, 'Toronto, Canada')
})

test('a group counts a city once, however it is written, and a city that is not known yet not at all', () => {
  const at = (city, venue_place) => ({ ...show, city, venue_place })
  const boston = { region: 'MA', country: 'US' }
  assert.equal(summarizeSeries([at('Boston', boston), at('Boston, MA', null), at('boston', boston)]).places, 'Boston, MA')
  assert.equal(summarizeSeries([at('TBA', null), at('Boston', boston)]).places, 'Boston, MA')
  assert.equal(summarizeSeries([at('TBA', null)]).places, 'TBA')
  assert.equal(summarizeSeries([at('Portland', { region: 'OR', country: 'US' }), at('Portland', { region: 'ME', country: 'US' })]).places, '2 cities')
})

test('maps keep the name and the street address first', () => {
  const venue = { name: 'Lake Hall', address: '1 Pier Road', city: 'Toronto, ON', region: 'ON', country: 'CA' }
  assert.equal(placeText(venue), 'Lake Hall, 1 Pier Road, Toronto, Canada')
  assert.equal(new URL(mapsSearchUrl(venue)).searchParams.get('query'), 'Lake Hall, 1 Pier Road, Toronto, Canada')
})

test('search results write the place when it was read, and the stored city otherwise', () => {
  const rows = {
    shows: [{ id: 's1', rank: 1, title: 'Northern Lights', venue: 'Lake Hall', city: 'Toronto, ON', date_time: show.date_time, poster_url: null }],
    venues: [{ id: 'v1', rank: 2, name: 'Lake Hall', city: 'Toronto, ON', show_count: 1 }], artists: [], series: [], members: [],
  }
  const places = new Map([['s1', show.venue_place], ['v1', show.venue_place]])
  const contexts = (groups) => groups.map((group) => group.results[0].context)
  assert.deepEqual(contexts(searchGroups(rows, places)), ['Fri Mar 5, 2027 · Lake Hall, Toronto, Canada', 'Toronto, Canada · 1 show'])
  assert.deepEqual(contexts(searchGroups(rows)), ['Fri Mar 5, 2027 · Lake Hall, Toronto, ON', 'Toronto, ON · 1 show'])
})
