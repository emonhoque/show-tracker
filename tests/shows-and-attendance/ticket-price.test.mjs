// FT-0062: "What did your ticket cost?" is asked when a member says the ticket is secured, by the ticket question or later in the editor, for a
// member who shows Spending. Nobody else is asked anything after the ticket (DEC-1036). The answer is an ordinary expense, saved once. Rendered with the shared jsdom
// harness. The route that decides whether to ask is tested in attendance-finance.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, listShow } from '../helpers/ui/route-harness.mjs'

const { FeatureVisibilityProvider } = await import(new URL('components/features/FeatureVisibility.tsx', root).href)
const { editionOf, passRecorded } = await import(new URL('lib/ticket-price.ts', root).href)

const SHOW_ID = '10000000-0000-4000-8000-000000000f62'
const COSTS = `/api/shows/${SHOW_ID}/costs`
const member = { userId: 'me', displayName: 'Fixture Member', avatarUrl: null, username: null }
const page = (spending = true) => () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({
  default: () => createElement(FeatureVisibilityProvider, { initial: { spending }, journal: false }, createElement(module.ShowDetail, { showId: SHOW_ID })),
}))
const ask = (view) => view.container.querySelector('[data-slot="ticket-price"]')
const guestQuestion = (view) => view.container.querySelector('[data-slot="guest-question"]')
const button = (label, scope = document) => [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const type = async (view, value) => act(async () => {
  const field = ask(view).querySelector('input')
  Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new view.window.Event('input', { bubbles: true }))
})

/** One show's server side: its ticket record and the member's own expenses. */
function server({ status = null, ticketStatus = null, costs = [], put } = {}) {
  const state = { status, ticket: { status: ticketStatus, providerOverride: null, accessMethod: null, questionResolved: ticketStatus !== null }, costs, puts: [], asked: 0 }
  const show = () => listShow(SHOW_ID, 'Price Night', '15', {
    myStatus: state.status, myTicket: state.ticket, rsvps: { going: state.status === 'going' ? [member] : [], maybe: [], not_going: [] },
  })
  state.routes = {
    [`/api/shows/${SHOW_ID}`]: () => json(show()),
    '/api/rsvp': (init) => { state.status = JSON.parse(init.body).status; return json({ ok: true }) },
    [`/api/shows/${SHOW_ID}/ticket`]: (init) => {
      const body = JSON.parse(init.body)
      const next = body.answer ? { yes: 'secured', not_yet: 'not_yet', dismiss: null }[body.answer] : body.status
      state.ticket = { ...state.ticket, status: next, questionResolved: true }
      return json({ ticket: state.ticket })
    },
    [`/api/shows/${SHOW_ID}/ticket/price`]: () => {
      state.asked += 1
      const recorded = state.costs.some((cost) => cost.category === 'ticket')
      return json({ question: recorded ? null : { endpoint: COSTS, name: 'Price Night', festival: false, costs: state.costs } })
    },
    [COSTS]: (init) => {
      if (init?.method !== 'PUT') return json(state.costs)
      const body = JSON.parse(init.body)
      state.puts.push(body)
      if (put) return put(state, body)
      state.costs = [...state.costs, ...body.inserts.map((item, n) => ({ id: `new-${n}`, updated_at: 'now', created_at: 'now', user_id: 'me', currency: 'USD', ...item }))]
      return json(state.costs)
    },
    [`/api/rsvps/${SHOW_ID}`]: () => json(show().rsvps),
  }
  return state
}

test('securing the ticket asks its price and nothing else, and guests stay one tap away', async (t) => {
  const state = server({ costs: [{ id: 'f', category: 'food_drink', amount_minor: 900, updated_at: 'then', created_at: 'then' }] })
  await mount(t, page(), state.routes, async (view) => {
    await view.click('Going')
    await view.click('Yes')
    assert.match(ask(view).textContent, /What did your ticket cost\?.*only you can see it/)
    assert.equal(guestQuestion(view), null)
    assert.ok(button('Bringing guests? Price Night'), 'guest management is offered beside it')
    await type(view, 'nothing')
    await view.click('Save')
    assert.match(ask(view).textContent, /or 0 if it was free/)
    assert.equal(state.puts.length, 0)
    await type(view, '45.50')
    await view.click('Save')
    assert.deepEqual(state.puts, [{ expected: [{ id: 'f', updated_at: 'then' }], inserts: [{ category: 'ticket', amount_minor: 4550, note: null }] }])
    assert.equal(ask(view), null)
    assert.equal(guestQuestion(view), null, 'no second question follows')
    assert.ok(button('Bringing guests? Price Night'))
    assert.equal(state.ticket.status, 'secured')
  })
})

