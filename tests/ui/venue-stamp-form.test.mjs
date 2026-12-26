// The Passport stamp in the venue's edit form (FT-0382): the row, the step that chooses a design, the swap, and what is sent.
// Rendered with the shared jsdom harness over the real form and drawings; no network. The database rules: tests/db/features/venue-stamps-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount } from '../helpers/ui/route-harness.mjs'

const HALL = { id: 'v1', slug: null, name: 'Harbor Hall', city: 'Lakeport', address: '1 Pier Road', image_url: null }
const held = (id, name, stamp_design) => ({ id, name, city: 'Lakeport', stamp_design })

/** Opens the edit form of a venue. `stamps` answers the list of who has which design, `saved` the save. */
async function open(t, { value = HALL, isAdmin = true, stamps, saved = () => json({ result: 'changed' }) }, run) {
  const sent = [], closed = [], done = []
  const load = async () => {
    window.document.fonts ??= { load: async () => [] }
    const { VenueEditDialog } = await import('../../components/EntityDialogs.tsx')
    return function Page() {
      return createElement(VenueEditDialog, { open: true, onOpenChange: (next) => closed.push(next), value, onSaved: (venue) => done.push(venue), canSetTimeZone: isAdmin })
    }
  }
  const routes = {
    '/api/venues/stamps': () => stamps(),
    [`/api/venues/${value.id}/stamp`]: (init) => { sent.push([init.method, JSON.parse(init.body)]); return saved() },
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const button = (label) => [...doc.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim() === label || node.getAttribute('aria-label') === label)
    const press = async (label) => { assert.ok(button(label), `no "${label}" button`); await act(async () => { button(label).click() }); await view.settle() }
    await view.until(() => !isAdmin || doc.querySelector('[data-field="stamp"] button'))
    await run({
      ...view, doc, sent, closed, done, button, press,
      row: () => doc.querySelector('[data-field="stamp"]')?.textContent.replace(/\s+/g, ' ') ?? null,
      openStep: async () => { await press('Change stamp'); await view.until(() => doc.querySelector('.stamp-option')) },
      option: (design) => doc.querySelector(`.stamp-option input[value="${design}"]`),
      choose: async (design) => { await act(async () => { doc.querySelector(`.stamp-option input[value="${design}"]`).click() }); await view.settle() },
    })
  })
}

test('an administrator swaps the stamp of a venue with the venue that has it, and it is sent with Save venue', async (t) => {
  await open(t, { stamps: () => json({ venues: [held('v1', 'Harbor Hall', 49), held('v2', 'Pier Club', 28)] }) }, async (view) => {
    assert.match(view.row(), /Show Tracker tally.*Every member who has been here/)
    await view.openStep()
    assert.ok(view.option(49).checked, 'it starts on the stamp the venue has')
    await view.choose(28)
    assert.match(view.doc.querySelector('.stamp-swap').textContent, /Pier Club gets Show Tracker tally instead/)
    await view.press('Use this stamp')
    assert.match(view.row(), /Equalizer.*When you save, Pier Club gets Show Tracker tally instead/)
    assert.equal(view.doc.activeElement, view.button('Change stamp'), 'the keyboard goes on where it was')
    assert.deepEqual(view.sent, [], 'nothing is saved yet')
    await view.press('Save venue')
    assert.deepEqual(view.sent, [['PUT', { design: 28, swap_with: 'v2' }]])
    assert.equal(view.done.at(-1).stamp_design, 28)
    assert.deepEqual(view.closed, [false])
  })
})

test('a free stamp needs no swap, and leaving the step or choosing the same one changes nothing', async (t) => {
  await open(t, { stamps: () => json({ venues: [held('v1', 'Harbor Hall', 49)] }) }, async (view) => {
    await view.openStep()
    await view.choose(28)
    await view.press('Back')
    assert.match(view.row(), /Show Tracker tally/)
    await view.openStep()
    await view.press('Use this stamp')
    await view.press('Save venue')
    assert.deepEqual(view.sent, [], 'the stamp it had already')
    assert.deepEqual(view.closed, [false])
  })
  await open(t, { stamps: () => json({ venues: [held('v1', 'Harbor Hall', 49)] }) }, async (view) => {
    await view.openStep()
    await view.choose(28)
    await view.press('Use this stamp')
    await view.press('Save venue')
    assert.deepEqual(view.sent, [['PUT', { design: 28, swap_with: null }]])
  })
})

test('when somebody else changed the stamps meanwhile, the form says so and reads them again', async (t) => {
  let reads = 0
  await open(t, {
    stamps: () => json({ venues: [held('v1', 'Harbor Hall', 49), ...(++reads > 1 ? [held('v3', 'Lantern Room', 28)] : [])] }),
    saved: () => json({ error: 'The stamps have changed. Choose again.' }, 409),
  }, async (view) => {
    await view.openStep()
    await view.choose(28)
    await view.press('Use this stamp')
    await view.press('Save venue')
    assert.match(view.doc.querySelector('[role="dialog"]').textContent, /The stamps have changed. Choose again./)
    assert.equal(reads, 2)
    assert.match(view.row(), /Show Tracker tally/)
    assert.deepEqual(view.closed, [], 'the form stays open')
  })
})

test('a failed read can be tried again and does not stop the rest of the form', async (t) => {
  let reads = 0
  await open(t, { stamps: () => (++reads === 1 ? json({}, 500) : json({ venues: [held('v1', 'Harbor Hall', 49)] })) }, async (view) => {
    assert.match(view.row(), /Could not load the stamp/)
    await view.press('Try again')
    assert.match(view.row(), /Show Tracker tally/)
    await view.press('Save venue')
    assert.deepEqual(view.sent, [])
  })
})

test('a member who is not an administrator, and a venue that is only a placeholder, have no stamp to choose', async (t) => {
  const none = async (options) => open(t, { stamps: () => { throw new Error('not asked for') }, ...options }, async (view) => {
    assert.equal(view.row(), null)
    assert.ok(!view.requests.includes('/api/venues/stamps'))
  })
  await none({ isAdmin: false })
  await mountPlaceholder(t)
})

/** "TBA" is no real place: the form is the same for an administrator, without the row. */
async function mountPlaceholder(t) {
  await mount(t, async () => {
    const { VenueEditDialog } = await import('../../components/EntityDialogs.tsx')
    return function Page() {
      return createElement(VenueEditDialog, { open: true, onOpenChange() {}, value: { ...HALL, name: 'TBA' }, onSaved() {}, canSetTimeZone: true })
    }
  }, {}, async (view) => {
    assert.ok(view.window.document.querySelector('[role="dialog"]'))
    assert.equal(view.window.document.querySelector('[data-field="stamp"]'), null)
    assert.ok(!view.requests.includes('/api/venues/stamps'))
  })
}
