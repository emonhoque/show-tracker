// FT-0345: the Past tab is searched on the server across the whole past history before it is paged. The rule is the page's own
// (accent- and case-insensitive text in the title, venue, city or a billed artist); the answer filter narrows by the member's own
// RSVP. A fake client stands in for the database: the test covers the matching, the order, the paging boundary and the answer filter.
// All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve(specifier, context, next) { const stubbed = stubResolution({ 'server-only': '' }, specifier); return stubbed ?? next(specifier, context) } })
const root = new URL('../../', import.meta.url)
const { matchesShowSearch } = await import(new URL('lib/show-list-filters.ts', root).href)
const { normalizeSearchText } = await import(new URL('lib/search.ts', root).href)

const show = (id, title, extra = {}) => ({ id, title, venue: 'Hall', city: 'Boston', show_artists: [], ...extra })
const SHOWS = [
  show('s1', 'Spring Fling', { show_artists: [{ artist: 'Björk' }] }),
  show('s2', 'Harbor Nights', { venue: 'Café Royal', city: 'Providence' }),
  show('s3', 'Old Town Show', { show_artists: [{ artist: 'Lantern Choir' }, { artist: 'Quiet Harbour' }] }),
]

function fake(shows, mine = []) {
  const query = (rows, count = rows.length) => {
    const chain = { select: () => chain, lt: () => chain, eq: () => chain, or: (rule) => { assert.equal(rule, 'lifecycle_status.is.null,lifecycle_status.neq.postponed', 'a postponed show has not passed'); return chain }, order: () => chain, range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, count }) }
    return chain
  }
  return { from: (table) => (table === 'shows' ? query(shows) : query(mine)) }
}

test('the rule: accent- and case-insensitive, in the title, venue, city or an artist', () => {
  const q = normalizeSearchText
  assert.equal(matchesShowSearch(SHOWS[0], q('bjork')), true, 'an accented artist is found without the accent')
  assert.equal(matchesShowSearch(SHOWS[1], q('CAFE')), true, 'the venue, case and accent aside')
  assert.equal(matchesShowSearch(SHOWS[1], q('providence')), true, 'the city')
  assert.equal(matchesShowSearch(SHOWS[2], q('quiet harbour')), true, 'a billed artist, any position in the lineup')
  assert.equal(matchesShowSearch(SHOWS[0], q('quiet')), false)
  assert.equal(matchesShowSearch(SHOWS[0], ''), true, 'no query matches everything')
})

const { pastShowPage } = await import(new URL('lib/past-shows.server.ts', root).href)
const withFunction = (rows, error = null) => ({ ...fake(SHOWS), calls: [], rpc(name, args) { this.calls.push([name, args]); return Promise.resolve(error ? { data: null, error } : { data: rows(args), error: null }) } })
const page = (client, over = {}) => pastShowPage(client, 'me', { search: 'harbo', rsvp: 'all', sort: 'latest', now: 'now', offset: 0, limit: 20, ...over })

test('the database function answers the page and the total in one call, with the route\'s own arguments', async () => {
  const client = withFunction(() => [{ id: 's2', total: '2' }, { id: 's3', total: '2' }])
  assert.deepEqual(await page(client), { ids: ['s2', 's3'], total: 2 })
  assert.equal(client.calls.length, 1)
  assert.deepEqual(client.calls[0], ['search_past_show_ids', { p_search: 'harbo', p_rsvp: 'all', p_sort: 'latest', p_now: 'now', p_offset: 0, p_limit: 20 }])
})

test('a page past the end is empty and still reports the total; no match is a total of zero', async () => {
  const past = withFunction((args) => (args.p_offset === 0 ? [{ id: 's2', total: 2 }] : []))
  assert.deepEqual(await page(past, { offset: 40 }), { ids: [], total: 2 })
  assert.deepEqual(await page(withFunction(() => []), { search: 'nothing' }), { ids: [], total: 0 })
})

test('a failure of the database function is raised', async () => {
  for (const code of ['PGRST202', 'XX000']) await assert.rejects(() => page(withFunction(() => [], { code, message: 'boom' })))
})

