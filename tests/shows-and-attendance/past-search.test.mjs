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
const { matchingPastShowIds } = await import(new URL('lib/past-shows.server.ts', root).href)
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
const ask = (shows, options, mine) => matchingPastShowIds(fake(shows, mine), 'me', { search: '', rsvp: 'all', sort: 'latest', now: 'now', ...options })

test('the rule: accent- and case-insensitive, in the title, venue, city or an artist', () => {
  const q = normalizeSearchText
  assert.equal(matchesShowSearch(SHOWS[0], q('bjork')), true, 'an accented artist is found without the accent')
  assert.equal(matchesShowSearch(SHOWS[1], q('CAFE')), true, 'the venue, case and accent aside')
  assert.equal(matchesShowSearch(SHOWS[1], q('providence')), true, 'the city')
  assert.equal(matchesShowSearch(SHOWS[2], q('quiet harbour')), true, 'a billed artist, any position in the lineup')
  assert.equal(matchesShowSearch(SHOWS[0], q('quiet')), false)
  assert.equal(matchesShowSearch(SHOWS[0], ''), true, 'no query matches everything')
})

test('a search reaches every past show before paging, in the list order', async () => {
  assert.deepEqual(await ask(SHOWS, {}), ['s1', 's2', 's3'], 'no search: all of them, in the order read')
  assert.deepEqual(await ask(SHOWS, { search: 'harbo' }), ['s2', 's3'], 'the title of one and an artist of another')
  assert.deepEqual(await ask(SHOWS, { search: '  nothing here ' }), [])
  // A long history: more rows than one read returns still all count.
  const many = Array.from({ length: 1234 }, (_, i) => show(`m${i}`, i === 1200 ? 'Needle Night' : `Show ${i}`))
  assert.deepEqual(await ask(many, { search: 'needle' }), ['m1200'], 'a match far beyond the first pages is found')
})

test('the answer filter narrows by the member\'s own RSVP, and "none" is no answer', async () => {
  const mine = [{ id: 'r1', show_id: 's1', status: 'going' }, { id: 'r2', show_id: 's2', status: 'maybe' }]
  assert.deepEqual(await ask(SHOWS, { rsvp: 'going' }, mine), ['s1'])
  assert.deepEqual(await ask(SHOWS, { rsvp: 'none' }, mine), ['s3'])
  assert.deepEqual(await ask(SHOWS, { rsvp: 'going', search: 'spring' }, mine), ['s1'], 'both together')
  assert.deepEqual(await ask(SHOWS, { rsvp: 'not_going' }, mine), [])
  // A cancelled show stays in the list, but nobody went and nobody is asked whether they did (FT-0293).
  const cancelled = SHOWS.map((show) => ({ ...show, lifecycle_status: 'cancelled' }))
  assert.deepEqual(await ask(cancelled, {}, mine), ['s1', 's2', 's3'])
  assert.deepEqual(await ask(cancelled, { rsvp: 'maybe' }, mine), ['s2'])
  for (const rsvp of ['going', 'none']) assert.deepEqual(await ask(cancelled, { rsvp }, mine), [], rsvp)
})

// WS-P (MIG-098): one database call answers the page and the total; a database without the function is read the previous way.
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

test('a database without the function is read the previous way, and any other error is raised', async () => {
  const absent = { ...fake(SHOWS), rpc: () => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'not found' } }) }
  assert.deepEqual(await page(absent), { ids: ['s2', 's3'], total: 2 }, 'every match read, the page cut here')
  assert.deepEqual(await page(absent, { offset: 1, limit: 1 }), { ids: ['s3'], total: 2 })
  const broken = { ...fake(SHOWS), rpc: () => Promise.resolve({ data: null, error: { code: 'XX000', message: 'boom' } }) }
  await assert.rejects(() => page(broken), /boom|XX000|\[object Object\]/)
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

test('the months follow the answer filter and the search, through the database function or without it', async () => {
  assert.deepEqual(await months({ rsvp: 'going' }), [{ month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 1, mine: 1 }])
  assert.deepEqual(await months({ rsvp: 'none' }), [{ month: '2025-10', shows: 1, mine: 0 }])
  const off = DATED.map((row) => ({ ...row, lifecycle_status: 'cancelled' }))
  assert.deepEqual(await months({}, fake(off)), [{ month: '2025-10', shows: 0, mine: 0, cancelled: 1 }, { month: '2025-11', shows: 0, mine: 0, cancelled: 1 }, { month: '2026-04', shows: 0, mine: 0, cancelled: 2 }], 'listed and counted apart (FT-0293), never "you went"')
  for (const rsvp of ['going', 'none']) assert.deepEqual(await months({ rsvp }, fake(off)), [], rsvp)
  const found = { ...fake(DATED), rpc: (_name, args) => Promise.resolve({ data: [{ id: 's2', total: 2 }, { id: 's3', total: 2 }].slice(args.p_offset, args.p_offset + 1), error: null }) }
  assert.deepEqual(await months({ search: 'harbor' }, found), [{ month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 1, mine: 0 }], 'every page of matches')
  const absent = { ...fake(DATED), rpc: () => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'not found' } }) }
  assert.deepEqual(await months({ search: 'harbor' }, absent), [{ month: '2025-11', shows: 1, mine: 1 }, { month: '2026-04', shows: 1, mine: 0 }])
})
