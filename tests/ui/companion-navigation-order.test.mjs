// The Event Companion entry is the middle tab of five (Home, Shows, Concert or Festival, Music, Profile) while one is on, and the
// navigation is the four permanent tabs otherwise. Rendered with the shared jsdom harness, which registers the TypeScript hooks.
import assert from 'node:assert/strict'
import test from 'node:test'
import { mount, root } from '../helpers/ui/route-harness.mjs'

test('the companion entry is third of five: Home, Shows, Concert, Music, Profile', async () => {
  const { destinationsWith } = await import(new URL('components/AppNavigation.tsx', root).href)
  assert.deepEqual(destinationsWith(null).map((d) => d.label), ['Home', 'Shows', 'Music', 'Profile'])
  const five = destinationsWith({ href: '/shows/night/day', label: 'Concert', kind: 'show' })
  assert.deepEqual(five.map((d) => d.label), ['Home', 'Shows', 'Concert', 'Music', 'Profile'])
  assert.equal(five[2].href, '/shows/night/day')
  const festival = destinationsWith({ href: '/series/fest/festival', label: 'Festival', kind: 'festival' })
  assert.equal(festival[2].label, 'Festival')
})

test('a tab asks for its whole page when the finger lands on it, except Home, whose answer is never kept', async (t) => {
  const { createElement } = await import('react')
  const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
  const member = { id: 'fixture-member', displayName: 'Fixture Member', avatarUrl: null, profileHref: null }
  await mount(t, async () => ({ default: () => createElement(AppNavigation, { member, copyrightYear: 2027 }, createElement('main', { id: 'main-content' })) }), {}, async (view) => {
    globalThis.routeStatesPrefetched = []
    for (const link of view.container.querySelectorAll('nav[aria-label="Primary"] a')) link.dispatchEvent(new view.window.Event('touchstart', { bubbles: true }))
    assert.deepEqual([...new Set(globalThis.routeStatesPrefetched.map(String))], ['/shows,full', '/music,full', '/profile,full'])
  })
})
