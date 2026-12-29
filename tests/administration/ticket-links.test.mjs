// FT-0239: the review of ticket links. What each link shows by itself, that past and cancelled shows miss nothing, that the count in Data
// Management and the list in Show Management come from one review, and that no request is ever made to a ticketing site. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { reviewTicketLinks, daysFromLinkDate, sameLinkKey, ticketLinkNote, TICKET_LINK_REASONS } = await import('../../lib/ticket-link-review.ts')
const { ticketLinkChecks, idsWithFlag } = await import('../../lib/ticket-link-review.server.ts')
const { TICKET_LINK_FLAGS, showDirectoryQuery } = await import('../../lib/admin-directories.ts')
const { TICKET_PROVIDERS } = await import('../../lib/ticket-providers.ts')
const { DIAGNOSTICS, ATTENTION_CLASSES } = await import('../../lib/data-diagnostics.ts')
const { ticketAction } = await import('../../lib/tickets.ts')
const directoryRoute = await import('../../app/api/shows/directory/route.ts')
const dataRoute = await import('../../app/api/admin/data/route.ts')

const NOW = new Date('2026-10-01T12:00:00Z')
let next = 0
const show = (ticket_url, extra = {}) => ({
  id: `f0239000-0000-4000-8000-${String(++next).padStart(12, '0')}`, slug: null, title: `Fixture ${next}`, date_time: '2026-10-12T23:30:00Z', venue: 'Lanternworks', city: 'Boston',
  series_id: null, ticket_url, ticket_provider: null, venues: { time_zone: 'America/New_York' }, recycled_at: null, ...extra,
})
const finding = (row, others = []) => reviewTicketLinks([row, ...others], NOW).get(row.id) ?? null
const reasons = (url, extra) => finding(show(url, extra))?.reasons ?? []

test('a link nobody can open is an issue, for past shows too; the Tickets button agrees', () => {
  for (const [url, why] of [['tickets at the door', 'not_a_link'], ['www.example-hall.com/night', 'not_a_link'], ['ftp://hall.com/x', 'not_a_link'], ['javascript:alert(1)', 'not_a_link'],
    ['https://localhost/x', 'no_site'], ['https://192.168.1.4/x', 'no_site'], ['https://[::1]/x', 'no_site'], ['https://boxoffice/x', 'no_site']]) {
    for (const date_time of ['2026-10-12T23:30:00Z', '2020-10-12T23:30:00Z']) assert.deepEqual(finding(show(url, { date_time })), { flag: 'ticket_broken', reasons: [why] }, url)
    if (why === 'not_a_link') assert.equal(ticketAction({ ticket_url: url }, null), null, `${url} opens nothing`)
  }
  assert.equal(ticketLinkNote({ ticket_url: 'javascript:alert(1)' }, { flag: 'ticket_broken', reasons: ['not_a_link'] }).href, null, 'never offered as a link')
})

test('good links have no finding, whatever the site', () => {
  for (const url of ['https://www.ticketmaster.com/lantern-choir-boston-massachusetts-10-12-2026/event/01006ABC', 'https://link.dice.fm/a1b2c3', 'https://dice.fm/event/abc12-lantern-choir-12th-oct-lanternworks-boston-tickets',
    'https://www.axs.com/events/12345/lantern-choir-tickets', 'https://www.eventbrite.com/e/lantern-choir-tickets-123456', 'https://tickets.lanternworks.com/night?id=9', 'https://lanternworks.com/#oct12', 'https://maxs.com/tickets/12']) {
    assert.equal(finding(show(url)), null, url)
  }
})

