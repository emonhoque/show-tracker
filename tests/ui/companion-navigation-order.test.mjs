// The Event Companion entry is the middle tab of five (Home, Shows, Concert or Festival, Music, Profile) while one is on, and the
// navigation is the four permanent tabs otherwise. Rendered with the shared jsdom harness, which registers the TypeScript hooks.
import assert from 'node:assert/strict'
import test from 'node:test'
import { root } from '../helpers/ui/route-harness.mjs'

test('the companion entry is third of five: Home, Shows, Concert, Music, Profile', async () => {
  const { destinationsWith } = await import(new URL('components/AppNavigation.tsx', root).href)
  assert.deepEqual(destinationsWith(null).map((d) => d.label), ['Home', 'Shows', 'Music', 'Profile'])
  const five = destinationsWith({ href: '/shows/night/day', label: 'Concert', kind: 'show' })
  assert.deepEqual(five.map((d) => d.label), ['Home', 'Shows', 'Concert', 'Music', 'Profile'])
  assert.equal(five[2].href, '/shows/night/day')
  const festival = destinationsWith({ href: '/series/fest/festival', label: 'Festival', kind: 'festival' })
  assert.equal(festival[2].label, 'Festival')
})
