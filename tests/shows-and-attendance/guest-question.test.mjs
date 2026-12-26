// FT-0315, the RSVP flow: "Bringing any guests?" follows the ticket question when a member selects Going. Yes opens a counter (one to
// five) that saves only on the checkmark; No and Dismiss save nothing and never touch the RSVP or the ticket answer; the question is not
// asked again for a show it was settled for in this browser, and never because a Going RSVP already exists. Rendered with the shared
// jsdom harness (tests/helpers/ui/route-harness.mjs): real components, stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useState } from 'react'
import { root, json, mount, listShow } from '../helpers/ui/route-harness.mjs'

// Loaded after the harness, which registers the TypeScript hooks.
const { GUEST_QUESTION_KEY, guestQuestionSettled, settleGuestQuestion } = await import(new URL('lib/show-guests.ts', root).href)

const SHOW_ID = '10000000-0000-4000-8000-000000000f02'
const showPage = () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId: SHOW_ID }) }))
const member = (id, name, extra = {}) => ({ userId: id, displayName: name, avatarUrl: null, username: null, ...extra })
const attendance = ({ going = false, guests = 0 } = {}) => ({
  going: [...(going ? [member('me', 'Fixture Member', guests ? { guests } : {})] : []), member('cal', 'Cal Solo')], maybe: [], not_going: [],
})
const resolved = { status: null, providerOverride: null, accessMethod: null, questionResolved: true }
const costs = { [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }) }
const button = (view, label) => [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const question = (view) => view.container.querySelector('[data-slot="guest-question"]')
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

test('Going shows the ticket question first; the guest question waits for its answer, whatever the answer is', async (t) => {
  for (const answer of ['Yes', 'Not yet', 'Dismiss']) {
    const state = server()
    await mount(t, showPage, state.routes, async (view) => {
      await view.click('Going')
      assert.ok(ticketQuestion(view), 'the ticket question comes first')
      assert.equal(question(view), null, 'the guest question is not shown beside it')
      await view.click(answer)
      assert.equal(ticketQuestion(view), null)
      assert.match(question(view).textContent, /Bringing any guests\?/, `after "${answer}"`)
      assert.deepEqual([...question(view).querySelectorAll('button')].map((b) => b.textContent.trim()), ['Yes', 'No', 'Dismiss'])
      assert.deepEqual(state.saved, [], 'asking saves nothing')
      assert.equal(state.status, 'going')
    })
  }
})

test('with no ticket question due (already answered), the guest question follows Going directly', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    assert.equal(question(view), null, 'not for a member who has not selected Going')
    await view.click('Going')
    assert.equal(ticketQuestion(view), null)
    assert.ok(question(view))
  })
})

test('Yes opens a counter at one; minus and plus stay within one to five; nothing is saved until the checkmark, then the question collapses to the saved count', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Going')
    await view.click('Yes')
    assert.match(question(view).textContent, /How many guests\?/)
    assert.equal(question(view).querySelector('.show-guests-count').textContent, '1 guest', 'starts at one')
    assert.equal(button(view, 'One fewer guest').disabled, true, 'never below one')
    for (let n = 0; n < 6; n += 1) if (!button(view, 'One more guest').disabled) await view.click('One more guest')
    assert.equal(question(view).querySelector('.show-guests-count').textContent, '5 guests')
    assert.equal(button(view, 'One more guest').disabled, true, 'five is the limit')
    await view.click('One fewer guest'); await view.click('One fewer guest')
    assert.equal(question(view).querySelector('.show-guests-count').textContent, '3 guests')
    assert.deepEqual(state.saved, [], 'the counter saves nothing by itself')
    await view.click('Save 3 guests')
    assert.deepEqual(state.saved, [3])
    assert.equal(question(view), null, 'the question collapses')
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '3 guests', 'and the saved count is shown')
    assert.equal(view.container.querySelector('.show-guests-stepper'), null, 'the plus and minus are gone after the checkmark')
    assert.ok(button(view, 'Edit guests for Guest Night'), 'a quiet Edit remains')
    await view.click('Edit guests for Guest Night')
    assert.ok(view.container.querySelector('.show-guests-stepper'), 'Edit opens the plus and minus')
    await view.click('Done editing guests')
    assert.equal(view.container.querySelector('.show-guests-stepper'), null, 'and the checkmark closes them')
    assert.match(view.container.querySelector('.show-attendance-guests').textContent, /^\+3 guests$/, 'the list is re-read')
    assert.equal(state.status, 'going')
  })
})

