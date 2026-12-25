// Notifications: the Notification Center page and Settings → Notifications, rendered with the shared jsdom harness (real components,
// stubbed fetch, no network). Verified: unread is marked in text, not colour alone; each notification says why it was received and
// links to what it is about; marking, dismissing and "mark all read" call the API with exactly what the member chose and put the
// list back when a save fails; the empty and failed states offer a way forward; Settings offers the three member categories (not
// the reserved ones), saves each switch at once, validates quiet hours before asking, explains why push is unavailable on this
// device, and in the demo changes nothing.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, failure, page } from '../helpers/ui/route-harness.mjs'

const A = 'd0000000-0000-4000-8000-00000000000a'
const B = 'd0000000-0000-4000-8000-00000000000b'
const item = (id, over = {}) => ({
  id, category: 'show_changes', kind: 'show.changed', title: `Fixture Fest ${id.slice(-1)} moved`, body: 'Starts later.', url: `/shows/${id}`,
  reason: 'You are going to this show.', at: new Date(Date.now() - 2 * 3600_000).toISOString(), read: false, dismissed: false, ...over,
})
const center = page('components/notifications/NotificationCenter.tsx')
// The signed-in layout mounts the provider that holds the unread count around every page (app/layout.tsx), so the Center is rendered inside it.
const centerPage = async () => {
  const { NotificationCenter } = await center()
  const { NotificationsProvider } = await page('components/notifications/NotificationsProvider.tsx')()
  return { default: () => createElement(NotificationsProvider, { enabled: true }, createElement(NotificationCenter)) }
}
const settingsPage = async () => ({ default: (await page('components/notifications/NotificationSettings.tsx')()).NotificationSettings })

const body = (init) => JSON.parse(init.body)
const listRoute = (items, unread = items.filter((i) => !i.read).length) => () => json({ items, unread, nextBefore: null })

/** The row's one set of controls (WS-R): open its Actions menu, then choose from it. */
async function menuAction(view, name, title) {
  const more = view.container.querySelector(`.notification-more[aria-label="Actions: ${title}"]`)
  assert.ok(more, `no Actions button for "${title}"`)
  await act(async () => { more.dispatchEvent(new view.window.Event('pointerdown', { bubbles: true, cancelable: true })) })
  await act(async () => { more.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  const choice = [...view.container.querySelectorAll('[role="menuitem"]')].find((button) => button.textContent.trim() === name)
  assert.ok(choice, `no "${name}" in the menu of "${title}"`)
  await act(async () => { choice.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  await view.settle()
}

test('the Center lists notifications newest first, marks unread in words, says only what the notification does not, and links to the subject', async (t) => {
  await mount(t, centerPage, { '/api/notifications': listRoute([item(A), item(B, { read: true, category: 'show_reminders', reason: 'You answered Maybe for this show.' })]) }, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'Notifications')
    const rows = [...view.container.querySelectorAll('.notification-item')]
    assert.equal(rows.length, 2)
    assert.match(rows[0].textContent, /Unread/)
    assert.doesNotMatch(rows[1].textContent, /Unread/)
    assert.equal(rows[0].dataset.read, 'false')
    assert.doesNotMatch(rows[0].textContent, /You are going to this show/, 'a reason that only restates the notification is not repeated under it')
    assert.doesNotMatch(rows[0].textContent, /Show changes/, 'the category icon says the category; no label repeats it')
    assert.match(rows[1].textContent, /You answered Maybe for this show\./, 'a reason that adds context is shown')
    assert.equal(rows[0].querySelector('a').getAttribute('href'), `/shows/${A}`)
    assert.ok(view.has('[aria-label="Actions: Fixture Fest a moved"]'))
    assert.equal(view.has('.notification-actions'), false, 'one set of controls: no second, hover-only set of buttons (WS-R)')
    assert.equal(view.container.querySelector('[role="status"]').textContent, '1 unread notification')
  })
})

test('marking one read, dismissing, and marking all read send exactly that, and a refused save puts the list back with the reason', async (t) => {
  const sent = []
  const routes = { '/api/notifications': (init) => {
    if (!init?.method) return json({ items: [item(A), item(B)], unread: 2, nextBefore: null })
    sent.push(body(init))
    return sent.length === 3 ? json({ error: 'Your notifications could not be updated. Try again.' }, 503) : json({ updated: 1, unread: 1 })
  } }
  await mount(t, centerPage, routes, async (view) => {
    await menuAction(view, 'Mark read', 'Fixture Fest a moved')
    assert.deepEqual(sent[0], { action: 'read', ids: [A] })
    assert.equal(view.container.querySelectorAll('.notification-item')[0].dataset.read, 'true')
    await menuAction(view, 'Dismiss', 'Fixture Fest b moved')
    assert.deepEqual(sent[1], { action: 'dismiss', ids: [B] })
    assert.equal(view.container.querySelectorAll('.notification-item').length, 1, 'a dismissed notification leaves the main list')
    await view.click('Mark all read')
    assert.deepEqual(sent[2], { action: 'read', all: true })
    assert.match(globalThis.routeStatesToasts.at(-1).description, /could not be updated/, 'said beside the member, not above the list')
    assert.equal(view.container.querySelectorAll('.notification-item').length, 1)
  })
})

test('the Center shows a plain empty state with a way to the settings, and a failure with a retry', async (t) => {
  await mount(t, centerPage, { '/api/notifications': listRoute([]) }, async (view) => {
    assert.match(view.text(), /No notifications yet/)
    assert.ok(view.has('button'), 'the empty state offers the settings')
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent === 'Notification settings'))
  })
  await mount(t, centerPage, { '/api/notifications': failure }, async (view) => {
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Could not load your notifications/)
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent === 'Try again'))
  })
})

