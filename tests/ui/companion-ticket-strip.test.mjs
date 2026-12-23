// The Event Companion's ticket strip replaces the old "Your plan" card: the page is only reached by a member who is Going, so the
// strip leads with the ticket. It still copes with a show the member is not (or no longer) Going to, and with a show that has started.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real component, stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { root, json, mount, listShow } from '../helpers/ui/route-harness.mjs'

const SHOW_ID = '10000000-0000-4000-8000-000000000f09'
const resolved = { status: null, providerOverride: null, accessMethod: null, questionResolved: true }
const routes = { [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }) }
const strip = (show, props = {}) => () => import(new URL('components/companion/TicketStrip.tsx', root).href).then((module) => ({
  default: () => createElement(module.TicketStrip, { show, isPast: false, ended: false, onRsvp: () => {}, onTicket: () => {}, onGuests: () => {}, ...props }),
}))
const labels = (view) => [...view.container.querySelectorAll('button, a')].map((el) => el.getAttribute('aria-label') ?? el.textContent.trim())

test('a Going member with no ticket yet is offered one big "Add ticket" action, and no RSVP controls', async (t) => {
  const show = listShow(SHOW_ID, 'Strip Night', '15', { myStatus: 'going', myTicket: resolved })
  await mount(t, strip(show), routes, async (view) => {
    assert.match(view.container.textContent, /No ticket added yet/)
    assert.ok(labels(view).includes('Add ticket'))
    for (const label of ['Going', 'Maybe', 'Not going', 'I’m going']) assert.ok(!labels(view).includes(label), `no "${label}" control`)
  })
})

test('a member who is not Going is offered "I’m going" and not a ticket action', async (t) => {
  const show = listShow(SHOW_ID, 'Strip Night', '15', { myStatus: null, myTicket: resolved })
  await mount(t, strip(show), routes, async (view) => {
    assert.ok(labels(view).includes('I’m going'))
    assert.ok(!labels(view).includes('Add ticket'))
  })
})

test('after the start the strip says "I went" for a member who was not marked, and no button for one who was', async (t) => {
  const notMarked = listShow(SHOW_ID, 'Strip Night', '15', { myStatus: null, myTicket: resolved })
  await mount(t, strip(notMarked, { isPast: true }), routes, async (view) => {
    assert.match(view.container.textContent, /Were you there\?/)
    assert.ok(labels(view).includes('I went'))
  })
  const marked = listShow(SHOW_ID, 'Strip Night', '15', { myStatus: 'going', myTicket: resolved })
  await mount(t, strip(marked, { isPast: true, ended: true }), routes, async (view) => {
    // V2.1.3: no confirmation block and no Went button for a member who was marked Going.
    assert.doesNotMatch(view.container.textContent, /Thanks for coming|counts in your history/)
    assert.ok(!labels(view).includes('I went'))
    assert.equal(view.container.querySelector('.companion-went'), null)
  })
})

test('during the show a Going member without a ticket link has no strip at all, not an empty one', async (t) => {
  const show = listShow(SHOW_ID, 'Strip Night', '15', { myStatus: 'going', myTicket: resolved })
  await mount(t, strip(show, { isPast: true }), routes, async (view) => assert.equal(view.container.querySelector('.companion-tickets'), null))
})
