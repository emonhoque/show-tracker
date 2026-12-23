// FT-0315 on the screen: the member's own guest control on the show page, "+2" beside a name, and the guests total beside (never inside)
// the Going count. Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real components, stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, listShow } from '../helpers/ui/route-harness.mjs'

const SHOW_ID = '10000000-0000-4000-8000-000000000f01'
const showPage = () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId: SHOW_ID }) }))
const member = (id, name, extra = {}) => ({ userId: id, displayName: name, avatarUrl: null, username: null, ...extra })
const attendance = (mine = 0) => ({
  going: [member('me', 'Fixture Member', mine ? { guests: mine } : {}), member('ben', 'Ben Guestful', { guests: 2 }), member('cal', 'Cal Solo')],
  maybe: [member('dee', 'Dee Maybe')], not_going: [],
})
const upcoming = (extra = {}) => listShow(SHOW_ID, 'Guest Night', '15', { myStatus: 'going', rsvps: attendance(), ...extra })
const guestsUrl = `/api/shows/${SHOW_ID}/guests`
const rsvpsUrl = `/api/rsvps/${SHOW_ID}`
const costs = { [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }) }
const button = (view, label) => [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)

test('the show page lists "+2" beside the name and the guests total beside the Going count; Maybe members and the count itself are unchanged', async (t) => {
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json(upcoming()), ...costs }, async (view) => {
    const going = view.container.querySelector('.show-attendance-group')
    assert.match(going.querySelector('.show-attendance-label').textContent, /Going \(3\)/, 'guests are not in the Going count')
    assert.match(going.querySelector('.show-attendance-guests').textContent, /^\+2 guests$/)
    const items = [...going.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim())
    assert.match(items[1], /Ben Guestful\+2, bringing 2 guests/)
    assert.doesNotMatch(items[2], /\+\d/, 'a member without guests shows nothing')
    const groups = [...view.container.querySelectorAll('.show-attendance-group')]
    assert.equal(groups[1].querySelector('.show-attendance-guests'), null, 'only the Going group carries a guest total')
    assert.equal(view.container.querySelector('.show-attendance-label').closest('.show-attendance').getAttribute('data-variant'), 'detailed')
  })
})

test('a Going member adds, changes and clears guests; each press saves, the list re-reads, and a failed save says so without changing the count', async (t) => {
  const saved = []
  let mine = 0
  let fail = false
  const routes = {
    [`/api/shows/${SHOW_ID}`]: () => json(upcoming()),
    [guestsUrl]: (init) => {
      const body = JSON.parse(init.body)
      saved.push(body.guests)
      if (fail) return json({ error: 'Guest counts can no longer change.' }, 409)
      mine = body.guests
      return json({ guests: mine })
    },
    [rsvpsUrl]: () => json(attendance(mine)),
    ...costs,
  }
  globalThis.routeStatesToasts = []
  await mount(t, showPage, routes, async (view) => {
    assert.ok(button(view, 'Bringing guests? Guest Night'), 'offered quietly while the member is Going')
    assert.equal(view.container.querySelector('.show-guests-stepper'), null)
    await view.click('Bringing guests? Guest Night')
    assert.deepEqual(saved, [1])
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '1 guest')
    assert.match(view.container.querySelector('.show-attendance-guests').textContent, /\+3 guests/, 'the list is re-read: 1 + 2')
    await view.click('One more guest')
    await view.click('One more guest')
    await view.click('One more guest')
    await view.click('One more guest')
    assert.deepEqual(saved, [1, 2, 3, 4, 5])
    assert.equal(button(view, 'One more guest').getAttribute('aria-disabled'), 'true', 'five is the limit')
    await view.click('One more guest')
    assert.equal(saved.length, 5, 'and a press beyond it sends nothing')
    await view.click('One fewer guest')
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '4 guests')
    fail = true
    await view.click('One fewer guest')
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '4 guests', 'a failed save keeps the shown count')
    assert.deepEqual(globalThis.routeStatesToasts.at(-1), { title: 'Guests not saved', description: 'Guest counts can no longer change.', type: 'error', duration: 4000 })
    fail = false
    for (let n = 3; n >= 0; n--) await view.click('One fewer guest')
    assert.equal(saved.at(-1), 0, 'zero clears the count')
    assert.ok(button(view, 'Bringing guests? Guest Night'), 'back to the quiet offer')
    assert.match(view.container.querySelector('.show-attendance-guests').textContent, /^\+2 guests$/, 'only Ben\'s two remain')
  })
  delete globalThis.routeStatesToasts
})

test('the control exists only for a Going member within the window: not for Maybe, not without an RSVP, not long after the show; the list still shows past counts', async (t) => {
  for (const status of ['maybe', 'not_going', null]) {
    await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json(upcoming({ myStatus: status })), ...costs }, async (view) => {
      assert.equal(view.container.querySelector('.show-guests'), null, String(status))
    })
  }
  const past = upcoming({ date_time: '2020-01-15T01:00:00Z' })
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json(past), ...costs }, async (view) => {
    assert.equal(view.container.querySelector('.show-guests'), null, 'read-only after the 24 hours')
    assert.match(view.container.querySelector('.show-attendance-guests').textContent, /\+2 guests/, 'the count stays readable on a past show')
  })
  const justStarted = upcoming({ date_time: new Date(Date.now() - 3 * 3_600_000).toISOString() })
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json(justStarted), ...costs }, async (view) => {
    assert.ok(button(view, 'Bringing guests? Guest Night'), 'still editable on the day of the show')
  })
})

test('stopping being Going removes the control and the member\'s own count at once', async (t) => {
  const routes = {
    [`/api/shows/${SHOW_ID}`]: json(upcoming({ myGuests: 3, rsvps: attendance(3) })),
    '/api/rsvp': json({ ok: true }),
    [rsvpsUrl]: json({ going: [member('ben', 'Ben Guestful', { guests: 2 })], maybe: [member('me', 'Fixture Member')], not_going: [] }),
    ...costs,
  }
  await mount(t, showPage, routes, async (view) => {
    assert.equal(view.container.querySelector('.show-guests-count').textContent, '3 guests')
    await act(async () => { view.container.querySelector('[data-status="maybe"]').click() })
    await view.settle()
    assert.equal(view.container.querySelector('.show-guests'), null)
    assert.doesNotMatch(view.text(), /Fixture Member\+/)
  })
})
