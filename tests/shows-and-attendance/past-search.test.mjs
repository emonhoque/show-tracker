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
    const chain = { select: () => chain, lt: () => chain, eq: () => chain, order: () => chain, range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, count }) }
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
})
