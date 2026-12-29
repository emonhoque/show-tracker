// Who sees the venue guides (FT-0146, DEC-971; set in Access Management since V2.3.6): what a venue carries while they are off, a preview or on, that every read for a member goes
// through that rule, and the Guides view of Venue Management. The database's part is in tests/db/features/venue-guide-database.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const read = (path) => readFileSync(new URL(path, root), 'utf8')
const { readGuideAccess, venueAsShown } = await import('../../lib/venue-guide-access.server.ts')
const { VENUE_GUIDE_COLUMNS } = await import('../../lib/venue-guide.ts')
const PLAIN = { id: 'v1', name: 'Lake Hall', address: '1 Pier Road', city: 'Boston' }
const FULL = { ...PLAIN, ...Object.fromEntries(VENUE_GUIDE_COLUMNS.split(', ').map((column) => [column, 'x'])) }

test('off, a venue has no field of its guide; a preview is marked as one; on, it is the row', () => {
  assert.deepEqual(venueAsShown(FULL, 'off'), PLAIN)
  assert.deepEqual(venueAsShown(FULL, 'preview'), { ...FULL, guide_preview: true })
  assert.deepEqual(venueAsShown(FULL, 'on'), FULL)
})

test('whatever goes wrong while asking counts as off', async () => {
  const asking = (answer) => readGuideAccess({ rpc: async (name) => { assert.equal(name, 'my_features'); return answer() } })
  for (const state of ['on', 'preview', 'off']) assert.equal(await asking(() => ({ data: { venue_guides: state } })), state)
  const wrong = [() => ({ data: { venue_guides: 'on' }, error: { code: 'PGRST202' } }), () => ({ data: { venue_guides: true } }), () => ({ data: { journal: 'on' } }), () => ({ data: 'on' }), () => ({ data: null }), () => { throw new Error('offline') }]
  for (const answer of wrong) assert.equal(await asking(answer), 'off')
})

test('every read that hands a guide to a member asks first; administration does not depend on the switch', () => {
  for (const path of ['app/api/venues/[id]/route.ts', 'lib/companion/read.server.ts']) assert.match(read(path), /readGuideAccess\(supabase\)[\s\S]*venueAsShown\(/, path)
  for (const [path, gate] of [['app/api/venues/[id]/guide/route.ts', /permissionSession\('venues\.manage'\)/], ['app/api/admin/nearby-places/route.ts', /permissionSession\('venues\.manage'\)/], ['app/api/admin/venue-guides/route.ts', /adminSession\(\)/]]) {
    assert.match(read(path), gate, path)
    assert.doesNotMatch(read(path), /readGuideAccess/, path)
  }
})

const COUNTS = { venues: 180, coordinates: 12, ways: 3, door: 1 }

test('the Guides view: who sees the guides, with the way to where it is set, and how complete they are', async (t) => {
  for (const [available, text] of [[{ audience: 'nobody', selected: 2 }, 'Nobody'], [{ audience: 'selected', selected: 2 }, '2 selected members'], [{ audience: 'everyone', selected: 0 }, 'Everyone'], [null, 'Could not be read']]) {
    let missing = 0
    const load = async () => {
      const { VenueGuides } = await import(new URL('components/admin/VenueGuides.tsx', root).href)
      return { default: () => createElement(VenueGuides, { onMissing: () => { missing += 1 } }) }
    }
    await mount(t, load, { '/api/admin/venue-guides': () => json({ available, counts: COUNTS }) }, async (view) => {
      await view.settle()
      assert.match(view.text(), new RegExp(`Available to${text}`))
      assert.equal(view.container.querySelector('[role="switch"]'), null, 'it is changed in one place only')
      assert.equal(view.container.querySelector('a').getAttribute('href'), '/profile/settings/admin/access?feature=venue_guides')
      assert.match(view.text(), /Coordinates12 of 180Transit or parking3 of 180Entry or accessibility1 of 180/)
      await view.click('Venues without coordinates')
      assert.equal(missing, 1)
    })
  }
})
