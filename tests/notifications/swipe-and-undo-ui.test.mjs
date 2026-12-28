// The Notification Center's swipe and Undo (V2.2 WS-B, FT-0344), rendered with the shared jsdom harness (real components, stubbed
// fetch, simulated touch pointers). Verified: swiping left dismisses and swiping right toggles read, only past 40 percent of the
// row and only for touch or pen; a short swipe, a vertical scroll and a mouse do nothing; a swipe never opens the notification; the
// Dismissed view has no swipe; every change offers Undo, and Undo sends a guarded change that names the stamp of the first one.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { json, mount, page } from '../helpers/ui/route-harness.mjs'

const A = 'd0000000-0000-4000-8000-00000000000a'
const B = 'd0000000-0000-4000-8000-00000000000b'
const AT = '2027-07-09T10:00:00.123Z'
const item = (id, over = {}) => ({
  id, category: 'show_changes', kind: 'show.changed', title: `Fixture Fest ${id.slice(-1)} moved`, body: 'Starts later.', url: `/shows/${id}`,
  reason: 'You are going to this show.', at: new Date(Date.now() - (id === A ? 2 : 3) * 3600_000).toISOString(), read: false, dismissed: false, ...over,
})
const centerPage = async () => {
  const { NotificationCenter } = await page('components/notifications/NotificationCenter.tsx')()
  const { NotificationsProvider } = await page('components/notifications/NotificationsProvider.tsx')()
  return { default: () => createElement(NotificationsProvider, { enabled: true }, createElement(NotificationCenter)) }
}

/** A center whose list is `items` and whose changes are recorded and answered like the route does. */
const routes = (items, sent, filtered = items) => ({
  '/api/notifications': (init, url) => {
    if (!init?.method) return json({ items: url.searchParams.get('filter') === 'unread' ? items.filter((i) => !i.read) : filtered, unread: items.filter((i) => !i.read).length, nextBefore: null })
    const request = JSON.parse(init.body)
    sent.push(request)
    return json({ updated: request.ids ? request.ids.length : 2, unread: 2, at: AT, ...(request.ids ? { ids: request.ids } : {}) })
  },
})

const rowOf = (view, id) => view.container.querySelector(`[data-notification-id="${id}"]`)
const surfaceOf = (view, id) => rowOf(view, id).querySelector('.swipe-surface')
/** The view switch is a group of radios under labels. */
const choose = async (view, label) => {
  const input = [...view.container.querySelectorAll('label')].find((candidate) => candidate.textContent.trim() === label)?.querySelector('input')
  assert.ok(input, `no "${label}" choice`)
  await act(async () => { input.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  await view.settle()
}
const ids = (view) => [...view.container.querySelectorAll('.notification-item')].map((row) => row.dataset.notificationId)

/** Plays a touch on a row's surface: where it starts, then the points it moves through, then where it lets go. */
async function touch(view, surface, points, { type = 'touch', width = 400, cancel = false, hold = 0, then = async () => {} } = {}) {
  surface.getBoundingClientRect = () => ({ width, height: 80, left: 0, top: 0, right: width, bottom: 80, x: 0, y: 0 })
  const fire = async (name, [x, y]) => {
    const event = new view.window.Event(name, { bubbles: true, cancelable: true })
    for (const [key, value] of Object.entries({ clientX: x, clientY: y, pointerType: type, pointerId: 1, isPrimary: true, button: 0, buttons: 1 })) Object.defineProperty(event, key, { value })
    await act(async () => { surface.dispatchEvent(event) })
  }
  await fire('pointerdown', points[0])
  if (hold) await act(async () => { await new Promise((resolve) => setTimeout(resolve, hold)) })
  for (const point of points.slice(1)) await fire('pointermove', point)
  await fire(cancel ? 'pointercancel' : 'pointerup', points.at(-1))
  await then()
  await view.settle()
}

// The harness reports no reduced-motion preference; these tests ask for it so a committed swipe acts at once instead of sliding out
// for a third of a second (the slide itself is a timer in the component, and the page is checked in a browser).
const reduced = (view) => { view.window.matchMedia = (query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) }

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

test('swiping left past 40 percent dismisses the row and offers Undo; a shorter swipe springs back and sends nothing', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B)], sent), async (view) => {
    reduced(view)
    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [200, 42]])
    assert.deepEqual(sent, [], 'a swipe of a quarter of the row does nothing')
    assert.equal(surfaceOf(view, A).style.transform, '', 'the row returns to where it was')
    assert.deepEqual(ids(view), [A, B])

    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [100, 42]])
    assert.deepEqual(sent, [{ action: 'dismiss', ids: [A] }])
    assert.deepEqual(ids(view), [B])
    assert.ok(view.has('[data-slot="undo-notice"]'))
    assert.match(view.container.querySelector('[data-slot="undo-notice"]').textContent, /Dismissed/)
  })
})