test('a free ticket is one tap, and Skip records nothing', async (t) => {
  const free = server()
  await mount(t, page(), free.routes, async (view) => {
    await view.click('Going'); await view.click('Yes'); await view.click('It was free')
    assert.deepEqual(free.puts[0].inserts, [{ category: 'ticket', amount_minor: 0, note: null }])
    assert.equal(ask(view), null)
  })
  const skipped = server()
  await mount(t, page(), skipped.routes, async (view) => {
    await view.click('Going'); await view.click('Yes'); await view.click('Skip')
    assert.equal(ask(view), null)
    assert.equal(skipped.puts.length, 0)
    assert.equal(skipped.ticket.status, 'secured', 'the ticket answer stays')
  })
})

test('nothing is asked after the ticket: without Spending, for "Not yet", and when a ticket is recorded already', async (t) => {
  for (const [why, spending, answer, costs, reads] of [
    ['Spending is hidden', false, 'Yes', [], 0],
    ['no ticket yet', true, 'Not yet', [], 0],
    ['recorded already', true, 'Yes', [{ id: 't', category: 'ticket', amount_minor: 0, updated_at: 'then', created_at: 'then' }], 1],
  ]) {
    const state = server({ costs })
    await mount(t, page(spending), state.routes, async (view) => {
      await view.click('Going'); await view.click(answer)
      assert.equal(ask(view), null, why)
      assert.equal(view.container.querySelectorAll('.show-ticket-question').length, 0, `${why}: no other question`)
      assert.ok(button('Bringing guests? Price Night'), why)
      assert.equal(state.asked, reads, why)
    })
  }
})

test('a ticket secured later, in the ticket editor, asks then; editing a ticket that was secured before does not', async (t) => {
  for (const [before, asks] of [['not_yet', true], ['secured', false]]) {
    const state = server({ status: 'going', ticketStatus: before })
    await mount(t, page(), state.routes, async (view) => {
      assert.equal(ask(view), null, 'opening the page asks nothing')
      await act(async () => { view.container.querySelector('.show-ticket-status').click() })
      const dialog = view.window.document.querySelector('[role="dialog"]')
      if (before === 'not_yet') await act(async () => { dialog.querySelector('input[type="radio"][value="secured"]').click() })
      await act(async () => { button('Save', dialog).click() })
      await view.settle()
      assert.equal(state.ticket.status, 'secured')
      assert.equal(Boolean(ask(view)), asks)
    })
  }
})

/** Every question that was ever in the page while `run` went on, also one that stood there for a single frame. */
async function questionsSeen(view, run) {
  const seen = []
  const look = () => {
    const now = ['ticket-question', 'ticket-price', 'guest-question'].filter((slot) => view.container.querySelector(`[data-slot="${slot}"]`)).join('+') || 'none'
    if (seen.at(-1) !== now) seen.push(now)
  }
  const observer = new view.window.MutationObserver(look)
  look()
  observer.observe(view.container, { childList: true, subtree: true })
  // Outside act, so that React draws between the steps as it does on a phone.
  await run()
  await view.settle()
  look()
  observer.disconnect()
  return seen
}

