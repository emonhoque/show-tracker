// One show into a calendar (FT-0398): on a card from the overflow menu, on the show page from its button, and beneath it the offer of a
// subscription, which is made only where one can be had and is never in the way. Synthetic data; no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const ID = '10000000-0000-4000-8000-0000000003f8'
const show = { id: ID, title: 'Coming Show', date_time: '2099-06-10T00:00:00Z', time_local: '20:00', city: 'City', venue: 'Hall' }
const STATUS = '/api/calendar/subscription'
const status = (body) => ({ [STATUS]: () => json(body) })

async function host(t, props, routes, run) {
  const load = async () => {
    const { ShowActions, ShowActionsMenu } = await import(new URL('components/ShowActions.tsx', root).href)
    const { page, ...rest } = props
    const shared = { show, isPast: false, onCopyInfo() {}, onCopyLink() {}, ...rest }
    return { default: () => (page ? createElement(ShowActions, { hasLineup: true, ...shared }) : createElement(ShowActionsMenu, { detailHref: `/shows/${ID}`, ...shared })) }
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const act1 = async (node, type) => {
      await act(async () => node.dispatchEvent(type === 'key'
        ? new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        : new view.window.MouseEvent('click', { bubbles: true, cancelable: true })))
      await view.settle()
    }
    const named = (label) => [...doc.querySelectorAll('button, [role="menuitem"]')].filter((node) => node.textContent.trim() === label).at(-1)
    await run({
      view, doc, named,
      menu: async () => { await act1(doc.querySelector('button[aria-label^="More options"]'), 'key'); return [...doc.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim()) },
      press: (label) => act1(named(label)),
      dialogs: () => [...doc.querySelectorAll('[role="dialog"]')].map((node) => node.textContent),
      asked: () => view.requests.filter((path) => path === STATUS).length,
    })
  })
}

test('a card has it in the menu, for a show still to come; the subscription is asked about only once the dialog is open', async (t) => {
  await host(t, {}, status({ available: true, active: false }), async ({ menu, press, dialogs, asked }) => {
    assert.deepEqual((await menu()).slice(0, 3), ['Open show page', 'Add to calendar', 'Copy info'])
    assert.equal(asked(), 0)
    await press('Add to calendar')
    assert.match(dialogs()[0], /Add to calendar.*Coming Show.*Google Calendar.*Download \.ics file.*Or let your calendar follow along/)
    assert.equal(asked(), 1)
    await press('Subscribe')
    assert.match(dialogs().at(-1), /Turn on subscription/)
    await press('Not now')
    assert.match(dialogs()[0], /Google Calendar/, 'saying no leaves the one show to be added')
  })
  await host(t, { isPast: true }, {}, async ({ menu }) => assert.ok(!(await menu()).includes('Add to calendar')))
})

test('the show page keeps its own button, and its menu does not repeat it', async (t) => {
  await host(t, { page: true }, status({ available: true, active: true, last_fetched_at: null }), async ({ menu, press, dialogs, named }) => {
    assert.ok(!(await menu()).includes('Add to calendar'))
    assert.ok(named('Calendar'))
    await press('Calendar')
    assert.match(dialogs().at(-1), /Google Calendar.*Calendar sync is on/)
    assert.equal(named('Subscribe'), undefined, 'nobody is offered what they have')
  })
})

test('where no subscription can be had nothing is said about one, and adding the show works', async (t) => {
  for (const [why, routes] of [
    ['not switched on', status({ available: false, active: false })],
    ['the demo', { [STATUS]: () => json({ error: 'Not in the demo', demo: true }, 403) }],
  ]) {
    await host(t, { page: true }, routes, async ({ press, dialogs }) => {
      await press('Calendar')
      assert.match(dialogs()[0], /Google Calendar/, why)
      assert.doesNotMatch(dialogs()[0], /follow along|sync is on|Not in the demo/, why)
    })
  }
})

test('subscribed from the offer: both windows close, since the show needs no entry of its own any more', async (t) => {
  await host(t, {}, { [STATUS]: (init) => json({ available: true, active: init?.method === 'POST', ...(init?.method === 'POST' ? { url: 'https://calendar.example/s/abc' } : {}) }) }, async ({ menu, press, dialogs }) => {
    await menu()
    await press('Add to calendar')
    await press('Subscribe')
    await press('Turn on subscription')
    assert.match(dialogs().at(-1), /Your calendar link is ready/)
    await press('Done')
    assert.deepEqual(dialogs(), [])
  })
})
