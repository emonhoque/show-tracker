// The Merch page as shelves and an artist selector: how items are grouped, what choosing an artist shows, and what an item's details say.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real components, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { root, page, json, mount } from '../helpers/ui/route-harness.mjs'

const { merchArtists, groupMerchByArtist, merchShelves } = await import(new URL('lib/merch-shelves.ts', root).href)
const uuid = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ARTIST = '40000000-0000-4000-8000-000000000001'
const item = (n, artist_name, over = {}) => ({
  id: uuid(n), user_id: 'fixture-member', artist_name, name: `Item ${n}`, category: 'shirt', quantity: 1, condition: 'new', currency: 'USD',
  is_signed: false, is_limited_edition: false, is_custom: false, images: [], created_at: `2030-01-${String(30 - n).padStart(2, '0')}T12:00:00Z`, ...over,
})
const linked = (n, name, id = ARTIST, over = {}) => item(n, name, { artist_id: id, artist: { id, artist_name: name, image_url: null }, ...over })
const grouped = (items, order) => groupMerchByArtist(items, merchArtists(items), order).map((group) => [group.name, group.items.map(({ name }) => name)])

test('the largest group comes first, then by name; a single item is no shelf', () => {
  const items = [item(1, 'Bravo'), item(2, 'Zulu'), item(3, 'Alpha'), item(4, 'Zulu'), item(5, 'bravo '), item(6, 'Zulu')]
  assert.deepEqual(grouped(items), [['Zulu', ['Item 2', 'Item 4', 'Item 6']], ['Bravo', ['Item 1', 'Item 5']], ['Alpha', ['Item 3']]])
  assert.deepEqual(grouped(items, 'name').map(([name]) => name), ['Alpha', 'Bravo', 'Zulu'])
  const { shelves, singles } = merchShelves(groupMerchByArtist(items, merchArtists(items)))
  assert.deepEqual([shelves.map(({ name }) => name), singles.map(({ name }) => name)], [['Zulu', 'Bravo'], ['Alpha']])
})

test('a typed name joins the linked artist of that name, but not when two linked artists share it', () => {
  assert.equal(grouped([linked(1, 'Sample Act'), item(2, 'sample  act')]).length, 1)
  const other = '40000000-0000-4000-8000-000000000002'
  assert.equal(grouped([linked(1, 'Sample Act'), linked(2, 'Sample Act', other), item(3, 'Sample Act')]).length, 3, 'nothing says which one is meant')
})

const items = [
  linked(1, 'Sample Act', ARTIST, {
    purchase_price_minor: 4321, purchase_source: 'online', purchase_date: '2026-03-01', variant: 'Large', notes: 'Kept in the frame.', quantity: 2, is_signed: true,
    show_id: uuid(90), show: { id: uuid(90), title: 'Night One', date_time: '2026-03-02T01:00:00Z', venue: 'Sample Hall' },
  }),
  item(2, 'Other Act', { purchase_source: 'gift' }),
  linked(3, 'Sample Act'),
]
const routes = { '/api/merch': json({ items }), '/api/merch/stats': json({ totalItems: 3, totalQuantity: 4, totalSpent: 8642 }) }
const tiles = (view) => [...view.container.querySelectorAll('[data-merch-item]')].map((tile) => tile.dataset.merchItem)
const press = async (view, element) => { await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) }); await view.settle() }

test('choosing an artist shows that artist\'s items alone, and All brings the shelves back', async (t) => {
  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes, async (view) => {
    const face = (name) => view.container.querySelector(`.merch-artist[aria-label^="${name}"]`)
    assert.equal(face('All').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(tiles(view), [uuid(1), uuid(3), uuid(2)])
    assert.match(view.text(), /One from each/)
    await press(view, face('Other Act'))
    assert.deepEqual(tiles(view), [uuid(2)])
    assert.doesNotMatch(view.text(), /One from each/)
    await press(view, face('All'))
    assert.deepEqual(tiles(view), [uuid(1), uuid(3), uuid(2)])
  })
})

test('an item opens to read: every saved detail, no form, and its price only after Reveal', async (t) => {
  await mount(t, page('app/profile/merch/MerchPage.tsx'), routes, async (view) => {
    await press(view, view.container.querySelector('[data-merch-item]'))
    const dialog = view.window.document.querySelector('[role="dialog"]')
    for (const words of ['Item 1', 'Sample Act', 'Night One', 'Mar 1, 2026 · Sample Hall', 'Signed', 'Shirt', 'Large', 'Online', 'Mar 1, 2026', 'Kept in the frame.']) {
      assert.ok(dialog.textContent.includes(words), words)
    }
    assert.equal(dialog.querySelector('input, select, textarea'), null, 'nothing here is a form')
    assert.doesNotMatch(view.window.document.body.innerHTML, /\$\d|43\.21|86\.42/, 'no amount is in the page while prices are concealed')
    await press(view, dialog.querySelector('[aria-label="Reveal price"]'))
    assert.match(dialog.textContent, /\$43\.21/)
  })
})