test('swiping right toggles read and the row stays; in the Unread view it leaves, as it no longer matches', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B, { read: true })], sent), async (view) => {
    reduced(view)
    await touch(view, surfaceOf(view, A), [[60, 40], [120, 41], [260, 41]])
    assert.deepEqual(sent.at(-1), { action: 'read', ids: [A] })
    assert.equal(rowOf(view, A).dataset.read, 'true')
    assert.deepEqual(ids(view), [A, B], 'a toggle keeps the row')
    await touch(view, surfaceOf(view, B), [[60, 40], [120, 41], [260, 41]])
    assert.deepEqual(sent.at(-1), { action: 'unread', ids: [B] })
    assert.equal(rowOf(view, B).dataset.read, 'false')
  })
  const unreadSent = []
  await mount(t, centerPage, routes([item(A), item(B)], unreadSent), async (view) => {
    reduced(view)
    await choose(view, 'Unread (2)')
    await touch(view, surfaceOf(view, A), [[60, 40], [120, 41], [260, 41]])
    assert.deepEqual(unreadSent.at(-1), { action: 'read', ids: [A] })
    assert.deepEqual(ids(view), [B], 'marked read, so it no longer belongs in the Unread view')
  })
})

test('a scroll, a mouse and a touch that begins on a button never swipe, and a swipe never opens the notification', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B)], sent), async (view) => {
    reduced(view)
    // Mostly vertical, then far sideways: the touch was decided as a scroll in its first pixels and stays one.
    await touch(view, surfaceOf(view, A), [[300, 40], [296, 70], [100, 72]])
    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [100, 42]], { type: 'mouse' })
    const button = rowOf(view, A).querySelector('button')
    await touch(view, button.closest('.swipe-surface'), [[300, 40], [250, 42], [100, 42]], { cancel: true })
    assert.deepEqual(sent, [])
    assert.deepEqual(ids(view), [A, B])

    // A swipe that lets go short of the commit point must not be followed by the click that opens the notification.
    const click = new view.window.MouseEvent('click', { bubbles: true, cancelable: true })
    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [210, 42]], { then: () => act(async () => { rowOf(view, A).querySelector('a').dispatchEvent(click) }) })
    assert.equal(click.defaultPrevented, true)
    assert.deepEqual(sent, [])
  })
})

test('the Dismissed view swipes right to restore, never left, and keeps a visible Restore button (WS-R, acceptance 11)', async (t) => {
  const sent = []
  const dismissed = [item(A, { dismissed: true, read: true })]
  await mount(t, centerPage, routes(dismissed, sent), async (view) => {
    reduced(view)
    await choose(view, 'Dismissed')
    assert.ok(view.has('.notification-more[aria-label="Restore: Fixture Fest a moved"]'), 'the Restore button sits where the Actions button sits')
    assert.equal(view.container.querySelectorAll('.swipe-layer').length, 1, 'only the restoring side exists')
    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [100, 42]])
    assert.deepEqual(sent, [], 'a left swipe does nothing in Dismissed')
    await touch(view, surfaceOf(view, A), [[60, 40], [120, 41], [260, 41]])
    assert.deepEqual(sent, [{ action: 'restore', ids: [A] }], 'a right swipe past 40 percent restores')
    assert.deepEqual(ids(view), [], 'the restored row leaves Dismissed')
  })
})

test('Undo puts back exactly what was changed: an unread row is restored as unread with both stamps, a read row only leaves Dismissed', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B, { read: true })], sent), async (view) => {
    await menuAction(view, 'Dismiss', 'Fixture Fest a moved')
    assert.deepEqual(ids(view), [B])
    assert.match(view.container.querySelector('[aria-live="polite"]').textContent, /Dismissed: Fixture Fest a moved\. Undo is available\./)
    await view.click('Undo')
    assert.deepEqual(sent.at(-1), { action: 'restore', ids: [A], if_dismissed_at: AT, if_read_at: AT, unread: true })
    assert.deepEqual(ids(view), [A, B], 'back in its place, newest first')
    assert.equal(rowOf(view, A).dataset.read, 'false')
    assert.equal(view.has('[data-slot="undo-notice"]'), false)

    await menuAction(view, 'Dismiss', 'Fixture Fest b moved')
    await view.click('Undo')
    assert.deepEqual(sent.at(-1), { action: 'restore', ids: [B], if_dismissed_at: AT }, 'a row that was already read keeps its read mark')
    assert.equal(rowOf(view, B).dataset.read, 'true')
  })
})