test('a failed save keeps the counter and says so; the RSVP stays; the checkmark tries again', async (t) => {
  const state = server({ ticket: resolved, failGuests: 1 })
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Going')
    await view.click('Yes')
    await view.click('One more guest')
    await view.click('Save 2 guests')
    assert.match(view.container.querySelector('[aria-live="polite"] .show-ticket-question-error').textContent, /Your RSVP is saved, but your guests were not/)
    assert.ok(question(view), 'the counter is still open')
    assert.equal(question(view).querySelector('.show-guests-count').textContent, '2 guests')
    assert.equal(state.status, 'going')
    assert.equal(view.container.querySelector('.show-attendance-guests'), null, 'nothing is shown as saved')
    await view.click('Save 2 guests')
    assert.deepEqual(state.saved, [2, 2])
    assert.equal(question(view), null)
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '2 guests')
  })
})

test('No closes the question and Dismiss closes it: neither saves a guest count, creates a record or changes the RSVP or the ticket answer', async (t) => {
  for (const answer of ['No', 'Dismiss']) {
    const state = server({ ticket: resolved })
    await mount(t, showPage, state.routes, async (view) => {
      await view.click('Going')
      await view.click(answer)
      assert.equal(question(view), null)
      assert.deepEqual(state.saved, [], `${answer}: no guest request at all`)
      assert.equal(state.mine, 0)
      assert.equal(state.status, 'going')
      assert.equal(view.container.querySelector('.show-guests-count'), null)
      assert.equal(view.container.querySelector('.show-attendance-guests'), null)
      assert.ok(button(view, 'Bringing guests? Guest Night'), 'the manual offer stays on the show page')
      assert.equal(view.container.querySelector('[data-status="going"]').getAttribute('aria-pressed'), 'true')
    })
  }
})

test('a question that was answered or dismissed is not asked again for that show: not after Maybe then Going, not after a reload; another show is asked', async (t) => {
  const state = server({ ticket: resolved })
  let storage = {}
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Going')
    await view.click('No')
    await view.click('Maybe')
    await view.click('Going')
    assert.equal(question(view), null, 'Maybe then Going does not ask again')
    storage = { [GUEST_QUESTION_KEY]: view.window.localStorage.getItem(GUEST_QUESTION_KEY) }
    assert.deepEqual(JSON.parse(storage[GUEST_QUESTION_KEY]), [SHOW_ID])
  })
  // A new page load of the same show, with the remembered answer.
  const again = server({ ticket: resolved })
  await mount(t, showPage, again.routes, async (view) => {
    await view.click('Going')
    assert.equal(question(view), null, 'remembered in this browser')
  }, storage)
  // The answer is per show.
  const other = server({ ticket: resolved })
  await mount(t, showPage, other.routes, async (view) => {
    await view.click('Going')
    assert.ok(question(view), 'a show the browser has no answer for is asked')
  }, { [GUEST_QUESTION_KEY]: JSON.stringify(['10000000-0000-4000-8000-0000000000aa']) })
})

test('an answered Yes is remembered too, so a later Going after the count was cleared is not asked again', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Going')
    await view.click('Yes')
    await view.click('Save 1 guest')
    await view.click('Maybe')
    assert.equal(view.container.querySelector('.show-guests'), null, 'leaving Going clears the count and the control')
    await view.click('Going')
    assert.equal(question(view), null)
    assert.equal(state.mine, 0)
  })
})

test('opening a show that already has a Going RSVP never asks; the quiet manual control stays', async (t) => {
  const state = server({ status: 'going', ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    assert.equal(question(view), null)
    assert.equal(ticketQuestion(view), null)
    assert.ok(button(view, 'Bringing guests? Guest Night'))
  })
})

test('only Going asks: Maybe, Not going and clearing the RSVP never do', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    await view.click('Maybe')
    assert.equal(question(view), null)
    await view.click('Not going')
    assert.equal(question(view), null)
    await view.click('Going')
    // Not going reopens the ticket question (DEC-126), so it comes first; the guest question follows its answer.
    assert.ok(ticketQuestion(view))
    assert.equal(question(view), null)
    await view.click('Dismiss')
    assert.ok(question(view))
    await view.click('Going')
    assert.equal(state.status, null, 'pressing Going again clears the RSVP')
    assert.equal(question(view), null, 'and the question goes with it')
  })
})