test('an ongoing match disappears before calculating filtered Past offsets and totals in both orders', async () => {
  const timing = {
    recent: new Map([['ongoing', '2027-01-01T22:00:00Z'], ['ended', '2027-01-01T21:00:00Z']]),
    ongoing: new Map([['ongoing', '2027-01-02T01:00:00Z']]),
  }
  const options = { search: 'show', rsvp: 'going', now: '2027-01-02T00:00:00Z', limit: 2 }
  const client = withFunction(({ p_sort, p_offset, p_limit }) => {
    const ids = p_sort === 'latest' ? ['ongoing', 'ended', 'yesterday', 'old'] : ['old', 'yesterday', 'ended', 'ongoing']
    return ids.slice(p_offset, p_offset + p_limit).map((id) => ({ id, total: ids.length }))
  })
  assert.deepEqual(await pastShowPage(client, 'me', { ...options, sort: 'latest', offset: 0 }, timing), { ids: ['ended', 'yesterday'], total: 3 })
  assert.deepEqual(await pastShowPage(client, 'me', { ...options, sort: 'soonest', offset: 1 }, timing), { ids: ['yesterday', 'ended'], total: 3 })
})

// V2.2: what every month of the Past list holds, for the same search and answer filter.
const { pastShowMonths } = await import(new URL('lib/past-shows.server.ts', root).href)
const dated = (id, title, date_time, status, zone = null) => ({ ...show(id, title), date_time, venue_zone: zone && { time_zone: zone }, rsvps: status ? [{ status }] : [] })
const DATED = [
  dated('s1', 'Spring Fling', '2026-04-10T00:00:00Z', 'going'), dated('s2', 'Harbor Nights', '2026-04-20T00:00:00Z', 'maybe'),
  dated('s3', 'Harbor Again', '2025-11-20T01:00:00Z', 'going'), dated('s4', 'Late in London', '2025-10-31T23:30:00Z', null, 'Europe/London'),
]
const months = (options, client = fake(DATED)) => pastShowMonths(client, 'me', { search: '', rsvp: 'all', now: 'now', ...options })

test('the months of the whole past list, counted once each, with the shows the member went to', async () => {
  assert.deepEqual(await months({}), [{ month: '2025-10', shows: 1, mine: 0 }, { month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 2, mine: 1 }])
  const long = Array.from({ length: 1234 }, (_, i) => dated(`m${i}`, 'x', i < 1000 ? '2024-03-05T01:00:00Z' : '2024-04-05T01:00:00Z', i % 2 ? 'going' : null))
  assert.deepEqual(await months({}, fake(long)), [{ month: '2024-03', shows: 1000, mine: 500 }, { month: '2024-04', shows: 234, mine: 117 }], 'beyond one read')
})

test('the months follow the answer filter and the search, through the database function', async () => {
  assert.deepEqual(await months({ rsvp: 'going' }), [{ month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 1, mine: 1 }])
  assert.deepEqual(await months({ rsvp: 'none' }), [{ month: '2025-10', shows: 1, mine: 0 }])
  const off = DATED.map((row) => ({ ...row, lifecycle_status: 'cancelled' }))
  assert.deepEqual(await months({}, fake(off)), [{ month: '2025-10', shows: 0, mine: 0, cancelled: 1 }, { month: '2025-11', shows: 0, mine: 0, cancelled: 1 }, { month: '2026-04', shows: 0, mine: 0, cancelled: 2 }], 'listed and counted apart (FT-0293), never "you went"')
  for (const rsvp of ['going', 'none']) assert.deepEqual(await months({ rsvp }, fake(off)), [], rsvp)
  const found = { ...fake(DATED), rpc: (_name, args) => Promise.resolve({ data: [{ id: 's2', total: 2 }, { id: 's3', total: 2 }].slice(args.p_offset, args.p_offset + 1), error: null }) }
  assert.deepEqual(await months({ search: 'harbor' }, found), [{ month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 1, mine: 0 }], 'every page of matches')
})