test('Undo of a read change and of Mark all read names the stamp, so later changes are left alone', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B)], sent), async (view) => {
    await menuAction(view, 'Mark read', 'Fixture Fest a moved')
    await view.click('Undo')
    assert.deepEqual(sent.at(-1), { action: 'unread', ids: [A], if_read_at: AT })
    assert.equal(rowOf(view, A).dataset.read, 'false')

    await view.click('Mark all read')
    assert.deepEqual(sent.at(-1), { action: 'read', all: true })
    assert.match(view.container.querySelector('[data-slot="undo-notice"]').textContent, /Marked 2 notifications as read/)
    assert.deepEqual([rowOf(view, A).dataset.read, rowOf(view, B).dataset.read], ['true', 'true'])
    await view.click('Undo')
    assert.deepEqual(sent.at(-1), { action: 'unread', all: true, if_read_at: AT })
    assert.deepEqual([rowOf(view, A).dataset.read, rowOf(view, B).dataset.read], ['false', 'false'])

    await menuAction(view, 'Mark read', 'Fixture Fest b moved')
    await menuAction(view, 'Mark unread', 'Fixture Fest b moved')
    await view.click('Undo')
    assert.deepEqual(sent.at(-1), { action: 'read', ids: [B] }, 'undoing "mark unread" marks read; the server only touches a row that is still unread')
  })
})

test('a change the server refuses offers no Undo, and a refused Undo says so and leaves the list as it was', async (t) => {
  const sent = []
  const base = routes([item(A), item(B)], sent)
  let refuse = false
  const failing = { '/api/notifications': (init, url) => (init?.method && refuse ? json({ error: 'Your notifications could not be updated. Try again.' }, 503) : base['/api/notifications'](init, url)) }
  await mount(t, centerPage, failing, async (view) => {
    refuse = true
    await menuAction(view, 'Dismiss', 'Fixture Fest a moved')
    assert.deepEqual(ids(view), [A, B], 'put back')
    assert.equal(view.has('[data-slot="undo-notice"]'), false)
    refuse = false
    await menuAction(view, 'Dismiss', 'Fixture Fest a moved')
    refuse = true
    await view.click('Undo')
    assert.deepEqual(ids(view), [B], 'still dismissed')
    assert.match(globalThis.routeStatesToasts.at(-1).description, /could not be updated/)
    assert.match(view.container.querySelector('[aria-live="polite"]').textContent, /Could not undo/)
  })
})

test('keyboard focus moves to the next notification when one leaves the list', async (t) => {
  await mount(t, centerPage, routes([item(A), item(B)], []), async (view) => {
    await menuAction(view, 'Dismiss', 'Fixture Fest a moved')
    assert.equal(view.window.document.activeElement, rowOf(view, B).querySelector('.notification-title'))
  })
})

test('a tip says the rows can be swiped until the member has swiped once or hides it, and it is remembered on the device', async (t) => {
  const key = 'show-tracker-notification-swipe-hint'
  await mount(t, centerPage, routes([item(A), item(B)], []), async (view) => {
    reduced(view)
    assert.match(view.container.querySelector('.notification-hint').textContent, /Swipe a notification left to dismiss it, or right to mark it read or unread/)
    await touch(view, surfaceOf(view, A), [[300, 40], [250, 42], [100, 42]])
    assert.equal(view.has('.notification-hint'), false)
    assert.equal(view.window.localStorage.getItem(key), '1')
  })
  await mount(t, centerPage, routes([item(A)], []), async (view) => {
    await view.click('Hide this tip')
    assert.equal(view.has('.notification-hint'), false)
    assert.equal(view.window.localStorage.getItem(key), '1')
  })
  await mount(t, centerPage, routes([item(A)], []), async (view) => {
    assert.equal(view.has('.notification-hint'), false, 'already seen on this device')
  }, { [key]: '1' })
})

