// G-24 (Phase 9, WP-07): the installed-app pull-to-refresh gesture. The old implementation put its touch handlers on a
// childless `pointer-events-none` overlay, which can never receive a touch, so the gesture never fired. The hook now
// listens on `document`, decides each touch's direction once, leaves anything that is not a mostly-downward pull from the
// very top to the browser, and releases every listener when the page goes.
// Synthetic DOM only; a real installed iPhone or Android device still has to confirm the feel (Phase 9 device checks).
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { usePWAFeatures } = await import('../../lib/usePWAFeatures.ts')
const { createRoot } = await import('react-dom/client')

function mount({ standalone = true, matchMedia = true } = {}) {
  const env = installDom({ html: '<div id="root"></div><header id="header"><button id="menu">Menu</button></header><main id="page"><p id="content">Shows</p></main>' })
  const { window } = env
  const media = { standalone, handlers: new Set() }
  if (matchMedia) {
    window.matchMedia = (query) => ({
      get matches() { return media.standalone && query === '(display-mode: standalone)' },
      addEventListener(_type, handler) { media.handlers.add(handler) },
      removeEventListener(_type, handler) { media.handlers.delete(handler) },
    })
  } else {
    delete window.matchMedia
  }
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true })
  const counts = {}
  for (const method of ['addEventListener', 'removeEventListener']) {
    const original = window.document[method].bind(window.document)
    window.document[method] = (type, ...rest) => { counts[`${method}:${type}`] = (counts[`${method}:${type}`] ?? 0) + 1; return original(type, ...rest) }
  }
  const seen = { state: null }
  function Probe({ refresh }) {
    seen.state = usePWAFeatures(refresh)
    return null
  }
  const container = window.document.getElementById('root')
  let root = createRoot(container)
  let mounted = true
  const render = (refresh) => act(async () => { root.render(createElement(Probe, { refresh })) })
  // `touches` is how many fingers are down after the event; `at` is the first finger.
  const touch = async (type, y, { x = 0, target = window.document.getElementById('content'), touches = 1 } = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    const list = type === 'touchend' || type === 'touchcancel'
      ? Array.from({ length: Math.max(0, touches - 1) }, () => ({ clientX: x, clientY: y }))
      : Array.from({ length: touches }, () => ({ clientX: x, clientY: y }))
    Object.defineProperty(event, 'touches', { value: list })
    await act(async () => { target.dispatchEvent(event) })
    return event
  }
  const unmount = async () => { if (!mounted) return; mounted = false; await act(async () => { root.unmount() }) }
  const remount = async () => { await unmount(); root = createRoot(container); mounted = true }
  const setStandalone = async (value) => {
    media.standalone = value
    await act(async () => { for (const handler of [...media.handlers]) handler() })
  }
  return { env, window, counts, seen, render, touch, unmount, remount, setStandalone, pulled: () => seen.state.pullToRefreshState }
}

async function withView(options, body) {
  const view = mount(options)
  try {
    await body(view)
  } finally {
    await view.unmount()
    view.env.restore()
  }
}

function addScroller(view, { scrollTop = 0, overflowY = 'auto', overscroll = '', overflowX = '', scrollWidth = 0 } = {}) {
  const doc = view.window.document
  const scroller = doc.createElement('div')
  scroller.id = `scroller-${Math.random().toString(16).slice(2)}`
  const child = doc.createElement('span')
  scroller.append(child)
  doc.body.append(scroller)
  Object.defineProperty(scroller, 'scrollHeight', { value: 600, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { value: 200, configurable: true })
  Object.defineProperty(scroller, 'scrollWidth', { value: scrollWidth || 200, configurable: true })
  Object.defineProperty(scroller, 'clientWidth', { value: 200, configurable: true })
  scroller.scrollTop = scrollTop
  Object.defineProperty(scroller, 'scrollTop', { value: scrollTop, configurable: true, writable: true })
  // jsdom's computed style does not know overscroll-behavior, so describe the scroller's style directly.
  const real = view.window.getComputedStyle.bind(view.window)
  view.window.getComputedStyle = (node, ...rest) => node === scroller
    ? { overflowY, overflowX, overscrollBehaviorY: overscroll || 'auto' }
    : real(node, ...rest)
  return { scroller, child }
}

test('a pull of at least 80px from the top refreshes once, and the touchmove is taken over', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    assert.equal(view.seen.state.isPWA, true)
    await view.touch('touchstart', 100)
    const move = await view.touch('touchmove', 210)
    assert.equal(move.defaultPrevented, true, 'a pull from the very top suppresses the browser overscroll')
    assert.equal(view.pulled().pullDistance, 110)
    await view.touch('touchend', 210)
    assert.equal(refreshes, 1)
    assert.equal(view.pulled().isRefreshing, true)
  })
})

