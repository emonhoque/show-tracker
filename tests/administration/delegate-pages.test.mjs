// V2.3.6 (FT-0408): what the pages of an area draw for somebody who holds its permission without being a full administrator. The controls are only an offer:
// the routes and the database ask again (delegated-routes.test.mjs, tests/db/features/admin-permissions-database.mjs). jsdom, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { adminPage, adminProfile, json, mount } from '../helpers/ui/route-harness.mjs'

const as = (...permissions) => json({ ...adminProfile, is_admin: false, permissions })
const FULL = json(adminProfile)
const openMenu = async (view, label) => {
  const trigger = view.container.querySelector(`[aria-label^="${label}"]`)
  await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  await view.settle()
  return [...view.window.document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
}

const VENUES = [['v1', 'Harbor Hall', 2], ['v2', 'Never Used', 0]].map(([id, name, show_count]) => ({
  id, slug: null, name, city: 'Lakeport', address: '1 Pier Road', image_url: null, created_at: null, region: 'MA', country: 'US',
  show_count, upcoming_count: 0, past_count: show_count, last_show: null, aliases: [], possible_duplicate: false,
}))
const venuePage = async (t, profile, query, run) => mount(t, async () => {
  const loaded = await adminPage('components/admin/VenueManagement.tsx')()
  window.history.replaceState(null, '', `/profile/settings/admin/venues${query}`)
  return loaded
}, { '/api/profile': profile, '/api/venues/directory': () => json({ total: 2, offset: 0, limit: 25, venues: VENUES }) }, run)
const views = (view) => [...view.window.document.querySelectorAll('[aria-label="Venue view"] label')].map((node) => node.textContent.trim())

test('Venue Management: managing offers no merge, no delete, no held badges and no guides switch', async (t) => {
  await venuePage(t, as('venues.manage'), '?view=guides', async (view) => {
    await view.until(() => view.text().includes('Harbor Hall'))
    assert.ok(views(view).includes('Stamps') && !views(view).includes('Guides'), 'and the address of that view opens the list')
    assert.deepEqual(await openMenu(view, 'More actions for Never Used'), ['Open venue page', 'Edit venue', 'Getting there', 'Other names'])
    assert.ok(!view.requests.some((path) => /held-badges|venue-guides/.test(path)), 'and nothing it may not read is asked for')
  })
})
test('Venue Management: with the stronger permission merging and deleting are there', async (t) => {
  await venuePage(t, as('venues.manage', 'venues.merge'), '', async (view) => {
    await view.until(() => view.text().includes('Harbor Hall'))
    assert.deepEqual(await openMenu(view, 'More actions for Never Used'), ['Open venue page', 'Edit venue', 'Getting there', 'Other names', 'Merge into another venue', 'Delete venue'])
  })
})
test('Venue Management: a full administrator has everything as before', async (t) => {
  await venuePage(t, FULL, '', async (view) => {
    await view.until(() => view.text().includes('Harbor Hall'))
    assert.ok(views(view).includes('Guides') && view.requests.includes('/api/venues/held-badges'))
    assert.deepEqual(await openMenu(view, 'More actions for Harbor Hall'), ['Open venue page', 'View its shows', 'Edit venue', 'Getting there', 'Other names', 'Merge into another venue', 'Used by shows: merge instead of deleting'])
  })
})

test('the venue form: managing gives region, country and stamp, never the time zone', async (t) => {
  for (const [props, expected] of [[{}, []], [{ mayManage: true }, ['region', 'country', 'stamp']], [{ mayManage: true, canSetTimeZone: true }, ['time_zone', 'region', 'country', 'stamp']]]) {
    const load = async () => {
      window.document.fonts ??= { load: async () => [] }
      const { VenueEditDialog } = await import('../../components/EntityDialogs.tsx')
      return function Page() { return createElement(VenueEditDialog, { open: true, onOpenChange() {}, value: VENUES[0], onSaved() {}, ...props }) }
    }
    await mount(t, load, { '/api/venues/stamps': () => json({ venues: [{ id: 'v1', name: 'Harbor Hall', city: 'Lakeport', stamp_design: 3 }] }), '/api/venues/v1': () => json({ venue: { ...VENUES[0], time_zone: null } }) }, async (view) => {
      const doc = view.window.document
      await view.until(() => !props.mayManage || doc.querySelector('[data-field="stamp"]'))
      assert.deepEqual([...doc.querySelectorAll('[data-field]')].map((node) => node.dataset.field).filter((name) => name !== 'address'), expected)
    })
  }
})

test('Group Management: removing groups, and choosing them for it, needs the permission to delete', async (t) => {
  const group = { id: 'g1', slug: null, name: 'Winter Tour', description: null, artwork_url: null, type: 'tour', show_count: 2, cities: [], places: [], first_date: null, last_date: null }
  for (const [profile, removes] of [[as('groups.manage'), false], [as('groups.manage', 'groups.delete'), true], [FULL, true]]) {
    await mount(t, adminPage('components/groups/GroupManagement.tsx'), { '/api/profile': profile, '/api/series/directory': () => json({ groups: [group] }) }, async (view) => {
      await view.until(() => view.text().includes('Winter Tour'))
      const labels = [...view.container.querySelectorAll('button')].map((node) => node.getAttribute('aria-label'))
      assert.ok(labels.includes('Add shows to Winter Tour') && labels.includes('Edit Winter Tour'))
      assert.equal(labels.includes('Remove Winter Tour'), removes)
      assert.equal(view.container.querySelector('input[type="checkbox"]') !== null, removes)
      assert.equal((await openMenu(view, 'More actions for Winter Tour')).includes('Remove group…'), removes)
    })
  }
})

const SHOW = {
  id: 's1', slug: null, title: 'Fixture Show', date_time: '2027-03-01T01:00:00Z', time_local: null, venue: 'Hall', city: 'Lakeport', venue_id: null, venue_identity: null, poster_url: null, created_at: null, upcoming: true,
  lifecycle_status: null, rescheduled_from: null, group: null, lineup: [], lineup_count: 0, headliner_count: 0, unlinked_count: 0, time_irregular: false, clock_differs: false,
}
const BIN = { ...SHOW, id: 's2', title: 'Recycled Show', recycled_at: '2026-12-01T00:00:00Z', recycle_note: null, recycled_by: null, possible_duplicate: false }
const showPage = async (t, profile, query, run) => mount(t, async () => {
  const loaded = await adminPage('components/admin/ShowManagementDirectory.tsx')()
  window.history.replaceState(null, '', `/profile/settings/admin/shows${query}`)
  return loaded
}, {
  '/api/profile': profile, '/api/shows/directory': () => json({ total: 1, offset: 0, limit: 25, shows: [SHOW], years: [2027] }),
  '/api/shows/recycling': () => json({ total: 1, offset: 0, limit: 25, shows: [BIN] }),
}, run)

test('Show Management: each action is there only for whoever may do it', async (t) => {
  const everything = ['Open show page', 'Edit show', 'Postpone or cancel', 'Move to recycling bin']
  for (const [profile, items, bin, choose, importing] of [
    [as('shows.manage'), ['Open show page', 'Edit show'], false, false, false],
    [as('shows.manage', 'shows.recycle'), ['Open show page', 'Edit show', 'Move to recycling bin'], true, true, false],
    [as('shows.manage', 'groups.manage'), ['Open show page', 'Edit show'], false, true, false],
    [FULL, everything, true, true, true],
  ]) {
    await showPage(t, profile, '', async (view) => {
      await view.until(() => view.text().includes('Fixture Show'))
      assert.equal(view.window.document.body.textContent.includes('Recycling bin'), bin)
      assert.equal(view.container.querySelector('input[type="checkbox"]') !== null, choose, 'choosing shows leads somewhere')
      assert.equal(view.window.document.querySelector('a[title="Import & Export"]') !== null, importing)
      assert.deepEqual(await openMenu(view, 'More actions for Fixture Show'), items)
    })
  }
})
test('the recycling bin: its address opens the list for whoever may not recycle, and only a full administrator deletes for good', async (t) => {
  await showPage(t, as('shows.manage'), '?view=recycling', async (view) => {
    await view.until(() => view.text().includes('Fixture Show'))
    assert.ok(!view.requests.includes('/api/shows/recycling'))
  })
  for (const [profile, purges] of [[as('shows.manage', 'shows.recycle'), false], [FULL, true]]) {
    await showPage(t, profile, '?view=recycling', async (view) => {
      await view.until(() => view.text().includes('Recycled Show'))
      assert.ok(!view.requests.includes('/api/shows/directory'))
      const labels = [...view.container.querySelectorAll('button')].map((node) => node.getAttribute('aria-label'))
      assert.ok(labels.includes('Restore Recycled Show'))
      assert.equal(labels.includes('Delete Recycled Show permanently'), purges)
    })
  }
})