test('a link that opens but looks wrong is listed with its reasons', () => {
  const at = (url, extra) => assert.equal(finding(show(url, extra)).flag, 'ticket_check')
  for (const [url, why] of [['https://ticketmaster.com.tickets-now.net/event/1', 'look_alike'], ['https://get-ticketmaster.com/event/1', 'look_alike'], ['https://xn--ticketmster-hmb.com/event/1', 'look_alike'],
    ['https://ticketmaster.com@tickets-now.net/event/1', 'sign_in_in_link'], ['https://www.google.com/url?q=x', 'redirect'], ['https://l.facebook.com/l.php?u=x', 'redirect'],
    ['https://www.axs.com/', 'front_page'], ['https://lanternworks.com', 'front_page'], ['https://dice.fm/tickets', 'account_page'], ['https://www.eventbrite.com/mytickets', 'account_page'],
    ['http://lanternworks.com/night', 'not_secure']]) {
    assert.deepEqual(reasons(url), [why], url)
    at(url)
  }
  assert.deepEqual(reasons('https://dice.fm/event/abc', { ticket_provider: 'axs' }), ['other_provider'])
  assert.deepEqual(reasons('https://dice.fm/event/abc', { ticket_provider: 'dice' }), [])
  assert.deepEqual(reasons('https://lanternworks.com/night', { ticket_provider: 'axs' }), [], 'a venue page that leads on to the provider is normal')
  for (const provider of TICKET_PROVIDERS) assert.equal(finding(show(provider.destination.url)).flag, 'ticket_check', `${provider.name}: its own account or front page is not the page of a show`)
})

test('a link may be out of date when it names another day, or belongs to a show on another day', () => {
  const ticketmaster = (day) => `https://www.ticketmaster.com/lantern-choir-boston-${day}/event/01`
  assert.deepEqual(finding(show(ticketmaster('10-19-2026'))), { flag: 'ticket_old', reasons: ['other_date'] })
  assert.equal(finding(show(ticketmaster('10-11-2026'))), null, 'a show after midnight is sold under the evening before')
  assert.equal(daysFromLinkDate(ticketmaster('13-45-2026'), '2026-10-12'), null, 'no such date')
  assert.equal(daysFromLinkDate('https://hall.com/shows/2026-10-14-choir', '2026-10-12'), 2)
  assert.equal(daysFromLinkDate('https://hall.com/shows/12-10-2026/event/1', '2026-10-12'), null, 'a bare number of another site is not read as a date')
  assert.equal(daysFromLinkDate('https://dice.fm/event/x-1st-jan-hall-tickets', '2026-12-31'), 1, 'a link without a year is read as the nearest one')
  // The day is the one at the venue: 23:30Z on the 12th is the 13th in Tokyo.
  assert.equal(finding(show(ticketmaster('10-14-2026'), { venues: { time_zone: 'Asia/Tokyo' } })), null)

  const link = 'https://hall.com/choir'
  const earlier = show(`${link}/?utm_source=mail`, { date_time: '2026-03-02T23:30:00Z' })
  assert.deepEqual(finding(show(link), [earlier]), { flag: 'ticket_old', reasons: ['other_show'] })
  assert.equal(reviewTicketLinks([show(link), earlier], NOW).has(earlier.id), false, 'the past show is not listed')
  const [friday, saturday] = [show(link, { series_id: 'g' }), show(link, { series_id: 'g', date_time: '2026-10-13T23:30:00Z' })]
  assert.equal(reviewTicketLinks([friday, saturday], NOW).size, 0, 'the days of one group share a page')
  assert.equal(reviewTicketLinks([show(link), show(link)], NOW).size, 0, 'two shows on one day may share a page')
  assert.equal(sameLinkKey('https://www.hall.com/a/?b=2&a=1&fbclid=z'), sameLinkKey('https://hall.com/a?a=1&b=2'))
})

test('a missing link is information about shows still to come: not a past, a cancelled or a postponed one', () => {
  assert.deepEqual(finding(show(null)), { flag: 'ticket_missing', reasons: [] })
  assert.equal(finding(show('  ')).flag, 'ticket_missing')
  assert.equal(finding(show(null, { date_time: '2024-01-01T00:00:00Z' })), null)
  assert.equal(finding(show(null, { lifecycle_status: 'cancelled' })), null)
  assert.equal(finding(show(null, { lifecycle_status: 'postponed' })), null, 'it waits for its date first')
  assert.equal(finding(show('http://hall.com/x', { date_time: '2024-01-01T00:00:00Z' })), null, 'an old link that only looks odd is left alone')
  assert.deepEqual(TICKET_LINK_FLAGS.map((flag) => DIAGNOSTICS[flag].kind), ['issue', 'review', 'review', 'optional'])
  if (ATTENTION_CLASSES) assert.ok(!ATTENTION_CLASSES.includes(DIAGNOSTICS.ticket_missing.kind))
})