test('a short pull resets without refreshing', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 150)
    await view.touch('touchend', 150)
    assert.equal(refreshes, 0)
    assert.equal(view.pulled().pullDistance, 0)
    assert.equal(view.pulled().isPulling, false)
  })
})

test('an ordinary scroll is never taken over: a page already scrolled down ignores the gesture', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    view.window.scrollY = 300
    await view.touch('touchstart', 100)
    const move = await view.touch('touchmove', 260)
    await view.touch('touchend', 260)
    assert.equal(move.defaultPrevented, false)
    assert.equal(refreshes, 0)
  })
})

test('the page scrolling away from the top mid-gesture ends the pull', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    const first = await view.touch('touchmove', 160)
    assert.equal(first.defaultPrevented, true)
    view.window.scrollY = 40
    const second = await view.touch('touchmove', 260)
    await view.touch('touchend', 260)
    assert.equal(second.defaultPrevented, false)
    assert.equal(refreshes, 0)
    assert.equal(view.pulled().isPulling, false)
  })
})

test('a pull that starts upward, or inside a dialog or a field, is the control\'s own gesture', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const doc = view.window.document
    const dialog = doc.createElement('div'); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('data-state', 'open')
    const field = doc.createElement('textarea')
    doc.body.append(field)
    await view.touch('touchstart', 100, { target: field })
    const inField = await view.touch('touchmove', 240, { target: field })
    await view.touch('touchend', 240, { target: field })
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
  })
})

test('a mostly horizontal swipe with incidental downward drift stays native, even if it later goes straight down', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100, { x: 40 })
    const sideways = await view.touch('touchmove', 160, { x: 200 }) // 160px across, 60px down
    assert.equal(sideways.defaultPrevented, false)
    assert.equal(view.pulled().isPulling, false, 'the indicator never starts for a horizontal swipe')
    const later = await view.touch('touchmove', 330, { x: 200 }) // now it travels straight down
    assert.equal(later.defaultPrevented, false, 'the decision is made once for the whole touch')
    await view.touch('touchend', 330, { x: 200 })
    assert.equal(refreshes, 0)
    assert.equal(view.pulled().pullDistance, 0)
  })
})

test('a diagonal drag is not claimed, but a firm vertical pull after small sideways wobble is', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100, { x: 100 })
    const diagonal = await view.touch('touchmove', 160, { x: 160 }) // 45 degrees
    assert.equal(diagonal.defaultPrevented, false)
    await view.touch('touchend', 160, { x: 160 })

    await view.touch('touchstart', 100, { x: 100 })
    const wobble = await view.touch('touchmove', 104, { x: 106 }) // under the slop: undecided, never prevented
    assert.equal(wobble.defaultPrevented, false)
    const pull = await view.touch('touchmove', 230, { x: 118 })
    assert.equal(pull.defaultPrevented, true)
    await view.touch('touchend', 230, { x: 118 })
    assert.equal(refreshes, 1)
  })
})

