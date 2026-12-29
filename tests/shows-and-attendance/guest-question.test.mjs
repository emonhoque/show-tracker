// FT-0315, the RSVP flow without a question about guests (DEC-1036): Going asks about the ticket at most, never about guests. A member adds,
// changes and removes guests by hand, on the show's page at any time and on a list card right after Going. Rendered with the shared
// jsdom harness (tests/helpers/ui/route-harness.mjs): real components, stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, useState } from 'react'
import { root, json, mount, listShow } from '../helpers/ui/route-harness.mjs'

const SHOW_ID = '10000000-0000-4000-8000-000000000f02'
const showPage = () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId: SHOW_ID }) }))
const member = (id, name, extra = {}) => ({ userId: id, displayName: name, avatarUrl: null, username: null, ...extra })
const attendance = ({ going = false, guests = 0 } = {}) => ({
  going: [...(going ? [member('me', 'Fixture Member', guests ? { guests } : {})] : []), member('cal', 'Cal Solo')], maybe: [], not_going: [],
})
const resolved = { status: null, providerOverride: null, accessMethod: null, questionResolved: true }
const costs = { [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }) }
const button = (view, label) => [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const offer = (view) => button(view, 'Bringing guests? Guest Night')
const asked = (view) => /Bringing any guests|How many guests/.test(view.container.textContent)
const ticketQuestion = (view) => view.container.querySelector('[data-slot="ticket-question"]')

/** The server side of one show for one member: what the stubbed routes answer and what they were asked to save. */
function server({ status = null, ticket = undefined, mine = 0, failGuests = 0 } = {}) {
  const state = { status, mine, ticketResolved: ticket?.questionResolved === true, saved: [], failGuests }
  const current = () => listShow(SHOW_ID, 'Guest Night', '15', {
    myStatus: state.status, myTicket: state.ticketResolved ? resolved : undefined, ...(state.mine ? { myGuests: state.mine } : {}),
    rsvps: attendance({ going: state.status === 'going', guests: state.mine }),
  })
  state.routes = {
    [`/api/shows/${SHOW_ID}`]: () => json(current()),
    '/api/rsvp': (init) => {
      state.status = JSON.parse(init.body).status
      if (state.status !== 'going') state.mine = 0
      return json({ ok: true })
    },
    '/api/rsvp/remove': () => { state.status = null; state.mine = 0; return json({ ok: true }) },
    [`/api/shows/${SHOW_ID}/ticket`]: () => { state.ticketResolved = true; return json({ ticket: resolved }) },
    [`/api/shows/${SHOW_ID}/guests`]: (init) => {
      const { guests } = JSON.parse(init.body)
      state.saved.push(guests)
      if (state.failGuests > 0) { state.failGuests -= 1; return json({ error: 'Guest counts can no longer change.' }, 409) }
      state.mine = guests
      return json({ guests })
    },
    [`/api/rsvps/${SHOW_ID}`]: () => json(attendance({ going: state.status === 'going', guests: state.mine })),
    ...costs,
  }
  return state
}

test('Going asks about the ticket and then nothing more, whatever the answer; guests wait for the member', async (t) => {
  for (const answer of ['Yes', 'Not yet', 'Dismiss']) {
    const state = server()
    await mount(t, showPage, state.routes, async (view) => {
      await view.click('Going')
      assert.ok(ticketQuestion(view))
      assert.equal(asked(view), false)
      await view.click(answer)
      assert.equal(ticketQuestion(view), null)
      assert.equal(asked(view), false, `after "${answer}"`)
      assert.equal(view.container.querySelectorAll('.show-ticket-question').length, 0, 'no question of any kind is left')
      assert.ok(offer(view), 'the quiet control is there')
      assert.equal(view.window.document.activeElement, view.container.querySelector('[data-status="going"]'), 'the keyboard is back on Going')
      assert.deepEqual(state.saved, [])
      assert.equal(state.status, 'going')
    })
  }
})

test('with the ticket settled before, Going asks nothing at all', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    assert.equal(offer(view), undefined, 'no guests without Going')
    await view.click('Going')
    assert.equal(view.container.querySelectorAll('.show-ticket-question').length, 0)
    assert.equal(asked(view), false)
    assert.ok(offer(view))
    await view.click('Maybe')
    assert.equal(offer(view), undefined)
    await view.click('Going')
    assert.equal(asked(view), false, 'not the second time either')
  })
})

test('guests are added, changed and removed by hand', async (t) => {
  const state = server({ status: 'going', ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Bringing guests? Guest Night')
    for (let n = 0; n < 6; n += 1) if (button(view, 'One more guest').getAttribute('aria-disabled') !== 'true') await view.click('One more guest')
    assert.deepEqual(state.saved, [1, 2, 3, 4, 5], 'one at a time, five at most')
    await view.click('Done editing guests')
    assert.match(view.container.querySelector('.show-attendance-guests').textContent, /^\+5 guests$/)
    await view.click('Edit guests for Guest Night')
    for (let n = 0; n < 5; n += 1) await view.click('One fewer guest')
    assert.equal(state.mine, 0)
    assert.ok(offer(view), 'and can be added again')
    assert.equal(state.status, 'going')
  })
})

test('a saved count stays as it is when the page opens, and when it cannot be saved the count is not shown as saved', async (t) => {
  const state = server({ status: 'going', ticket: resolved, mine: 2, failGuests: 1 })
  await mount(t, showPage, state.routes, async (view) => {
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '2 guests')
    await view.click('Edit guests for Guest Night')
    await view.click('One more guest')
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '2 guests')
    assert.equal(state.mine, 2)
  })
})

test('a list card offers the control right after Going and the ticket, and stays quiet when nothing was just chosen', async (t) => {
  const { ShowCard } = await import(new URL('components/ShowCard.tsx', root).href)
  for (const started of [null, 'going']) {
    const state = server({ status: started })
    const card = async () => ({ default: function Card() {
      const [show, setShow] = useState(() => listShow(SHOW_ID, 'Guest Night', '15', { myStatus: started, ...(started ? { myTicket: resolved } : {}) }))
      const change = (extra) => setShow((current) => ({ ...current, ...extra }))
      return createElement(ShowCard, { show, isPast: false, rsvps: show.rsvps ?? attendance(), detailHref: '/shows/guest-night', onEdit() {}, onDelete() {},
        onRSVPUpdate: (myStatus) => change({ myStatus }), onTicketUpdate: (myTicket) => change({ myTicket }), onGuestsUpdate: (myGuests) => change({ myGuests }) })
    } })
    await mount(t, card, state.routes, async (view) => {
      assert.equal(offer(view), undefined)
      if (started) return
      await view.click('Going')
      assert.ok(ticketQuestion(view))
      assert.equal(offer(view), undefined, 'one thing at a time')
      await view.click('Not yet')
      assert.equal(asked(view), false)
      await view.click('Bringing guests? Guest Night')
      assert.deepEqual(state.saved, [1])
    })
  }
})