const choices = (over = {}) => ({
  categories: [
    { id: 'show_changes', label: 'Show changes', description: 'A show you are going to moves or changes venue.', inApp: true, push: true },
    { id: 'show_reminders', label: 'Show reminders', description: 'A reminder before a show you are going to.', inApp: true, push: true },
    { id: 'achievements', label: 'Achievements', description: 'Badges and medals you unlock.', inApp: true, push: false },
  ],
  settings: { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/New_York', reminderLead: 'evening_before', lockScreenDetails: true },
  reminderLeads: [{ id: 'evening_before', label: 'The evening before', summary: '6:00 PM the day before' }, { id: 'morning_of', label: 'The morning of the show', summary: '9:00 AM on the day' }, { id: 'off', label: 'No reminders', summary: 'Never' }],
  ...over,
})
const settingsRoutes = (saved, over = {}, pushInfo = { configured: true, publicKey: 'B'.repeat(87), devices: [] }) => ({
  '/api/notifications/preferences': (init) => {
    if (!init?.method) return json(choices(over))
    saved.push(body(init))
    return json(choices(over))
  },
  '/api/notifications/push': () => json(pushInfo),
})

test('Settings offers the three member categories with an in-app and a push switch each, and saves a switch at once', async (t) => {
  const saved = []
  await mount(t, settingsPage, settingsRoutes(saved), async (view) => {
    const names = [...view.container.querySelectorAll('.notification-category-name')].map((el) => el.childNodes[0].textContent.trim())
    assert.deepEqual(names, ['Show changes', 'Show reminders', 'Achievements'])
    assert.equal(view.container.querySelectorAll('.notification-categories [role="switch"]').length, 6)
    assert.equal(view.container.querySelector('[aria-label="Achievements, push to your devices"]').getAttribute('aria-checked'), 'false')
    await view.click('Show changes, push to your devices')
    assert.deepEqual(saved[0], { categories: [{ id: 'show_changes', inApp: true, push: false }] })
    await view.click('Achievements, in the app')
    assert.deepEqual(saved[1], { categories: [{ id: 'achievements', inApp: false, push: false }] })
  })
})

test('Settings saves the reminder timing and the lock-screen choice, and checks quiet hours before asking the server', async (t) => {
  const saved = []
  await mount(t, settingsPage, settingsRoutes(saved), async (view) => {
    const select = view.container.querySelector('select')
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(select, 'morning_of')
      select.dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.equal(saved[0].settings.reminderLead, 'morning_of')
    assert.equal(saved[0].settings.quietStart, '22:00')

    const lock = [...view.container.querySelectorAll('[role="switch"]')].at(-1)
    await act(async () => { lock.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.equal(saved[1].settings.lockScreenDetails, false)

    const [from, until] = view.container.querySelectorAll('input[type="time"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(until, '22:00')
      until.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await view.settle()
    assert.equal(from.value, '22:00')
    await view.click('Save quiet hours')
    assert.match(view.container.querySelector('[role="alert"]').textContent, /different start and end/)
    assert.equal(saved.length, 2, 'nothing was sent for an invalid span')
  })
})

test('the empty Center says only badges arrive until scheduled notifications are switched on, then names every kind', async (t) => {
  await mount(t, centerPage, { '/api/notifications': () => json({ items: [], unread: 0, nextBefore: null, scheduled: false }) }, async (view) => {
    assert.match(view.text(), /Badges you earn appear here\. Show changes and reminders will appear here once they become available/)
    assert.doesNotMatch(view.text(), /a reminder is due/)
  })
  await mount(t, centerPage, { '/api/notifications': () => json({ items: [], unread: 0, nextBefore: null, scheduled: true }) }, async (view) => {
    assert.match(view.text(), /Show changes, reminders and badges you earn appear here/)
  })
})

test('Settings no longer carries a Coming soon notice or Soon marks, whether or not the scheduled job runs', async (t) => {
  for (const scheduled of [false, true]) {
    await mount(t, settingsPage, settingsRoutes([], { scheduled }, { configured: false, publicKey: null, devices: [] }), async (view) => {
      assert.equal(view.container.querySelector('.notification-soon'), null)
      assert.doesNotMatch(view.container.querySelector('.notification-settings').textContent, /Coming soon|Soon\b/)
      assert.match(view.container.querySelector('.notification-push-state').textContent, /Push notifications are currently unavailable/)
      assert.ok(view.has('.notification-categories'), 'every category is still there')
    })
  }
})

test('Settings explains why push is unavailable on this device and never offers to turn it on there', async (t) => {
  await mount(t, settingsPage, settingsRoutes([], {}, { configured: false, publicKey: null, devices: [] }), async (view) => {
    assert.match(view.container.querySelector('.notification-push-state').textContent, /Push notifications are currently unavailable/)
    assert.equal([...view.container.querySelectorAll('button')].some((b) => /Turn on for this device/.test(b.textContent)), false)
    assert.ok(view.has('.notification-categories'), 'the history choices still work')
  })
  // A browser without the Push API (jsdom has none) is told so in plain words, with the Center still working.
  await mount(t, settingsPage, settingsRoutes([]), async (view) => {
    assert.match(view.container.querySelector('.notification-push-state').textContent, /cannot receive push/)
  })
})

test('Settings lists the member\'s devices with a way to remove each, and never shows an address or key', async (t) => {
  const removed = []
  const routes = settingsRoutes([], {}, { configured: true, publicKey: 'B'.repeat(87), devices: [{ id: A, label: 'Chrome on Windows', digest: 'f'.repeat(64), createdAt: '2027-07-01T00:00:00Z', lastSuccessAt: null }] })
  routes['/api/notifications/push'] = (init) => {
    if (init?.method === 'DELETE') { removed.push(body(init)); return json({ removed: 1 }) }
    return json({ configured: true, publicKey: 'B'.repeat(87), devices: [{ id: A, label: 'Chrome on Windows', digest: 'f'.repeat(64), createdAt: '2027-07-01T00:00:00Z', lastSuccessAt: null }] })
  }
  await mount(t, settingsPage, routes, async (view) => {
    assert.match(view.container.querySelector('.notification-device').textContent, /Chrome on Windows/)
    assert.match(view.container.querySelector('.notification-device').textContent, /not notified yet/)
    assert.doesNotMatch(view.text(), /fcm\.googleapis|https:\/\//)
    await view.click('Remove Chrome on Windows')
    assert.deepEqual(removed, [{ id: A }])
  })
})

test('in the demo Settings explains there is no push and every control is disabled', async (t) => {
  const saved = []
  await mount(t, settingsPage, settingsRoutes(saved, { demo: true }, { configured: false, publicKey: null, devices: [], demo: true }), async (view) => {
    assert.match(view.container.querySelector('.notification-push-state').textContent, /not available in the demo/)
    const controls = [...view.container.querySelectorAll('[role="switch"], select, input[type="time"]')]
    assert.ok(controls.length >= 8)
    assert.equal(controls.every((control) => control.disabled), true)
    assert.deepEqual(saved, [])
  })
})