test('a gesture that starts upward and later moves down past its start is never a pull', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 200)
    const up = await view.touch('touchmove', 160)
    assert.equal(up.defaultPrevented, false)
    const down = await view.touch('touchmove', 340)
    assert.equal(down.defaultPrevented, false)
    await view.touch('touchend', 340)
    assert.equal(refreshes, 0)
    assert.equal(view.pulled().isPulling, false)
  })
})

test('nested scrollers: a scrolled-down or overscroll-contained scroller keeps its gesture; one resting at its top chains to the page', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })

    const scrolled = addScroller(view, { scrollTop: 120 })
    await view.touch('touchstart', 100, { target: scrolled.child })
    const inScrolled = await view.touch('touchmove', 240, { target: scrolled.child })
    await view.touch('touchend', 240, { target: scrolled.child })
    assert.equal(inScrolled.defaultPrevented, false, 'pulling down inside a scroller that is scrolled down scrolls it back up')

    const contained = addScroller(view, { scrollTop: 0, overscroll: 'contain' })
    await view.touch('touchstart', 100, { target: contained.child })
    const inContained = await view.touch('touchmove', 240, { target: contained.child })
    await view.touch('touchend', 240, { target: contained.child })
    assert.equal(inContained.defaultPrevented, false, 'a scroller that contains its overscroll never hands the pull to the page')

    const resting = addScroller(view, { scrollTop: 0 })
    await view.touch('touchstart', 100, { target: resting.child })
    const atBoundary = await view.touch('touchmove', 240, { target: resting.child })
    await view.touch('touchend', 240, { target: resting.child })
    assert.equal(atBoundary.defaultPrevented, true, 'a scroller already at its top lets the page take the pull')
    assert.equal(refreshes, 1)
  })
})

test('a horizontal scroller: a sideways swipe at its boundary stays native, a vertical pull from it still refreshes', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const strip = addScroller(view, { overflowY: 'visible', overflowX: 'auto', scrollWidth: 900 })
    Object.defineProperty(strip.scroller, 'scrollHeight', { value: 200, configurable: true })
    await view.touch('touchstart', 100, { x: 300, target: strip.child })
    const swipe = await view.touch('touchmove', 130, { x: 120, target: strip.child })
    await view.touch('touchend', 130, { x: 120, target: strip.child })
    assert.equal(swipe.defaultPrevented, false)
    assert.equal(refreshes, 0)

    await view.touch('touchstart', 100, { x: 300, target: strip.child })
    const pull = await view.touch('touchmove', 230, { x: 306, target: strip.child })
    await view.touch('touchend', 230, { x: 306, target: strip.child })
    assert.equal(pull.defaultPrevented, true)
    assert.equal(refreshes, 1)
  })
})

test('an overlay or menu opening during a gesture ends the pull', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const doc = view.window.document
    for (const role of ['dialog', 'menu']) {
      await view.touch('touchstart', 100)
      const before = await view.touch('touchmove', 150)
      assert.equal(before.defaultPrevented, true)
      const overlay = doc.createElement('div')
      overlay.setAttribute('role', role); overlay.setAttribute('data-state', 'open')
      doc.body.append(overlay)
      const after = await view.touch('touchmove', 240)
      await view.touch('touchend', 240)
      overlay.remove()
      assert.equal(after.defaultPrevented, false, `${role} opened mid-pull`)
      assert.equal(view.pulled().isPulling, false)
    }
    assert.equal(refreshes, 0)
  })
})

