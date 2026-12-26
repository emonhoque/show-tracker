// P9-27 (Phase 9 Bundle 6 performance pass): pages request their data alongside the signed-in member's profile instead of after
// it, and the Shows page requests its two lists together and shows each tab as soon as its own list has arrived.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, pending, mount, page, none, upcomingFixture } from '../helpers/ui/route-harness.mjs'

const dataRoutes = {
  'app/shows/ShowsPage.tsx': ['/api/shows/upcoming', '/api/shows/past'],
  'app/profile/ProfilePage.tsx': ['/api/my-shows'],
  'app/profile/spending/SpendingPage.tsx': ['/api/costs/shows'], // the lists and the spending summary come in one answer (include=summary)
  'app/profile/recap/RecapPage.tsx': ['/api/recap', '/api/costs/summary', '/api/badges'],
  'app/profile/badges/BadgesPage.tsx': ['/api/badges'],
  'app/profile/merch/MerchPage.tsx': ['/api/merch', '/api/merch/stats'],
}

test('pages request their data while the profile is still loading, not after it (P9-27)', async (t) => {
  for (const [path, routes] of Object.entries(dataRoutes)) {
    const stubs = Object.fromEntries([['/api/profile', pending], ...routes.map((route) => [route, pending])])
    await mount(t, page(path), stubs, async (view) => {
      for (const route of routes) {
        assert.ok(view.requests.includes(route), `${path} requested ${route} before the profile answered: ${view.requests.join()}`)
      }
    })
  }
})

test('Shows: both lists are requested together, and the upcoming tab renders while past shows are still loading (P9-27)', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([upcomingFixture[0]]), '/api/shows/past': pending }, async (view) => {
    assert.ok(view.requests.includes('/api/shows/past'), 'past shows were requested without waiting for upcoming')
    assert.ok(!view.has('[aria-label="Loading shows"]'), 'the upcoming list is not held back by past shows')
    assert.match(view.text(), /1 upcoming show(?!s)/)
  })
})

test('Shows: the page shell renders at once and the cards wait for the profile, which decides their administrator controls (P9-27)', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/profile': pending, '/api/shows/upcoming': json([upcomingFixture[0]]), '/api/shows/past': json(none) }, async (view) => {
    assert.ok(view.has('[aria-label="Loading shows"]'), 'cards are skeletons until the profile has answered')
    assert.ok(view.container.querySelector('h1')?.textContent.includes('Shows'), 'the page title is shown, not a full-page spinner')
    assert.doesNotMatch(view.text(), /Loading…/)
  })
})

test('Shows: a list answering 401 is a sign-in redirect, not an error panel (P9-27)', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/profile': pending, '/api/shows/upcoming': json({ error: 'Unauthorized' }, 401), '/api/shows/past': pending }, async (view) => {
    assert.doesNotMatch(view.text(), /Could not load shows/)
  })
})