test('pressing and holding a row is the touch screen\'s alternative to a swipe: a menu with the same two choices, needing no visible button', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B)], sent), async (view) => {
    reduced(view)
    assert.equal(view.has('[role="menu"]'), false, 'nothing is drawn until asked for')
    const click = new view.window.MouseEvent('click', { bubbles: true, cancelable: true })
    await touch(view, surfaceOf(view, A), [[300, 40], [301, 41]], { hold: 620, then: () => act(async () => { rowOf(view, A).querySelector('a').dispatchEvent(click) }) })
    assert.equal(click.defaultPrevented, true, 'letting go after a hold does not open the notification')
    const menu = view.container.querySelector('[role="menu"]')
    assert.ok(menu)
    assert.deepEqual([...menu.querySelectorAll('[role="menuitem"]')].map((button) => button.textContent.trim()), ['Mark read', 'Dismiss'])
    assert.equal(view.window.document.activeElement, menu.querySelector('[role="menuitem"]'), 'focus moves into the menu')
    assert.deepEqual(sent, [])

    await act(async () => { view.window.document.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(view.has('[role="menu"]'), false, 'Escape closes it')

    await touch(view, surfaceOf(view, A), [[300, 40]], { hold: 620 })
    const early = view.container.querySelector('[role="menuitem"]')
    await act(async () => { early.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(sent, [], 'the click that lets go of the hold is not a choice')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)) })
    const choice = [...view.container.querySelectorAll('[role="menuitem"]')].find((button) => button.textContent.trim() === 'Dismiss')
    await act(async () => { choice.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.deepEqual(sent, [{ action: 'dismiss', ids: [A] }])
    assert.deepEqual(ids(view), [B])
    assert.equal(view.has('[role="menu"]'), false, 'choosing closes it')
  })
})

test('a touch that moves before half a second is a swipe or a scroll, never a hold, and a mouse or the Dismissed view never opens the menu', async (t) => {
  await mount(t, centerPage, routes([item(A, { dismissed: true, read: true })], []), async (view) => {
    reduced(view)
    await choose(view, 'Dismissed')
    await touch(view, surfaceOf(view, A), [[300, 40]], { hold: 620 })
    assert.equal(view.has('[role="menu"]'), false)
  })
  await mount(t, centerPage, routes([item(A), item(B)], []), async (view) => {
    reduced(view)
    await touch(view, surfaceOf(view, A), [[300, 40], [296, 90]], { hold: 620 })
    await touch(view, surfaceOf(view, A), [[300, 40]], { hold: 620, type: 'mouse' })
    assert.equal(view.has('[role="menu"]'), false)
  })
})