test('a state change after the final touchmove and before touchend cancels the refresh: an overlay opens, or the page leaves the top', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const doc = view.window.document
    // A pull that clearly passes the threshold, with no further move after the change.
    const pastThreshold = async (change) => {
      await view.touch('touchstart', 100)
      const move = await view.touch('touchmove', 260)
      assert.equal(move.defaultPrevented, true, 'the pull was claimed')
      assert.ok(view.pulled().pullDistance >= 80, 'and is past the threshold')
      const undo = change()
      await view.touch('touchend', 260)
      undo?.()
    }
    for (const attributes of [{ role: 'dialog', 'data-state': 'open' }, { role: 'menu', 'data-state': 'open' }, { role: 'listbox', 'data-state': 'open' }, { 'aria-modal': 'true' }]) {
      await pastThreshold(() => {
        const overlay = doc.createElement('div')
        for (const [k, v] of Object.entries(attributes)) overlay.setAttribute(k, v)
        doc.body.append(overlay)
        return () => overlay.remove()
      })
      assert.equal(refreshes, 0, `an overlay (${JSON.stringify(attributes)}) opened before touchend: no refresh`)
      assert.equal(view.pulled().isRefreshing, false)
      assert.equal(view.pulled().isPulling, false)
      assert.equal(view.pulled().pullDistance, 0, 'the indicator is reset')
    }
    await pastThreshold(() => { view.window.scrollY = 40; return () => { view.window.scrollY = 0 } })
    assert.equal(refreshes, 0, 'the page left its top position before touchend: no refresh')
    assert.equal(view.pulled().isRefreshing, false)
    assert.equal(view.pulled().pullDistance, 0)
    // The gesture machinery is not wedged: a clean pull afterwards refreshes exactly once.
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 260)
    await view.touch('touchend', 260)
    assert.equal(refreshes, 1)
  })
})

test('header interactions: a tap on a header control is untouched, and nothing refreshes', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const menu = view.window.document.getElementById('menu')
    let clicks = 0
    menu.addEventListener('click', () => { clicks += 1 })
    const start = await view.touch('touchstart', 20, { target: menu })
    const jitter = await view.touch('touchmove', 23, { target: menu })
    const end = await view.touch('touchend', 23, { target: menu })
    menu.click()
    assert.equal(start.defaultPrevented || jitter.defaultPrevented || end.defaultPrevented, false)
    assert.equal(clicks, 1)
    assert.equal(refreshes, 0)
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false })
  })
})

test('a second finger (pinch or two-finger scroll) is never a pull and ends one that was under way', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    // Two fingers from the start.
    await view.touch('touchstart', 100, { touches: 2 })
    const pinch = await view.touch('touchmove', 260, { touches: 2 })
    await view.touch('touchend', 260, { touches: 2 })
    await view.touch('touchend', 260, { touches: 1 })
    assert.equal(pinch.defaultPrevented, false)

    // A second finger lands in the middle of a pull.
    await view.touch('touchstart', 100)
    const first = await view.touch('touchmove', 160)
    assert.equal(first.defaultPrevented, true)
    await view.touch('touchstart', 160, { touches: 2 })
    const after = await view.touch('touchmove', 280)
    assert.equal(after.defaultPrevented, false)
    assert.equal(view.pulled().isPulling, false)
    await view.touch('touchend', 280, { touches: 2 })
    const remaining = await view.touch('touchmove', 300) // the first finger keeps moving alone
    await view.touch('touchend', 300, { touches: 1 })
    assert.equal(remaining.defaultPrevented, false, 'the remaining finger does not restart the gesture')
    assert.equal(refreshes, 0)

    // A new single touch afterwards pulls normally again.
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 1)
  })
})

test('touchcancel ends a pull without refreshing, and the next pull works', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 220)
    assert.equal(view.pulled().pullDistance, 120)
    await view.touch('touchcancel', 220)
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false })
    await view.touch('touchend', 220)
    assert.equal(refreshes, 0)
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 200)
    await view.touch('touchend', 200)
    assert.equal(refreshes, 1)
  })
})

test('repeated or overlapping refresh attempts are ignored until the hold ends, and a throwing refresh cannot lock the gesture', async (t) => {
  let refreshes = 0
  let shouldThrow = false
  await withView({}, async (view) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    view.window.addEventListener('error', (event) => event.preventDefault())
    await view.render(() => { refreshes += 1; if (shouldThrow) throw new Error('refresh failed') })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 1)
    // A second pull while the first refresh is still held is not accepted.
    await view.touch('touchstart', 100)
    const during = await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(during.defaultPrevented, false)
    assert.equal(refreshes, 1)
    await act(async () => { t.mock.timers.tick(1100) })
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false })
    // After the hold the gesture is available again, even when the refresh callback throws.
    shouldThrow = true
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 2)
    await act(async () => { t.mock.timers.tick(1100) })
    assert.equal(view.pulled().isRefreshing, false, 'a throwing refresh must not leave the indicator spinning')
    shouldThrow = false
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 3)
    t.mock.timers.reset()
  })
})

