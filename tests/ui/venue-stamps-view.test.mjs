// Venue Management, Stamps (FT-0382): every venue with its Passport stamp on one page, and changing one from there.
// Rendered with the shared jsdom harness over the real page, picker and drawings; no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, adminPage, adminProfile } from '../helpers/ui/route-harness.mjs'

const held = (id, name, city, stamp_design) => ({ id, name, city, country: 'US', stamp_design })
const venues = () => [held('v1', 'Harbor Hall', 'Lakeport', 49), held('v2', 'Pier Club', 'Lakeport', 28), held('v3', 'TBA', 'Lakeport', 22), held('v4', 'Café Lantern', 'Millbrook', 30)]

async function open(t, { stamps = () => json({ venues: venues() }), saved = () => json({}) }, run) {
  const sent = []
  const routes = { '/api/profile': json(adminProfile), '/api/venues/stamps': () => stamps() }
  for (const { id } of venues()) routes[`/api/venues/${id}/stamp`] = (init) => { sent.push([id, JSON.parse(init.body)]); return saved() }
  const load = async () => {
    const loaded = await adminPage('components/admin/VenueManagement.tsx')()
    window.document.fonts ??= { load: async () => [] }
    globalThis.routeStatesToasts = []
    window.history.replaceState(null, '', '/profile/settings/admin/venues?view=stamps')
    return loaded
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    await view.until(() => doc.querySelector('.stamp-tile, [role="alert"], .state-panel'))
    const press = async (label) => {
      const button = [...doc.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim() === label)
      assert.ok(button, `no "${label}" button`)
      await act(async () => { button.click() }); await view.settle()
    }
    await run({
      ...view, doc, sent, press,
      tiles: () => [...doc.querySelectorAll('.stamp-tile')].map((tile) => [...tile.querySelectorAll('.stamp-tile-name, .stamp-option-venue')].map((node) => node.textContent).join(' | ')),
      count: () => doc.querySelector('.admin-directory-count')?.textContent,
      tile: async (name) => {
        const tile = [...doc.querySelectorAll('.stamp-tile')].find((node) => node.textContent.includes(name))
        tile.focus()
        await act(async () => { tile.click() })
        await view.until(() => doc.querySelector('.stamp-option'))
      },
      choose: async (design) => { await act(async () => { doc.querySelector(`.stamp-option input[value="${design}"]`).click() }); await view.settle() },
      search: async (text) => {
        const field = doc.querySelector('.admin-toolbar input')
        await act(async () => {
          Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(field, text)
          field.dispatchEvent(new view.window.Event('input', { bubbles: true }))
        })
        await view.settle()
      },
    })
  }, {}, 1440)
}

test('Stamps shows every venue with its stamp, without the placeholder, and finds one by venue, city or stamp', async (t) => {
  await open(t, {}, async (view) => {
    assert.deepEqual(view.tiles(), ['Harbor Hall | Lakeport | Show Tracker tally', 'Pier Club | Lakeport | Equalizer', 'Café Lantern | Millbrook | Speaker stack'])
    assert.match(view.count(), /^3 venues · 98 designs not in use$/)
    assert.equal(view.window.location.search, '?view=stamps')
    await view.search('cafe')
    assert.deepEqual(view.tiles().length, 1)
    assert.match(view.count(), /^1 venue matches$/)
    await view.search('equalizer lakeport')
    assert.match(view.tiles().join(), /^Pier Club/)
    await view.search('nothing like it')
    assert.match(view.text(), /No stamps match/)
  })
})

test('a stamp is changed from the page: a swap is saved at once and both venues show it', async (t) => {
  await open(t, {}, async (view) => {
    await view.tile('Harbor Hall')
    await view.choose(28)
    assert.match(view.doc.querySelector('.stamp-swap').textContent, /Pier Club gets Show Tracker tally instead/)
    await view.press('Use this stamp')
    assert.deepEqual(view.sent, [['v1', { design: 28, swap_with: 'v2' }]])
    assert.equal(view.doc.querySelector('[role="dialog"]'), null)
    assert.deepEqual(view.tiles().slice(0, 2), ['Harbor Hall | Lakeport | Equalizer', 'Pier Club | Lakeport | Show Tracker tally'])
    assert.equal(view.requests.filter((path) => path === '/api/venues/stamps').length, 1, 'the page is not read again')
    assert.match(JSON.stringify(globalThis.routeStatesToasts), /Stamps swapped.*Harbor Hall: Equalizer\. Pier Club: Show Tracker tally\./)

    await view.tile('Harbor Hall')
    await view.press('Use this stamp')
    assert.equal(view.sent.length, 1, 'the stamp it has already is not sent')
    await view.tile('Harbor Hall')
    await view.choose(5)
    await view.press('Cancel')
    assert.equal(view.sent.length, 1)
    assert.match(view.tiles()[0], /Equalizer/)
  })
})

test('a refused change says why and stays open; stamps changed by somebody else are read again', async (t) => {
  let reads = 0
  await open(t, {
    stamps: () => { const list = venues(); if (++reads > 1) list[0].stamp_design = 12; return json({ venues: list }) },
    saved: () => json({ error: 'The stamps were changed in the meantime. Choose the stamp again.' }, 409),
  }, async (view) => {
    await view.tile('Harbor Hall')
    await view.choose(5)
    await view.press('Use this stamp')
    assert.equal(reads, 2)
    await view.until(() => view.doc.querySelector('.stamp-option'))
    assert.match(view.doc.querySelector('[role="dialog"]').textContent, /changed in the meantime/)
    assert.equal(view.doc.querySelector('.stamp-option input:checked').value, '12', 'the choice starts from the stamp it has now')
    assert.match(view.tiles()[0], /Scallop/)
  })
})

test('a failed read says so and can be tried again', async (t) => {
  let reads = 0
  await open(t, { stamps: () => (++reads === 1 ? json({}, 500) : json({ venues: venues() })) }, async (view) => {
    assert.match(view.text(), /Could not load the stamps/)
    await view.click('Try again')
    assert.equal(view.tiles().length, 3)
  })
})