test('a browser that cannot keep the answer is not asked, rather than asked every time', async (t) => {
  const state = server({ ticket: resolved })
  await mount(t, showPage, state.routes, async (view) => {
    Object.defineProperty(view.window, 'localStorage', { get() { throw new Error('blocked') }, configurable: true })
    await view.click('Going')
    assert.equal(question(view), null)
  })
})

test('the memory is per show, bounded to the 200 most recent, and fails closed when storage cannot be read or written', () => {
  const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } } }
  const s = memory()
  assert.equal(guestQuestionSettled(s, 'a'), false)
  assert.equal(settleGuestQuestion(s, 'a'), true)
  assert.equal(guestQuestionSettled(s, 'a'), true)
  assert.equal(guestQuestionSettled(s, 'b'), false)
  for (let n = 0; n < 250; n += 1) settleGuestQuestion(s, `show-${n}`)
  const kept = JSON.parse(s.getItem(GUEST_QUESTION_KEY))
  assert.equal(kept.length, 200)
  assert.equal(kept.at(-1), 'show-249')
  assert.equal(guestQuestionSettled(s, 'a'), false, 'the oldest are forgotten')
  assert.equal(guestQuestionSettled(null, 'a'), true, 'no storage: not asked')
  assert.equal(settleGuestQuestion(null, 'a'), false)
  assert.equal(guestQuestionSettled({ getItem: () => { throw new Error('blocked') } }, 'a'), true)
  assert.equal(guestQuestionSettled({ getItem: () => 'not json' }, 'a'), true, 'unreadable memory: not asked')
  assert.equal(settleGuestQuestion({ getItem: () => null, setItem: () => { throw new Error('full') } }, 'a'), false)
})

test('a list card asks the same question and shows the saved count, but offers no manual guest button to a member who is already Going', async (t) => {
  const listPage = () => import(new URL('app/shows/ShowsPage.tsx', root).href)
  const state = server({ ticket: resolved })
  const upcoming = () => json([listShow(SHOW_ID, 'Guest Night', '15', { myStatus: state.status, myTicket: resolved, ...(state.mine ? { myGuests: state.mine } : {}), rsvps: attendance({ going: state.status === 'going', guests: state.mine }) })])
  await mount(t, listPage, { ...state.routes, '/api/shows/upcoming': upcoming, '/api/shows/past': json({ shows: [], pagination: { hasNext: false } }) }, async (view) => {
    await act(async () => { view.container.querySelector('article [data-status="going"]').click() })
    await view.settle()
    assert.ok(question(view), 'on a list card')
    await view.click('Yes')
    await view.click('One more guest')
    await view.click('Save 2 guests')
    assert.deepEqual(state.saved, [2])
    assert.equal(question(view), null)
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '2 guests', 'the saved count shows on the card')
  })
  const going = server({ status: 'going', ticket: resolved })
  const goingList = () => json([listShow(SHOW_ID, 'Guest Night', '15', { myStatus: 'going', myTicket: resolved, rsvps: attendance({ going: true }) })])
  await mount(t, listPage, { ...going.routes, '/api/shows/upcoming': goingList, '/api/shows/past': json({ shows: [], pagination: { hasNext: false } }) }, async (view) => {
    assert.equal(question(view), null, 'never asked merely because the page was opened')
    assert.equal(view.container.querySelector('.show-guests'), null, 'the "Bringing guests?" offer stays on the show page')
  })
})

test('the Event Companion ticket strip asks the same question after Going, and shows the saved count', async (t) => {
  const state = server({ ticket: resolved })
  const plan = () => import(new URL('components/companion/TicketStrip.tsx', root).href).then((module) => ({
    default: function Plan() {
      const [show, setShow] = useState(listShow(SHOW_ID, 'Guest Night', '15', { myStatus: null, myTicket: resolved }))
      return createElement(module.TicketStrip, {
        show, isPast: false, ended: false,
        onRsvp: (status) => setShow((current) => ({ ...current, myStatus: status })),
        onTicket: () => {},
        onGuests: (guests) => setShow((current) => ({ ...current, myGuests: guests })),
      })
    },
  }))
  await mount(t, plan, state.routes, async (view) => {
    assert.equal(question(view), null)
    await view.click('I’m going')
    assert.ok(question(view), 'after Going')
    await view.click('Yes')
    await view.click('Save 1 guest')
    assert.deepEqual(state.saved, [1])
    assert.equal(question(view), null)
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '1 guest')
  })
})