test('the newest onRefresh is used without re-registering listeners', async () => {
  const calls = []
  await withView({}, async (view) => {
    await view.render(() => calls.push('first'))
    const registered = view.counts['addEventListener:touchstart']
    await view.render(() => calls.push('second'))
    assert.equal(view.counts['addEventListener:touchstart'], registered, 'a new callback must not re-register the listeners')
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.deepEqual(calls, ['second'])
  })
})

test('a page with no refresh action never claims the pull', async () => {
  await withView({}, async (view) => {
    await view.render(undefined)
    await view.touch('touchstart', 100)
    const move = await view.touch('touchmove', 260)
    await view.touch('touchend', 260)
    assert.equal(move.defaultPrevented, false, 'with nothing to refresh, native overscroll is left alone')
    assert.equal(view.pulled().pullDistance, 0)
  })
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

test('repeated mounting and unmounting balances every listener and refreshes exactly once per pull', async () => {
  let refreshes = 0
  const view = mount({})
  try {
    for (let cycle = 1; cycle <= 3; cycle += 1) {
      await view.render(() => { refreshes += 1 })
      assert.equal(view.counts['addEventListener:touchmove'], cycle)
      await view.remount()
      assert.equal(view.counts['removeEventListener:touchmove'], cycle)
    }
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(refreshes, 1, 'only the live instance responds')
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      assert.equal(view.counts[`addEventListener:${type}`] - view.counts[`removeEventListener:${type}`] ?? 0, 1, `${type}: one live registration`)
    }
  } finally {
    await view.unmount()
    view.env.restore()
  }
})

test('leaving standalone mode during a pull or a refresh removes the gesture and clears the indicator', async () => {
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 200)
    assert.equal(view.pulled().isPulling, true)
    await view.setStandalone(false)
    assert.equal(view.seen.state.isPWA, false)
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false })
    assert.equal(view.counts['removeEventListener:touchmove'], 1)
    await view.touch('touchend', 200)
    assert.equal(refreshes, 0)

    await view.setStandalone(true)
    await view.touch('touchstart', 100)
    await view.touch('touchmove', 230)
    await view.touch('touchend', 230)
    assert.equal(view.pulled().isRefreshing, true)
    await view.setStandalone(false)
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false }, 'a refresh in flight does not leave a stuck spinner behind')
  })
})

test('outside an installed app no listener is registered at all', async () => {
  await withView({ standalone: false }, async (view) => {
    await view.render(() => {})
    assert.equal(view.seen.state.isPWA, false)
    assert.equal(view.counts['addEventListener:touchstart'], undefined)
  })
})

test('desktop and non-touch environments: no matchMedia is tolerated, and mouse input never triggers a pull', async () => {
  await withView({ matchMedia: false }, async (view) => {
    await view.render(() => {})
    assert.equal(view.seen.state.isPWA, false)
    assert.equal(view.counts['addEventListener:touchstart'], undefined)
  })
  let refreshes = 0
  await withView({}, async (view) => {
    await view.render(() => { refreshes += 1 })
    const target = view.window.document.getElementById('content')
    await act(async () => {
      for (const type of ['mousedown', 'mousemove', 'mouseup', 'pointerdown', 'pointermove', 'pointerup']) {
        target.dispatchEvent(new view.window.Event(type, { bubbles: true, cancelable: true }))
      }
    })
    assert.equal(refreshes, 0)
    assert.deepEqual(view.pulled(), { isPulling: false, pullDistance: 0, isRefreshing: false })
  })
})