test('Q-02: every live row has an always-visible actions button that opens the same menu; Escape returns to it, and a Dismissed row has none', async (t) => {
  const sent = []
  await mount(t, centerPage, routes([item(A), item(B)], sent), async (view) => {
    reduced(view)
    const more = (id) => rowOf(view, id).querySelector('.notification-more')
    assert.ok(more(A) && more(B), 'a button on every row, with no hover or hold needed')
    assert.equal(more(A).getAttribute('aria-label'), `Actions: ${item(A).title}`)
    assert.equal(more(A).getAttribute('aria-expanded'), 'false')
    const press = async (button) => {
      await act(async () => { button.dispatchEvent(new view.window.Event('pointerdown', { bubbles: true, cancelable: true })) })
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    }
    await press(more(A))
    const menu = view.container.querySelector('[role="menu"]')
    assert.ok(menu, 'it opens the same menu')
    assert.deepEqual([...menu.querySelectorAll('[role="menuitem"]')].map((button) => button.textContent.trim()), ['Mark read', 'Dismiss'])
    assert.equal(more(A).getAttribute('aria-expanded'), 'true')
    await press(more(A))
    assert.equal(view.has('[role="menu"]'), false, 'pressing it again closes the menu rather than reopening it')
    await press(more(A))
    await act(async () => { view.window.document.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(view.has('[role="menu"]'), false)
    assert.equal(view.window.document.activeElement, more(A), 'Escape puts focus back on the button')
    await press(more(A))
    const dismiss = [...view.container.querySelectorAll('[role="menuitem"]')].find((button) => button.textContent.trim() === 'Dismiss')
    await act(async () => { dismiss.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.deepEqual(sent, [{ action: 'dismiss', ids: [A] }])
  })
  await mount(t, centerPage, routes([item(A, { dismissed: true, read: true })], []), async (view) => {
    reduced(view)
    await choose(view, 'Dismissed')
    assert.equal(view.has('.notification-more[aria-label^="Actions"]'), false, 'a dismissed row has Restore instead of the Actions menu')
    assert.ok(view.has('.notification-more[aria-label^="Restore"]'))
  })
})

test('on a touch screen a row does not start the system text selection or copy menu, and a mouse keeps selecting (WS-R, acceptance 2)', async () => {
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../../components/notifications/notifications.css', import.meta.url), 'utf8')
  const rule = css.match(/@media \(pointer: coarse\) \{ \.swipe-surface[^}]*\}/)?.[0] ?? ''
  assert.match(rule, /-webkit-user-select: none/)
  assert.match(rule, /user-select: none/)
  assert.doesNotMatch(css.replace(rule, ''), /user-select: none/, 'only touch screens, only the swipe rows')
})

test('a held touch never starts a text selection in the row, also where the CSS does not apply, and a mouse still selects', async (t) => {
  await mount(t, centerPage, routes([item(A)], []), async (view) => {
    reduced(view)
    const surface = surfaceOf(view, A)
    const selectStart = () => {
      const event = new view.window.Event('selectstart', { bubbles: true, cancelable: true })
      rowOf(view, A).querySelector('.notification-body').dispatchEvent(event)
      return event.defaultPrevented
    }
    await touch(view, surface, [[300, 40]], { hold: 620 })
    assert.equal(selectStart(), false, 'after the finger lifts, nothing is held off')
    // Held: the selection the system would start is refused while the finger is down.
    surface.getBoundingClientRect = () => ({ width: 400, height: 80, left: 0, top: 0, right: 400, bottom: 80, x: 0, y: 0 })
    const down = new view.window.Event('pointerdown', { bubbles: true, cancelable: true })
    for (const [key, value] of Object.entries({ clientX: 300, clientY: 40, pointerType: 'touch', pointerId: 2, isPrimary: true, button: 0, buttons: 1 })) Object.defineProperty(down, key, { value })
    await act(async () => { surface.dispatchEvent(down) })
    assert.equal(selectStart(), true, 'a touch held on the row does not select its text')
    const up = new view.window.Event('pointerup', { bubbles: true, cancelable: true })
    for (const [key, value] of Object.entries({ clientX: 300, clientY: 40, pointerType: 'touch', pointerId: 2, isPrimary: true })) Object.defineProperty(up, key, { value })
    await act(async () => { surface.dispatchEvent(up) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    assert.equal(selectStart(), false)
    // A mouse press keeps ordinary selection.
    const mouse = new view.window.Event('pointerdown', { bubbles: true, cancelable: true })
    for (const [key, value] of Object.entries({ clientX: 300, clientY: 40, pointerType: 'mouse', pointerId: 3, isPrimary: true, button: 0, buttons: 1 })) Object.defineProperty(mouse, key, { value })
    await act(async () => { surface.dispatchEvent(mouse) })
    assert.equal(selectStart(), false, 'a mouse still selects text')
  })
})

test('a held touch lets go of a selection the system began, and held links do not lift for drag and drop', async (t) => {
  await mount(t, centerPage, routes([item(A)], []), async (view) => {
    reduced(view)
    const text = rowOf(view, A).querySelector('.notification-body').firstChild
    // Start a hold, select some of the row's text as the system would, and let the hold complete.
    const surface = surfaceOf(view, A)
    const down = new view.window.Event('pointerdown', { bubbles: true, cancelable: true })
    for (const [key, value] of Object.entries({ clientX: 300, clientY: 40, pointerType: 'touch', pointerId: 4, isPrimary: true, button: 0, buttons: 1 })) Object.defineProperty(down, key, { value })
    await act(async () => { surface.dispatchEvent(down) })
    const range = view.window.document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 3)
    view.window.getSelection().addRange(range)
    assert.equal(view.window.getSelection().isCollapsed, false)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 620)) })
    assert.ok(view.has('[role="menu"]'), 'pressing and holding opens the row\'s menu')
    assert.equal(String(view.window.getSelection()), '', 'and no selected text is left behind')
    assert.equal(view.window.getSelection().isCollapsed, true)
  })
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../../components/notifications/notifications.css', import.meta.url), 'utf8')
  assert.match(css, /@media \(any-pointer: coarse\) \{ \.swipe-surface a \{ -webkit-user-drag: none; \} \}/)
  assert.equal(css.match(/-webkit-user-drag/g).length, 1, 'with a mouse alone a link can still be dragged')
})