test('nothing claims to know what a page says, and nothing is corrected', () => {
  for (const flag of TICKET_LINK_FLAGS) {
    assert.doesNotMatch(`${DIAGNOSTICS[flag].title} ${DIAGNOSTICS[flag].what}`, /sold out|expired|404|not found|offline/i)
    assert.ok(showDirectoryQuery.safeParse({ flag }).success)
  }
  assert.match(DIAGNOSTICS.ticket_check.action, /sign in/)
  assert.ok(Object.values(TICKET_LINK_REASONS).every((text) => text.length < 80))
})

const get = (path) => new NextRequest(`http://localhost${path}`)

test('one review: the count in Data Management is the list in Show Management, and no ticketing site is asked', async (context) => {
  context.mock.method(globalThis, 'fetch', () => assert.fail('no request leaves the server'))
  const soon = new Date(Date.now() + 9 * 86_400_000).toISOString()
  const rows = [show('nonsense', { date_time: '2021-01-01T00:00:00Z' }), show('https://dice.fm/tickets', { date_time: soon }), show(null, { date_time: soon }), show(null, { date_time: soon }), show('https://hall.com/fine', { date_time: soon }), show('nonsense', { recycled_at: '2026-01-01T00:00:00Z' })]
  reset()
  t().tables = { shows: rows }
  t().rpc = (name, args) => ({ data: name === 'admin_data_overview' ? { generated_at: 'now', counts: {}, checks: { shows_without_poster: { count: 1, samples: [] } } }
    : { total: args.p.ids?.length, offset: 0, limit: 25, years: [], shows: rows.filter((row) => args.p.ids?.includes(row.id)).map((row) => ({ id: row.id, title: row.title })) }, error: null })
  const { checks } = await (await dataRoute.GET()).json()
  assert.equal(checks.shows_without_poster.count, 1, 'the database checks stay')
  assert.deepEqual(TICKET_LINK_FLAGS.map((flag) => checks[flag].count), [1, 1, 0, 2])
  for (const flag of TICKET_LINK_FLAGS) {
    const page = await (await directoryRoute.GET(get(`/api/shows/directory?flag=${flag}&q=fixture&limit=25`))).json()
    assert.equal(page.total, checks[flag].count, flag)
    const { p } = t().rpcCalls.at(-1)[1]
    assert.deepEqual({ ...p, ids: p.ids.length }, { q: 'fixture', limit: 25, flag: 'listed', ids: checks[flag].count }, 'the search and the paging stay with the directory')
  }
  const [row] = (await (await directoryRoute.GET(get('/api/shows/directory?flag=ticket_check'))).json()).shows
  assert.deepEqual(row.ticket_link, { reasons: [TICKET_LINK_REASONS.account_page], site: 'dice.fm', href: 'https://dice.fm/tickets' })
  assert.equal((await (await directoryRoute.GET(get('/api/shows/directory'))).json()).shows[0]?.ticket_link, undefined, 'the plain list reads no links')
})

test('links that cannot be read leave the other checks standing; the filter says it failed', async (context) => {
  context.mock.method(console, 'error', () => {})
  reset()
  t().tables = { shows: 'denied' }
  t().rpc = () => ({ data: { generated_at: 'now', counts: {}, checks: { shows_without_poster: { count: 1, samples: [] } } }, error: null })
  const { checks } = await (await dataRoute.GET()).json()
  assert.deepEqual(Object.keys(checks), ['shows_without_poster'], 'no zero is claimed')
  assert.equal((await directoryRoute.GET(get('/api/shows/directory?flag=ticket_old'))).status, 500)
})

test('Data Management gets at most ten examples of each check, the next shows first', () => {
  const shows = Array.from({ length: 14 }, (_, index) => show(null, { date_time: new Date(NOW.getTime() + (index + 1) * 86_400_000).toISOString() }))
  const review = { shows: new Map(shows.map((row) => [row.id, row])), findings: reviewTicketLinks(shows, NOW) }
  const { ticket_missing } = ticketLinkChecks(review)
  assert.equal(ticket_missing.count, 14)
  assert.deepEqual(ticket_missing.samples.map((sample) => sample.id), shows.slice(0, 10).map((row) => row.id))
  assert.equal(idsWithFlag(review, 'ticket_missing').length, 14)
})
