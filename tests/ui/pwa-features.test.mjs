// G-24 (Phase 9, WP-07): the installed-app pull-to-refresh gesture. The old implementation put its touch handlers on a
// childless `pointer-events-none` overlay, which can never receive a touch, so the gesture never fired. The hook now
// listens on `document`, ignores a pull that belongs to another control, and releases every listener when the page goes.
// Synthetic DOM only; a real installed iPhone or Android device still has to confirm the feel (Phase 9 device checks).
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { usePWAFeatures } = await import('../../lib/usePWAFeatures.ts')
const { createRoot } = await import('react-dom/client')

function mount({ standalone = true } = {}) {
  const env = installDom({ html: '<div id="root"></div><main id="page"><p id="content">Shows</p></main>' })
  const { window } = env
  window.matchMedia = (query) => ({
    matches: standalone && query === '(display-mode: standalone)',
    addEventListener() {}, removeEventListener() {},
  })
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true })
  const counts = {}
  for (const method of ['addEventListener', 'removeEventListener']) {
    const original = window.document[method].bind(window.document)
    window.document[method] = (type, ...rest) => { counts[`${method}:${type}`] = (counts[`${method}:${type}`] ?? 0) + 1; return original(type, ...rest) }
  }
  let unmounted = false
  const seen = { state: null }
  function Probe({ refresh }) {
    const feature = usePWAFeatures(refresh)
    seen.state = feature
    return null
  }
  const container = window.document.getElementById('root')
  const root = createRoot(container)
  const render = (refresh) => act(async () => { root.render(createElement(Probe, { refresh })) })
  const touch = async (type, y, target = window.document.getElementById('content')) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientY: y }] })
    await act(async () => { target.dispatchEvent(event) })
    return event
  }
  return { env, window, counts, seen, render, touch, unmount: async () => { if (unmounted) return; unmounted = true; await act(async () => { root.unmount() }) } }
}

test('a pull of at least 80px from the top refreshes once, and the touchmove is taken over', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    await view.render(() => { refreshes += 1 })
    assert.equal(view.seen.state.isPWA, true)
    await view.touch('touchstart', 100)
    const move = await view.touch('touchmove', 210)
    assert.equal(move.defaultPrevented, true, 'a pull from the very top suppresses the browser overscroll')
    assert.equal(view.seen.state.pullToRefreshState.pullDistance, 110)
    await view.touch('touchend', 210)
    assert.equal(refreshes, 1)
    assert.equal(view.seen.state.pullToRefreshState.isRefreshing, true)
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('a short pull resets without refreshing', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 150)
    await view.touch('touchend', 150)
    assert.equal(refreshes, 0)
    assert.equal(view.seen.state.pullToRefreshState.pullDistance, 0)
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('an ordinary scroll is never taken over: a page already scrolled down ignores the gesture', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    await view.render(() => { refreshes += 1 })
    view.window.scrollY = 300
    await view.touch('touchstart', 100)
    const move = await view.touch('touchmove', 260)
    await view.touch('touchend', 260)
    assert.equal(move.defaultPrevented, false)
    assert.equal(refreshes, 0)
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('a pull that starts upward, or inside a dialog or a field, is the control\'s own gesture', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    await view.render(() => { refreshes += 1 })
    const doc = view.window.document
    const dialog = doc.createElement('div'); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('data-state', 'open')
    const field = doc.createElement('textarea')
    doc.body.append(field)
    await view.touch('touchstart', 100, field)
    const inField = await view.touch('touchmove', 240, field)
    await view.touch('touchend', 240, field)
    assert.equal(inField.defaultPrevented, false)
    doc.body.append(dialog)
    await view.touch('touchstart', 100)
    const withDialog = await view.touch('touchmove', 240)
    await view.touch('touchend', 240)
    assert.equal(withDialog.defaultPrevented, false, 'no gesture while a dialog is open')
    dialog.remove()
    await view.touch('touchstart', 200)
    const upward = await view.touch('touchmove', 120)
    await view.touch('touchend', 120)
    assert.equal(upward.defaultPrevented, false)
    assert.equal(refreshes, 0)
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('the newest onRefresh is used without re-registering listeners', async () => {
  const calls = []
  const view = mount({})
  try {
    await view.render(() => calls.push('first'))
    const registered = view.counts['addEventListener:touchstart']
    await view.render(() => calls.push('second'))
    assert.equal(view.counts['addEventListener:touchstart'], registered, 'a new callback must not re-register the listeners')
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.deepEqual(calls, ['second'])
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('every listener is removed on unmount and a later touch does nothing', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    await view.render(() => { refreshes += 1 })
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      assert.equal(view.counts[`addEventListener:${type}`], 1, `${type} added once`)
    }
    await view.unmount()
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      assert.equal(view.counts[`removeEventListener:${type}`], 1, `${type} removed`)
    }
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 0)
  } finally {
    view.env.restore()
  }
})

test('outside an installed app no listener is registered at all', async () => {
  const view = mount({ standalone: false })
  try {
    await view.render(() => {})
    assert.equal(view.seen.state.isPWA, false)
    assert.equal(view.counts['addEventListener:touchstart'], undefined)
  } finally {
    await view.unmount()
    view.env.restore()
  }
})