test('the price follows the ticket question at once, and without a price nothing follows: no question appears for a moment', async (t) => {
  for (const [spending, costs, expected] of [
    [true, [], ['ticket-question', 'ticket-price']],
    [false, [], ['ticket-question', 'none']],
    [true, [{ id: 't', category: 'ticket', amount_minor: 0, updated_at: 'then', created_at: 'then' }], ['ticket-question', 'none']],
  ]) {
    const state = server({ costs })
    const slow = (route) => async (...given) => { await new Promise((resolve) => { setTimeout(resolve, 15) }); return route(...given) }
    // The show page reads who is going again after a saved ticket: a request of its own, during which another question must not stand there.
    const routes = { ...state.routes }
    for (const path of [`/api/shows/${SHOW_ID}/ticket`, `/api/shows/${SHOW_ID}/ticket/price`, `/api/rsvps/${SHOW_ID}`]) routes[path] = slow(state.routes[path])
    await mount(t, page(spending), routes, async (view) => {
      await view.click('Going')
      const seen = await questionsSeen(view, async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = false
        button('Yes').click()
        await new Promise((resolve) => { setTimeout(resolve, 150) })
        globalThis.IS_REACT_ACT_ENVIRONMENT = true
      })
      assert.deepEqual(seen, expected)
    })
  }
})

test('a ticket secured in the editor while the questions of a new Going are open goes straight to its price', async (t) => {
  const state = server()
  const price = `/api/shows/${SHOW_ID}/ticket/price`
  const routes = { ...state.routes, [price]: async () => { await new Promise((resolve) => { setTimeout(resolve, 40) }); return state.routes[price]() } }
  await mount(t, page(), routes, async (view) => {
    await view.click('Going')
    // The menu's editor saves the ticket, so the ticket question is settled without being answered.
    await act(async () => { view.container.querySelector('button[aria-label^="More options for"]').dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    await act(async () => { [...view.window.document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Your ticket').click() })
    const dialog = view.window.document.querySelector('[role="dialog"]')
    await act(async () => { dialog.querySelector('input[type="radio"][value="secured"]').click() })
    const seen = await questionsSeen(view, async () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = false
      button('Save', dialog).click()
      await new Promise((resolve) => { setTimeout(resolve, 200) })
      globalThis.IS_REACT_ACT_ENVIRONMENT = true
    })
    assert.equal(seen.some((questions) => questions.includes('guest-question')), false, seen.join(' > '))
    assert.equal(seen.at(-1), 'ticket-price')
    await view.click('Skip')
    assert.equal(guestQuestion(view), null, 'no second question follows')
    assert.equal(state.asked, 1)
  })
})

test('an answer that was saved although it seemed to fail is not recorded twice', async (t) => {
  let calls = 0
  const state = server({ put: (current, body) => {
    calls += 1
    if (calls > 1) return json({ stale: true }, 409)
    current.costs = [{ id: 'saved', category: 'ticket', amount_minor: body.inserts[0].amount_minor, updated_at: 'now', created_at: 'now' }]
    return json({ error: 'lost' }, 500)
  } })
  await mount(t, page(), state.routes, async (view) => {
    await view.click('Going'); await view.click('Yes')
    await type(view, '45')
    await view.click('Save')
    assert.match(ask(view).textContent, /Couldn’t save that/)
    await view.click('Save')
    assert.equal(ask(view), null)
    assert.equal(state.costs.length, 1)
  })
})

test('the edition of a festival decides whether its pass is recorded: any of its days or the festival counts, last year does not', () => {
  const days = [{ id: 'a', date_time: '2025-09-05T20:00:00Z' }, { id: 'b', date_time: '2026-09-04T20:00:00Z' }, { id: 'c', date_time: '2026-09-05T20:00:00Z' }]
  assert.deepEqual(editionOf('c', days), { dayIds: ['b', 'c'], since: '2025-09-05T20:00:00Z' })
  assert.deepEqual(editionOf('gone', days), { dayIds: ['gone'], since: null })
  const pass = (created_at) => ({ id: 'p', category: 'ticket', created_at, updated_at: created_at })
  assert.equal(passRecorded([pass('2025-03-01T00:00:00Z')], [], '2025-09-05T20:00:00Z'), false)
  assert.equal(passRecorded([pass('2025-11-01T00:00:00Z')], [], '2025-09-05T20:00:00Z'), true)
  assert.equal(passRecorded([], [{ category: 'ticket' }], null), true)
  assert.equal(passRecorded([{ ...pass('2026-01-01T00:00:00Z'), category: 'travel' }], [{ category: 'parking' }], null), false)
})
