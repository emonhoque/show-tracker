// The switch of the venue guides (FT-0146, DEC-971): what a venue carries while they are off, a preview or on, that every read for a member goes
// through that rule, and the Guides view of Venue Management. The database's part is in tests/db/features/venue-guide-database.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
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
  const asking = (answer) => readGuideAccess({ rpc: async () => answer() })
  assert.deepEqual([await asking(() => ({ data: 'on' })), await asking(() => ({ data: 'preview' })), await asking(() => ({ data: 'off' }))], ['on', 'preview', 'off'])
  assert.deepEqual([await asking(() => ({ data: 'on', error: { code: 'PGRST202' } })), await asking(() => ({ data: true })), await asking(() => { throw new Error('offline') })], ['off', 'off', 'off'])
})

test('every read that hands a guide to a member asks first; administration does not depend on the switch', () => {
  for (const path of ['app/api/venues/[id]/route.ts', 'lib/companion/read.server.ts']) assert.match(read(path), /readGuideAccess\(supabase\)[\s\S]*venueAsShown\(/, path)
  for (const path of ['app/api/venues/[id]/guide/route.ts', 'app/api/admin/nearby-places/route.ts', 'app/api/admin/venue-guides/route.ts']) {
    assert.match(read(path), /adminSession\(\)/, path)
    assert.doesNotMatch(read(path), /readGuideAccess/, path)
  }
})

async function guides(t, status, patch, run) {
  globalThis.routeStatesToasts = []
  let missing = 0
  const load = async () => {
    const { VenueGuides } = await import(new URL('components/admin/VenueGuides.tsx', root).href)
    return { default: () => createElement(VenueGuides, { onMissing: () => { missing += 1 } }) }
  }
  await mount(t, load, { '/api/admin/venue-guides': (init) => (init?.method === 'PATCH' ? patch(JSON.parse(init.body)) : status()) }, async (view) => {
    await view.settle()
    const toggle = (label) => [...view.container.querySelectorAll('[role="switch"]')].find((node) => view.window.document.getElementById(node.getAttribute('aria-labelledby')).textContent === label)
    await run({ ...view, toggle, missing: () => missing, press: async (label) => { await act(async () => toggle(label).click()); await view.settle() } })
  })
}
const COUNTS = { venues: 180, coordinates: 12, ways: 3, door: 1 }

test('the Guides view: a preview for this administrator, the switch for everyone, and how complete the guides are', async (t) => {
  const sent = []
  await guides(t, () => json({ enabled: false, preview: false, counts: COUNTS }), (body) => { sent.push(body); return json(body) }, async (view) => {
    assert.match(view.text(), /Off\. Guides are hidden from members and stay saved\./)
    assert.match(view.text(), /Coordinates12 of 180Transit or parking3 of 180Entry or accessibility1 of 180/)
    await view.press('Preview for me')
    assert.equal(view.toggle('Preview for me').getAttribute('aria-checked'), 'true')
    await view.press('Show to members')
    assert.deepEqual(sent, [{ preview: true }, { enabled: true }])
    assert.equal(view.toggle('Preview for me'), undefined, 'there is nothing to preview once everyone sees them')
    await act(async () => [...view.container.querySelectorAll('button')].find((node) => node.textContent === 'Venues without coordinates').click())
    assert.equal(view.missing(), 1)
  })
})

test('a refused change goes back and says why; a setting that cannot be read is not shown as off', async (t) => {
  await guides(t, () => json({ enabled: false, preview: false, counts: COUNTS }), () => json({ error: 'Only administrators can change this.' }, 403), async (view) => {
    await view.press('Show to members')
    assert.equal(view.toggle('Show to members').getAttribute('aria-checked'), 'false')
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Only administrators/)
  })
  await guides(t, () => json({ enabled: null, preview: false, counts: COUNTS }), () => json({}), async (view) => {
    assert.match(view.text(), /could not be read/)
    assert.equal(view.container.querySelector('[role="switch"]'), null)
  })
})
