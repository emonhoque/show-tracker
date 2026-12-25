// The Shows list's filter rules as plain functions (DR-376, FT-0061). The page and hook behaviour, restore on Back and the
// ticket filter in the rendered list are in tests/ui/route-shows-list.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const filters = await import(new URL('../../lib/show-list-filters.ts', import.meta.url).href)

const withTicket = (status) => ({ myTicket: status === undefined ? undefined : { status, providerOverride: null, accessMethod: null, questionResolved: false } })

test('the ticket filter offers exactly the two stored ticket statuses and Unspecified, plus All', () => {
  assert.deepEqual(filters.TICKET_FILTERS.map((filter) => filter.value), ['all', 'secured', 'not_yet', 'none'])
})

test('the ticket filter matches the member\'s own status: All keeps everything, Unspecified is no status or no record', () => {
  const secured = withTicket('secured'), waiting = withTicket('not_yet'), blank = withTicket(null), missing = withTicket(undefined)
  const keeps = (filter) => [secured, waiting, blank, missing].map((show) => filters.matchesTicketFilter(show, filter))
  assert.deepEqual(keeps('all'), [true, true, true, true])
  assert.deepEqual(keeps('secured'), [true, false, false, false])
  assert.deepEqual(keeps('not_yet'), [false, true, false, false])
  assert.deepEqual(keeps('none'), [false, false, true, true])
})

test('a ticket filter read back from storage is used only when it is a known value', () => {
  for (const value of ['all', 'secured', 'not_yet', 'none']) assert.equal(filters.parseTicketFilter(value), value)
  for (const value of [undefined, null, '', 'SECURED', 'purchased', 7, {}]) assert.equal(filters.parseTicketFilter(value), 'all')
})

test('the RSVP filter keeps all, one status, or the shows with no response', () => {
  const shows = [{ myStatus: 'going' }, { myStatus: 'maybe' }, { myStatus: null }, {}]
  const keeps = (filter) => shows.map((show) => filters.matchesMyRsvp(show, filter))
  assert.deepEqual(keeps('all'), [true, true, true, true])
  assert.deepEqual(keeps('going'), [true, false, false, false])
  assert.deepEqual(keeps('none'), [false, false, true, true])
})

test('status chips: All excludes the others, statuses add up, and clearing the last one returns to All', () => {
  const { toggleStatusFilter } = filters
  const all = new Set(['all'])
  assert.deepEqual([...toggleStatusFilter(all, 'going')], ['going'])
  assert.deepEqual([...toggleStatusFilter(new Set(['going']), 'maybe')], ['going', 'maybe'])
  assert.deepEqual([...toggleStatusFilter(new Set(['going', 'maybe']), 'going')], ['maybe'])
  assert.deepEqual([...toggleStatusFilter(new Set(['going']), 'going')], ['all'])
  assert.deepEqual([...toggleStatusFilter(new Set(['going', 'maybe']), 'all')], ['all'])
  const before = new Set(['going'])
  toggleStatusFilter(before, 'maybe')
  assert.deepEqual([...before], ['going'], 'the previous set is not changed')
})

test('people chips: choosing adds or removes one, and null clears them', () => {
  const { togglePersonFilter } = filters
  assert.deepEqual([...togglePersonFilter(new Set(), 'a')], ['a'])
  assert.deepEqual([...togglePersonFilter(new Set(['a']), 'b')], ['a', 'b'])
  assert.deepEqual([...togglePersonFilter(new Set(['a', 'b']), 'a')], ['b'])
  assert.deepEqual([...togglePersonFilter(new Set(['a', 'b']), null)], [])
})

test('search ignores case and accents and looks at title, city, venue and billed artists', () => {
  const show = (extra) => ({ title: 'T', city: 'C', venue: 'V', ...extra })
  const shows = [show({ title: 'Éclair' }), show({ city: 'Montréal' }), show({ venue: 'Café' }), show({ show_artists: [{ artist: 'Tiësto' }] }), show({})]
  assert.equal(filters.filterBySearch(shows, 'eclair').length, 1)
  assert.equal(filters.filterBySearch(shows, 'MONTREAL').length, 1)
  assert.equal(filters.filterBySearch(shows, 'cafe').length, 1)
  assert.equal(filters.filterBySearch(shows, 'tiesto').length, 1)
  assert.equal(filters.filterBySearch(shows, '  ').length, 5)
})

test('past pages are asked for in as few requests as the route allows, exactly and without overlap', () => {
  assert.equal(filters.PAST_PAGE, 20)
  assert.deepEqual(filters.pastRequests(0, 1), [{ page: 1, limit: 20 }], 'a first visit')
  assert.deepEqual(filters.pastRequests(3, 4), [{ page: 4, limit: 20 }], 'the next page')
  assert.deepEqual(filters.pastRequests(0, 5), [{ page: 1, limit: 100 }], 'a return to five pages is one request')
  assert.deepEqual(filters.pastRequests(2, 2), [], 'nothing to load')
  for (let loaded = 0; loaded <= 12; loaded++) for (let through = loaded + 1; through <= filters.MAX_RESTORED_PAST / filters.PAST_PAGE; through++) {
    let offset = loaded * 20
    const requests = filters.pastRequests(loaded, through)
    for (const { page, limit } of requests) {
      assert.ok(limit <= 100 && limit >= 20, `limit ${limit}`)
      assert.equal((page - 1) * limit, offset, `${loaded} to ${through}: no gap and no overlap`)
      offset += limit
    }
    assert.equal(offset, through * 20)
    assert.ok(requests.length <= Math.ceil((through - loaded) / 4) + 3, 'few requests')
  }
})
