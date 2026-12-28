// Which API answers may stay on the member's device (lib/kept/policy.ts): an allowlist by address, and what is taken out of a text first.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { keptPolicy, keptText, KEPT_MAX_AGE_MS } = await import('../../lib/kept/policy.ts')
const { pastListUrl, UPCOMING_LIST_URL } = await import('../../lib/show-list-filters.ts')
const { catalogPageUrl } = await import('../../lib/release-catalog.ts')
const { recapUrl, spendingUrl, RECAP_BADGES_URL } = await import('../../lib/recap-urls.ts')
const { profileOverviewUrl } = await import('../../lib/profile-overview.ts')
const { monthListUrl } = await import('../../lib/show-calendar.ts')
const { yearHistoryUrl } = await import('../../lib/costs.ts')
const { myShowsUrl } = await import('../../lib/my-shows.ts')
const ID = '27500000-0000-4000-8000-0000000000a1'
const DAY = 86_400_000

test('the pages a member returns to are kept, each for its own time since it was last used', () => {
  for (const [url, group, days] of [
    [UPCOMING_LIST_URL, 'lists', 30], [pastListUrl(), 'lists', 30], [pastListUrl({ page: 2, limit: 40, sort: 'soonest', rsvp: 'not_going' }), 'lists', 30],
    [monthListUrl('2027-06'), 'lists', 30], [myShowsUrl(2027), 'lists', 30], [myShowsUrl('all'), 'lists', 30], [`/api/shows/${ID}`, 'show', 7], ['/api/shows/bass-night-2027', 'show', 7],
    [`/api/series/${ID}`, 'series', 30], [`/api/artists/${ID}`, 'artist', 30], [`/api/venues/${ID}?view=page`, 'venue', 30],
    [catalogPageUrl({ days: 90, weeks: 0 }), 'music', 7], [catalogPageUrl({ days: 0, weeks: 4 }, 2), 'music', 7],
    ['/api/badges', 'badges', 30], [RECAP_BADGES_URL, 'badges', 30], ['/api/goals', 'goals', 30], ['/api/bucket-list', 'bucket-list', 30],
    [recapUrl(2027), 'recap', 30], [recapUrl('all'), 'recap', 30], [profileOverviewUrl(true), 'profile', 30], [profileOverviewUrl(false), 'profile', 30],
  ]) assert.deepEqual(keptPolicy(url), { keepMs: days * DAY, group }, url)
  assert.equal(KEPT_MAX_AGE_MS, 30 * DAY, 'whatever its use, an answer the server gave a month ago is not shown')
})

test('money, tickets, live schedules, other members, searches, administration and accounts never are', () => {
  for (const url of [
    spendingUrl(2027), yearHistoryUrl('all'), '/api/costs/summary', `/api/shows/${ID}/costs`, `/api/series/${ID}/costs`, '/api/profile/expense-visibility',
    '/api/merch', '/api/merch/stats', `/api/shows/${ID}/ticket`, `/api/shows/${ID}/presales`, `/api/shows/${ID}/companion`, '/api/companion',
    `/api/series/${ID}/festival`, '/api/companion/checklist', `/api/shows/${ID}/attendance`, '/api/show-import/admin/package', '/api/profile/export', `/api/members/${ID}/shows`, `/api/members/${ID}/badges`,
    '/api/profile', '/api/profile/preferences', '/api/notifications', '/api/notifications/preferences', '/api/search?q=bass', pastListUrl({ search: 'bass' }),
    '/api/calendar/subscription', '/api/calendar/feed', `/api/calendar/export/${ID}`, '/api/offline/snapshot', '/api/admin/data', '/api/invitations/admin',
    '/api/legacy-identities/admin', '/api/audit/admin', '/api/badges/admin', '/api/shows/directory', '/api/shows/recycling', '/api/shows/similar', '/api/artists/directory',
    '/api/artists/identities', '/api/artists/identity-decisions', '/api/artists/search', '/api/venues/directory', '/api/series/directory', '/api/image-proxy?url=x',
  ]) assert.equal(keptPolicy(url), null, url)
})

test('an address that is not exactly one of these is not kept: another parameter, another site, a longer path', () => {
  for (const url of ['/api/goals?x=1', '/api/recap?year=2027&member=1', '/api/recap?year=20277', `/api/shows/${ID}?v=1`, '/api/badges?acknowledge=true', '//evil.example/api/goals',
    'https://evil.example/api/goals', '/api/goals/', '/api/goals#x', '/api/goals?a?b', '/api/shows/..%2fcosts', '/api/shows/', '/profile', '', `/api/shows/${'a'.repeat(400)}`]) {
    assert.equal(keptPolicy(url), null, url)
  }
})

test('no route of one name under shows, artists, venues or groups is taken for a page of that name', () => {
  for (const area of ['shows', 'artists', 'venues', 'series']) {
    const names = readdirSync(new URL(`../../app/api/${area}/`, import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('[')).map((entry) => entry.name)
    for (const name of names) if (!['upcoming', 'past', 'month'].includes(name)) assert.equal(keptPolicy(`/api/${area}/${name}`), null, `${area}/${name}`)
  }
})

test('a private album link, waiting reveals and the merchandise, spending, Journal and Studio lines are left out of what is stored', () => {
  const answer = { shows: [{ title: 'A "google_photos_url":"x" night', google_photos_url: 'https://photos.example/a"b\\c', venue: 'The Hall' }, { google_photos_url: null }], newIds: ['a', 'b'],
    sections: { merch: { items: 2, image: 'https://x.example/shirt.png' }, spending: { shows: 4, festivals: 1 }, journal: { cards: 12 }, studio: { stubs: 3, festivals: 1 }, badges: { total: 3 } } }
  assert.deepEqual(JSON.parse(keptText(JSON.stringify(answer))), { shows: [{ ...answer.shows[0], google_photos_url: null }, answer.shows[1]], newIds: [], sections: { merch: null, spending: null, journal: null, studio: null, badges: { total: 3 } } })
  const plain = JSON.stringify([{ id: 's1', title: 'Bass Night' }])
  assert.equal(keptText(plain), plain)
})

test('an answer that carries money, an email address or a credential is not stored, whatever its address', () => {
  for (const field of ['amount_minor', 'total_cents', 'costs', 'price', 'email', 'token', 'barcode']) assert.equal(keptText(JSON.stringify({ shows: [{ [field]: 1 }] })), null, field)
  assert.notEqual(keptText(JSON.stringify({ title: 'My "email": the tour' })), null, 'a word in a text is not a field')
})

test('the store sends nothing and uses no other storage of the browser', () => {
  assert.doesNotMatch(readFileSync(new URL('../../lib/kept/store.ts', import.meta.url), 'utf8'), /fetch\(|localStorage|document\.cookie/)
})
