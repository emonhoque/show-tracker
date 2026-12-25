// FC-054 (DEC-503): installing Show Tracker. Which browsers can install and how, the device-local memory of the automatic
// invitation (Not now for 90 days, Don't ask again, installed), the native prompt, installed-mode detection, the optional
// last step of the one-time introduction, the one-time Home card and the permanent Settings → Account row.
// Browser behaviour that cannot run here (Chromium's install dialog, iOS Add to Home Screen) is mocked: a synthetic
// `beforeinstallprompt` event, a stubbed `matchMedia`, user agents and storage that throws. No network and no Supabase.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { StrictMode, act, createElement, useState } from 'react'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'next/navigation': `export const usePathname = () => globalThis.introPath ?? '/'
        export const useRouter = () => ({ push() {}, refresh() {}, replace() {} })
        export const useSearchParams = () => new URLSearchParams()`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      // Drawn on a canvas, which jsdom has not; the welcome's stamps are checked in tests/community/introduction.test.mjs.
      '@/components/passport/VenueStampArt': 'export const VenueStampArt = () => null',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    if (specifier.startsWith('./') && context.parentURL?.startsWith(root.href) && existsSync(new URL(specifier + '.tsx', context.parentURL))) {
      return { shortCircuit: true, url: new URL(specifier + '.tsx', context.parentURL).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const platform = await import('../../lib/install/platform.ts')
const prefs = await import('../../lib/install/preferences.ts')
const copy = await import('../../lib/install/copy.ts')
const introductionClient = await import('../../lib/introduction-client.ts')

const DAY = 24 * 60 * 60 * 1000
const UA = {
  chromeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
  androidWebView: 'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  firefoxAndroid: 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0',
  firefoxWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
  firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  chromeIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
  iphoneInApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0',
  ipadDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
}

// ---- Which browsers can install, and how ------------------------------------------------------------------------------

test('platform: the prompt API means Chromium; iOS and iPadOS by device; Mac Safari and Firefox for Android by name; nothing else', () => {
  const detect = (userAgent, { touch = 0, prompt = false } = {}) => platform.detectInstallPlatform({ userAgent, maxTouchPoints: touch, promptApi: prompt })
  assert.equal(detect(UA.chromeWindows, { prompt: true }), 'chromium')
  assert.equal(detect(UA.edgeWindows, { prompt: true }), 'chromium')
  assert.equal(detect(UA.chromeAndroid, { prompt: true }), 'chromium')
  assert.equal(detect(UA.samsung, { prompt: true }), 'chromium')
  assert.equal(detect(UA.chromeMac, { prompt: true }), 'chromium')
  assert.equal(detect(UA.androidWebView, { prompt: true }), 'unsupported', 'an in-app Android WebView can never install')
  assert.equal(detect(UA.safariIphone, { touch: 5 }), 'ios')
  assert.equal(detect(UA.chromeIphone, { touch: 5 }), 'ios', 'every iOS browser is WebKit with Share → Add to Home Screen')
  assert.equal(detect(UA.iphoneInApp, { touch: 5 }), 'unsupported', 'an in-app browser has no Add to Home Screen')
  assert.equal(detect(UA.ipadDesktopMode, { touch: 5 }), 'ios', 'iPadOS reports a Mac but has touch')
  assert.equal(detect(UA.safariMac), 'macos-safari')
  assert.equal(detect(UA.chromeMac), 'unsupported', 'a Mac Chrome without the prompt API is not Safari')
  assert.equal(detect(UA.firefoxAndroid), 'android-firefox')
  assert.equal(detect(UA.firefoxWindows), 'unsupported', 'desktop Firefox: no install dialog and no API')
  assert.equal(detect(UA.firefoxMac), 'unsupported')
  assert.equal(detect(''), 'unsupported')
})

test('copy: "Install Show Tracker", never the technical name; steps wherever the platform has a way, none where it has none', () => {
  assert.equal(copy.INSTALL_LABEL, 'Install Show Tracker')
  for (const id of ['chromium', 'ios', 'macos-safari', 'android-firefox', 'unsupported']) {
    const text = [copy.installSummary(id), ...(copy.installSteps(id) ?? [])].join(' ')
    assert.doesNotMatch(text, /\bPWA\b|progressive web app|manifest|service worker/i, id)
  }
  assert.equal(copy.installSteps('unsupported'), null)
  assert.match(copy.installSteps('ios').join(' '), /Share.*Add to Home Screen/s)
  assert.match(copy.installSteps('macos-safari').join(' '), /File → Add to Dock/)
  assert.match(copy.installSteps('android-firefox').join(' '), /Add to Home screen or Install/)
})

// ---- The device-local memory --------------------------------------------------------------------------------------

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
    removeItem: (key) => { data.delete(key) },
  }
}
const throwing = { getItem() { throw new Error('SecurityError') }, setItem() { throw new Error('QuotaExceededError') } }

test('memory: no record invites; Not now waits 90 days and then only for a visit that began after them', () => {
  const now = Date.UTC(2026, 11, 13, 12)
  const storage = memoryStorage()
  assert.equal(prefs.COOLDOWN_DAYS, 90)
  assert.equal(prefs.recordAllowsInvitation(prefs.readPreference(storage), now), true, 'never offered here')

  assert.equal(prefs.writePreference(storage, prefs.snoozed(now)), true)
  assert.deepEqual(JSON.parse(storage.data.get(prefs.INSTALL_PREFERENCE_KEY)), { version: 1, status: 'snoozed', since: now, until: now + 90 * DAY })
  const read = prefs.readPreference(storage)
  assert.equal(prefs.recordAllowsInvitation(read, now + 1), false, 'the same visit')
  assert.equal(prefs.recordAllowsInvitation(read, now + 89 * DAY), false, 'day 89')
  assert.equal(prefs.recordAllowsInvitation(read, now + 90 * DAY - 1), false, 'a visit that began a moment before the 90 days ended')
  assert.equal(prefs.recordAllowsInvitation(read, now + 90 * DAY), true, 'a visit that began as the 90 days ended')
  assert.equal(prefs.recordAllowsInvitation(read, now + 400 * DAY), true)
})

test('memory: Don\'t ask again and installed never invite automatically; odd records are treated as none; storage failures never invite', () => {
  const now = Date.UTC(2026, 11, 13)
  for (const preference of [prefs.neverAgain(now), prefs.installed(now)]) {
    const storage = memoryStorage()
    prefs.writePreference(storage, preference)
    assert.equal(prefs.recordAllowsInvitation(prefs.readPreference(storage), now + 10_000 * DAY), false, preference.status)
  }
  for (const raw of ['not json', '{}', '{"version":2,"status":"never","since":1}', '{"version":1,"status":"snoozed","since":1}', '{"version":1,"status":"other","since":1}', 'null']) {
    const read = prefs.readPreference(memoryStorage({ [prefs.INSTALL_PREFERENCE_KEY]: raw }))
    assert.deepEqual(read, { ok: true, preference: null }, raw)
  }
  assert.deepEqual(prefs.readPreference(throwing), { ok: false })
  assert.deepEqual(prefs.readPreference(null), { ok: false })
  assert.equal(prefs.recordAllowsInvitation({ ok: false }, now), false, 'unreadable storage: no automatic invitation (it could repeat every visit)')
  assert.equal(prefs.writePreference(throwing, prefs.snoozed(now)), false)
  assert.equal(prefs.writePreference(null, prefs.snoozed(now)), false)
})

// ---- The browser side: prompt capture, installed mode, eligibility ---------------------------------------------------

/** A jsdom window dressed as a given browser. `prompt` adds the Chromium prompt API; `display` sets the display mode. */
function dressWindow(window, { userAgent = UA.chromeWindows, touch = 0, prompt = true, display = 'browser', standalone, storage } = {}) {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true })
  Object.defineProperty(window.navigator, 'maxTouchPoints', { value: touch, configurable: true })
  if (standalone !== undefined) Object.defineProperty(window.navigator, 'standalone', { value: standalone, configurable: true })
  if (prompt) window.onbeforeinstallprompt = null
  else delete window.onbeforeinstallprompt
  window.matchMedia = (query) => ({ matches: query === `(display-mode: ${display})`, media: query, addEventListener() {}, removeEventListener() {} })
  if (storage === 'throws') Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError') }, configurable: true })
}

/** Chromium's `beforeinstallprompt`, mocked: `prompt()` resolves and `userChoice` gives `outcome`. */
function firePrompt(window, outcome = 'accepted') {
  const event = new window.Event('beforeinstallprompt', { cancelable: true })
  const calls = { prompt: 0 }
  event.prompt = async () => { calls.prompt += 1 }
  event.userChoice = Promise.resolve({ outcome, platform: 'web' })
  window.dispatchEvent(event)
  return { event, calls }
}

/** Runs public/install-capture.js in `window`, as the root layout's <head> does before the app's scripts load. */
async function runEarlyCapture(window) {
  const { readFile } = await import('node:fs/promises')
  const code = await readFile(new URL('public/install-capture.js', root), 'utf8')
  new Function('window', code)(window)
}

test('a prompt fired before the app\'s scripts load is kept by the early script and adopted, once', async () => {
  const { window, restore } = installDom()
  try {
    dressWindow(window)
    // The module is loaded (and started elsewhere) first, only so that its own start below is the one under test.
    const client = await import('../../lib/install/client.ts')
    client.resetInstallClientForTests()
    delete window.__showTrackerInstall
    await runEarlyCapture(window)
    await runEarlyCapture(window) // loaded twice: still one listener
    const early = firePrompt(window, 'accepted')
    assert.equal(early.event.defaultPrevented, true, 'no mini-infobar even before the app loads')
    client.startInstallCapture(window)
    assert.equal(client.getInstallSnapshot().canPrompt, true, 'adopted the early prompt')
    assert.equal(await client.promptInstall(window), 'accepted')
    assert.equal(early.calls.prompt, 1)
    assert.equal(window.__showTrackerInstall.prompt, null, 'released by the early script')
    // Later events go to the client alone.
    firePrompt(window, 'dismissed')
    assert.equal(client.getInstallSnapshot().canPrompt, true)
    assert.equal(window.__showTrackerInstall.prompt, null)

    // appinstalled before the app loaded: confirmed installation, recorded on adoption.
    window.localStorage.clear()
    delete window.__showTrackerInstall
    await runEarlyCapture(window)
    window.dispatchEvent(new window.Event('appinstalled'))
    client.resetInstallClientForTests()
    client.startInstallCapture(window)
    assert.equal(client.getInstallSnapshot().installedHere, true)
    assert.equal(JSON.parse(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY)).status, 'installed')
  } finally {
    delete window.__showTrackerInstall
    restore()
  }
})

async function freshClient(window) {
  const client = await import('../../lib/install/client.ts')
  client.resetInstallClientForTests()
  client.startInstallCapture(window)
  return client
}

test('the client captures Chromium\'s prompt (no mini-infobar) and uses it once; only appinstalled records installation', async () => {
  const { window, restore } = installDom()
  try {
    dressWindow(window)
    const client = await freshClient(window)
    assert.equal(client.getInstallSnapshot().canPrompt, false, 'nothing until Chromium fires the event')
    assert.equal(await client.promptInstall(window), 'unavailable')

    const { event, calls } = firePrompt(window, 'accepted')
    assert.equal(event.defaultPrevented, true, 'the browser\'s own mini-infobar is suppressed')
    assert.equal(client.getInstallSnapshot().canPrompt, true)
    assert.equal(await client.promptInstall(window), 'accepted')
    assert.equal(calls.prompt, 1)
    assert.deepEqual(client.getInstallSnapshot(), { canPrompt: false, installedHere: false }, 'single use; accepting is not yet installed')
    assert.equal(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY), null, 'accepting the dialog records nothing')
    assert.equal(await client.promptInstall(window), 'unavailable', 'the event cannot be reused')
    window.dispatchEvent(new window.Event('appinstalled'))
    assert.deepEqual(client.getInstallSnapshot(), { canPrompt: false, installedHere: true }, 'the browser confirmed it')
    assert.equal(JSON.parse(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY)).status, 'installed')

    // Dismissed: nothing is recorded by the prompt itself (the caller records Not now).
    window.localStorage.clear()
    client.resetInstallClientForTests()
    client.startInstallCapture(window)
    firePrompt(window, 'dismissed')
    assert.equal(await client.promptInstall(window), 'dismissed')
    assert.equal(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY), null)

    // Installing from the browser's own menu fires appinstalled.
    window.dispatchEvent(new window.Event('appinstalled'))
    assert.equal(client.getInstallSnapshot().installedHere, true)
    assert.equal(JSON.parse(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY)).status, 'installed')
  } finally {
    restore()
  }
})

test('installed mode: standalone or window-controls-overlay display, or iOS navigator.standalone; a browser tab is not', async () => {
  const { window, restore } = installDom()
  try {
    const client = await freshClient(window)
    for (const [display, want] of [['browser', false], ['standalone', true], ['window-controls-overlay', true], ['minimal-ui', false], ['fullscreen', false]]) {
      dressWindow(window, { display })
      assert.equal(client.isInstalledMode(window), want, display)
    }
    dressWindow(window, { userAgent: UA.safariIphone, touch: 5, prompt: false, standalone: true })
    assert.equal(client.isInstalledMode(window), true, 'iOS Home Screen app')
    window.matchMedia = undefined
    Object.defineProperty(window.navigator, 'standalone', { value: undefined, configurable: true })
    assert.equal(client.isInstalledMode(window), false, 'no matchMedia: not detectable, so not installed mode')
  } finally {
    restore()
  }
})

test('automatic invitations: only where installing can start, never in the installed app, after installing, in Demo Mode, or as the record forbids', async () => {
  const { window, restore } = installDom()
  try {
    const client = await freshClient(window)
    const now = Date.now()
    const allowed = (extra = {}) => client.automaticInvitationAllowed({ demo: false, win: window, visitStartedAt: now, ...extra })

    dressWindow(window)
    assert.equal(allowed(), false, 'Chromium before its prompt is ready: nothing to start')
    firePrompt(window)
    assert.equal(allowed(), true, 'Chromium with a captured prompt')
    assert.equal(allowed({ demo: true }), false, 'never in Demo Mode')
    dressWindow(window, { display: 'standalone' })
    assert.equal(allowed(), false, 'never in the installed app')

    client.resetInstallClientForTests()
    client.startInstallCapture(window)
    dressWindow(window, { userAgent: UA.safariIphone, touch: 5, prompt: false })
    assert.equal(allowed(), true, 'iPhone Safari: instructions are actionable')
    dressWindow(window, { userAgent: UA.safariMac, prompt: false })
    assert.equal(allowed(), false, 'Mac Safari: Settings only, no automatic invitation')
    dressWindow(window, { userAgent: UA.firefoxAndroid, prompt: false })
    assert.equal(allowed(), false, 'Firefox for Android: Settings only')
    dressWindow(window, { userAgent: UA.firefoxWindows, prompt: false })
    assert.equal(allowed(), false, 'desktop Firefox: nothing')

    dressWindow(window, { userAgent: UA.safariIphone, touch: 5, prompt: false })
    assert.equal(client.recordInvitationShown(window, now), true)
    assert.equal(allowed(), false, 'shown counts as Not now until answered: no repeat on refresh')
    assert.equal(allowed({ visitStartedAt: now + 90 * DAY }), true, 'the first visit after the 90 days')
    assert.equal(client.recordNeverAgain(window, now), true)
    assert.equal(allowed({ visitStartedAt: now + 900 * DAY }), false, 'Don\'t ask again is permanent in this browser')
    window.localStorage.clear()
    assert.equal(allowed(), true, 'another browser (clear storage) starts afresh')

    dressWindow(window, { userAgent: UA.safariIphone, touch: 5, prompt: false, storage: 'throws' })
    assert.equal(allowed(), false, 'storage that throws: no automatic invitation')
    assert.equal(client.recordInvitationShown(window, now), false)
    assert.equal(client.recordNotNow(window, now), false)
    assert.equal(client.recordNeverAgain(window, now), false)
  } finally {
    restore()
  }
})

// ---- React surfaces (jsdom) ---------------------------------------------------------------------------------------------

async function withDom(options, fn) {
  const { window, restore } = installDom()
  Object.assign(globalThis, {
    CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })
  window.localStorage.clear()
  dressWindow(window, options)
  const view = observeView(options.inView ?? true)
  const client = await freshClient(window)
  const home = await import('../../components/install/HomeInstallInvitation.tsx')
  home.resetHomeInvitationForTests()
  const { createRoot } = await import('react-dom/client')
  const doc = window.document
  const main = doc.createElement('main')
  main.id = 'main-content'
  main.tabIndex = -1
  doc.body.append(main)
  const reactRoot = createRoot(doc.getElementById('root'))
  const settle = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
  const render = async (element) => { await act(async () => reactRoot.render(element)); await settle() }
  const buttons = () => [...doc.querySelectorAll('button')]
  const button = (name) => buttons().find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === name)
  const click = async (name) => { const b = button(name); assert.ok(b, `button ${name}`); await act(async () => b.click()); await settle() }
  const stored = () => JSON.parse(window.localStorage.getItem(prefs.INSTALL_PREFERENCE_KEY) ?? 'null')
  try {
    await fn({ window, doc, client, home, render, settle, button, buttons, click, stored, view })
  } finally {
    await act(async () => reactRoot.unmount())
    await new Promise((resolve) => setTimeout(resolve, 50))
    view.restore()
    restore()
  }
}

/**
 * IntersectionObserver, mocked: every observed element is in view (`inView`) or not, and `set(ratio)` scrolls them in or
 * out. `hide()`/`show()` switch the tab's visibility.
 */
function observeView(inView) {
  const observers = new Set()
  let ratio = inView ? 1 : 0
  const previous = globalThis.IntersectionObserver
  const entries = (targets) => targets.map((target) => ({ target, isIntersecting: ratio > 0, intersectionRatio: ratio }))
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.targets = [] }
    observe(target) { this.targets.push(target); observers.add(this); queueMicrotask(() => this.callback(entries([target]), this)) }
    disconnect() { observers.delete(this); this.targets = [] }
    unobserve() {}
  }
  let visibility = 'visible'
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(globalThis.document), 'visibilityState')
  Object.defineProperty(globalThis.document, 'visibilityState', { get: () => visibility, configurable: true })
  const flip = (state) => act(async () => { visibility = state; globalThis.document.dispatchEvent(new globalThis.window.Event('visibilitychange')) })
  return {
    set: (next) => act(async () => { ratio = next; for (const observer of observers) observer.callback(entries(observer.targets), observer) }),
    hide: () => flip('hidden'),
    show: () => flip('visible'),
    restore() {
      if (previous) globalThis.IntersectionObserver = previous
      else delete globalThis.IntersectionObserver
      delete globalThis.document.visibilityState
      void descriptor
    },
  }
}

async function homeTree(status = 'consumed') {
  const { IntroductionStatusProvider } = await import('../../components/introduction/IntroductionStatus.tsx')
  const { ToastProvider } = await import('../../components/ui/toast.tsx')
  const { HomeInstallInvitation } = await import('../../components/install/HomeInstallInvitation.tsx')
  return createElement(ToastProvider, null, createElement(IntroductionStatusProvider, { status }, createElement(HomeInstallInvitation)))
}
const card = (doc) => doc.querySelector('.install-card')

test('Home: an iPhone member who finished onboarding sees the card once; Install shows the steps; Not now closes and waits 90 days', async () => {
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, home, render, click, button, stored }) => {
    await render(createElement(StrictMode, null, await homeTree()))
    assert.ok(card(doc), 'shown on the first eligible Home view')
    assert.equal(card(doc).getAttribute('role'), 'region')
    assert.equal(doc.getElementById(card(doc).getAttribute('aria-labelledby')).textContent, 'Install Show Tracker')
    assert.equal(card(doc).querySelector('img.install-tile').getAttribute('alt'), '', 'the Tally tile is decorative')
    assert.equal(stored().status, 'snoozed', 'recorded once it is on screen')

    const steps = card(doc).querySelector('ol.install-steps')
    assert.equal(steps.hidden, true)
    assert.equal(button('Install Show Tracker').getAttribute('aria-controls'), steps.id)
    await click('Install Show Tracker')
    assert.equal(steps.hidden, false, 'iOS: the Add to Home Screen steps')
    assert.match(steps.textContent, /Add to Home Screen/)
    assert.ok(button('Done'), 'the steps end with Done')
    const before = stored()
    await click('Not now')
    assert.equal(card(doc), null)
    assert.equal(stored().status, 'snoozed')
    assert.ok(stored().until >= before.until && stored().until - stored().since === 90 * DAY)
    assert.equal(doc.activeElement.id, 'main-content', 'focus goes back to the page, not the document body')

    // Navigating away and back (a remount) in the same page lifetime: nothing.
    await render(createElement('div'))
    await render(await homeTree())
    assert.equal(card(doc), null)
    // A refresh (a new page lifetime, same browser) before 90 days: nothing.
    home.resetHomeInvitationForTests()
    await render(createElement('div'))
    await render(await homeTree())
    assert.equal(card(doc), null, 'refresh: the record forbids it')
  })
})

test('Home: Don\'t ask again is permanent; only a consumed introduction; never in the installed app; waits for an open dialog', async () => {
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, home, render, click, stored, settle, window }) => {
    for (const status of ['pending', 'unknown', null]) {
      await render(await homeTree(status))
      assert.equal(card(doc), null, `introduction ${status}: no card (the introduction offers it, or nothing is known)`)
    }
    assert.equal(stored(), null, 'nothing recorded')

    // Another dialog is open: the card waits for it.
    const other = doc.createElement('div')
    other.setAttribute('role', 'dialog')
    other.dataset.state = 'open'
    doc.body.append(other)
    await render(await homeTree('consumed'))
    assert.equal(card(doc), null, 'not over another dialog')
    other.remove()
    await settle(1100)
    assert.ok(card(doc), 'shown once the dialog closed')

    await click('Don’t ask again')
    assert.equal(card(doc), null)
    assert.equal(stored().status, 'never')
    home.resetHomeInvitationForTests()
    await render(createElement('div'))
    await render(await homeTree())
    assert.equal(card(doc), null)

    // The installed app never shows it, whatever the record.
    window.localStorage.clear()
    home.resetHomeInvitationForTests()
    dressWindow(window, { userAgent: UA.safariIphone, touch: 5, prompt: false, standalone: true })
    await render(createElement('div'))
    await render(await homeTree())
    assert.equal(card(doc), null)
    assert.equal(stored(), null)
  })
})

test('Home: Chromium shows the card once its prompt is ready; Install opens the browser\'s own dialog; accepted or dismissed', async () => {
  await withDom({ userAgent: UA.chromeAndroid }, async ({ doc, render, click, stored, settle, window }) => {
    await render(await homeTree())
    assert.equal(card(doc), null, 'no prompt yet: nothing to offer')
    let accepted
    await act(async () => { accepted = firePrompt(window, 'accepted') })
    await settle(1100)
    assert.ok(card(doc), 'the prompt arrived: shown')
    assert.equal(card(doc).querySelector('ol.install-steps')?.hidden ?? true, true)
    await click('Install Show Tracker')
    assert.equal(accepted.calls.prompt, 1, 'the native dialog')
    assert.equal(card(doc), null)
    assert.equal(stored().status, 'snoozed', 'accepting is not confirmed installation: only the 90-day wait so far')
    assert.match(doc.body.textContent, /Installing Show Tracker/, 'a toast that does not claim it is done')
    await act(async () => { window.dispatchEvent(new window.Event('appinstalled')) })
    assert.equal(stored().status, 'installed', 'the browser confirmed it: no automatic invitation again')
  })
  await withDom({ userAgent: UA.chromeWindows }, async ({ doc, render, click, stored, settle, window }) => {
    firePrompt(window, 'dismissed')
    await render(await homeTree())
    await settle()
    assert.ok(card(doc))
    await click('Install Show Tracker')
    assert.equal(card(doc), null, 'dismissing the browser\'s dialog is Not now')
    assert.equal(stored().status, 'snoozed')
  })
})

test('Home: a 90-day wait that ends during a visit does not invite until the next visit; storage that refuses writes shows nothing', async () => {
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, render, window }) => {
    // The wait ends a moment after this page loaded: still the same visit.
    window.localStorage.setItem(prefs.INSTALL_PREFERENCE_KEY, JSON.stringify({ version: 1, status: 'snoozed', since: Date.now() - 90 * DAY, until: Date.now() + 5 }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    await render(await homeTree())
    assert.equal(card(doc), null, 'the visit began before the wait ended')
  })
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, render, window }) => {
    window.localStorage.setItem(prefs.INSTALL_PREFERENCE_KEY, JSON.stringify({ version: 1, status: 'snoozed', since: 0, until: 1 }))
    await render(await homeTree())
    assert.ok(card(doc), 'a wait that ended before this visit: invited')
  })
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, render, window }) => {
    const refusing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') }, removeItem() {}, clear() {} }
    Object.defineProperty(window, 'localStorage', { value: refusing, configurable: true })
    await render(await homeTree())
    assert.equal(card(doc), null, 'cannot record it, so it is not shown (it would repeat every visit)')
  })
})

test('Home: recorded as seen only once on screen in a showing tab; unseen, a refresh offers it again; seen and unanswered, it returns after 90 days', async () => {
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false, inView: false }, async ({ doc, home, render, stored, view, client, window }) => {
    await render(await homeTree())
    assert.ok(card(doc), 'rendered on Home')
    assert.equal(stored(), null, 'below the fold: not seen, nothing recorded')
    await view.set(0.3)
    assert.equal(stored(), null, 'less than half in view: not yet')
    await view.hide()
    await view.set(1)
    assert.equal(stored(), null, 'in view but the tab is hidden: not seen')

    // A refresh before it was seen: offered again.
    home.resetHomeInvitationForTests()
    await render(createElement('div'))
    await render(await homeTree())
    assert.ok(card(doc), 'never seen, so not suppressed')
    assert.equal(stored(), null)
    await view.show()
    assert.equal(stored().status, 'snoozed', 'seen: the 90-day wait starts')
    const seenAt = stored().since
    await view.set(0)
    await view.set(1)
    assert.equal(stored().since, seenAt, 'recorded once')

    // Unanswered (the page was simply left): not permanent. The first visit after the 90 days offers it again.
    assert.equal(client.automaticInvitationAllowed({ demo: false, win: window, visitStartedAt: seenAt + 89 * DAY }), false)
    assert.equal(client.automaticInvitationAllowed({ demo: false, win: window, visitStartedAt: seenAt + 90 * DAY }), true)
  })
})

test('Settings: the row is there whatever the record says, wherever installing is possible; absent where it is not', async () => {
  const { InstallSettings } = await import('../../components/install/InstallSettings.tsx')
  const row = (doc) => doc.querySelector('.install-settings')
  const cases = [
    { name: 'iPhone', options: { userAgent: UA.safariIphone, touch: 5, prompt: false }, steps: /Add to Home Screen/ },
    { name: 'Mac Safari', options: { userAgent: UA.safariMac, prompt: false }, steps: /Add to Dock/ },
    { name: 'Firefox for Android', options: { userAgent: UA.firefoxAndroid, prompt: false }, steps: /Install, then confirm/ },
    { name: 'Chromium without a ready prompt', options: { userAgent: UA.chromeWindows }, steps: /address bar/ },
  ]
  for (const { name, options, steps } of cases) {
    await withDom(options, async ({ doc, window, render, click }) => {
      window.localStorage.setItem(prefs.INSTALL_PREFERENCE_KEY, JSON.stringify({ version: 1, status: 'never', since: 1 }))
      await render(createElement(InstallSettings))
      assert.ok(row(doc), `${name}: shown even after Don't ask again`)
      assert.equal(row(doc).querySelector('h3').textContent, 'App')
      await click('Install Show Tracker')
      assert.match(row(doc).querySelector('ol.install-steps').textContent, steps, name)
      assert.equal(row(doc).querySelector('ol.install-steps').hidden, false)
    })
  }
  await withDom({ userAgent: UA.chromeWindows }, async ({ doc, window, render, click }) => {
    const { calls } = firePrompt(window, 'accepted')
    await render(createElement(InstallSettings))
    await click('Install Show Tracker')
    assert.equal(calls.prompt, 1, 'Chromium with a ready prompt: the native dialog')
    assert.doesNotMatch(row(doc).textContent, /Show Tracker is installed/, 'not until the browser confirms it')
    await act(async () => { window.dispatchEvent(new window.Event('appinstalled')) })
    assert.match(row(doc).textContent, /Show Tracker is installed/)
    assert.equal(row(doc).querySelector('button'), null, 'nothing more to press')
  })
  for (const userAgent of [UA.firefoxWindows, UA.firefoxMac, UA.iphoneInApp]) {
    await withDom({ userAgent, prompt: false, touch: userAgent === UA.iphoneInApp ? 5 : 0 }, async ({ doc, render, buttons }) => {
      await render(createElement(InstallSettings))
      assert.equal(row(doc), null, `${userAgent.slice(0, 40)}: no misleading control`)
      assert.equal(buttons().length, 0)
    })
  }
  await withDom({ userAgent: UA.chromeWindows, display: 'standalone' }, async ({ doc, render }) => {
    await render(createElement(InstallSettings))
    assert.match(row(doc).textContent, /You’re using the installed app on this device/)
    assert.equal(row(doc).querySelector('button'), null)
  })
})

test('Settings → Account renders the App row before Sign out, and its summary names it', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('components/settings/AccountSettings.tsx', root), 'utf8')
  assert.ok(source.indexOf('<InstallSettings />') > 0 && source.indexOf('<InstallSettings />') < source.indexOf('Sign out'))
  const sections = await import('../../lib/settings-sections.ts')
  assert.match(JSON.stringify(sections), /installing the app/)
})

// ---- Onboarding: the introduction's optional last step --------------------------------------------------------------------

test('the welcome: the last step always finishes, with the install block only when offered; Go to Home finishes onboarding either way; shown is recorded once', async () => {
  await withDom({ userAgent: UA.safariIphone, touch: 5, prompt: false }, async ({ doc, client, render, click, button }) => {
    const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')

    let closed = 0
    let shown = 0
    const environment = client.installEnvironment()
    function Harness() {
      const [open, setOpen] = useState(true)
      return createElement(WelcomeIntroduction, { open, install: environment, onInstallStepShown: () => { shown += 1 }, onClose: () => { closed += 1; setOpen(false) } })
    }
    await render(createElement(StrictMode, null, createElement(Harness)))
    const dialog = () => doc.querySelector('[role="dialog"]')
    for (let i = 0; i < 4; i++) await click('Continue')
    assert.match(dialog().textContent, /Step 5 of 5/)
    assert.equal(doc.getElementById(dialog().getAttribute('aria-labelledby')).textContent, 'Make it yours')
    assert.match(dialog().textContent, /Home Screen/)
    assert.match(dialog().textContent, /any time from Settings → Account/)
    assert.equal(shown, 1, 'recorded once, even under Strict Mode')
    await click('Install Show Tracker')
    assert.match(dialog().querySelector('ol.install-steps').textContent, /Add to Home Screen/)
    await click('Back')
    await click('Continue')
    assert.equal(shown, 1, 'returning to the step records nothing more')
    assert.equal(button('Continue'), undefined)
    await click('Go to Home')
    assert.equal(closed, 1, 'onboarding completes without installing')
  })
})

test('the gate offers the install step only where an automatic invitation is allowed, and records it as offered', async (t) => {
  const { IntroductionGate } = await import('../../components/introduction/IntroductionGate.tsx')
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ status: 'claimed' }), { status: 200, headers: { 'content-type': 'application/json' } }))
  globalThis.introPath = '/'
  const lastTitle = async ({ doc, click, button }) => {
    while (button('Continue')) await click('Continue')
    const dialog = doc.querySelector('[role="dialog"]')
    return dialog.textContent.includes('Install Show Tracker') ? 'Install Show Tracker' : doc.getElementById(dialog.getAttribute('aria-labelledby')).textContent
  }

  introductionClient.resetIntroductionClientForTests()
  await withDom({ userAgent: UA.chromeAndroid, touch: 5 }, async (ctx) => {
    firePrompt(ctx.window)
    await ctx.render(createElement(IntroductionGate))
    assert.equal(ctx.stored(), null, 'nothing recorded before the step is reached')
    assert.equal(await lastTitle(ctx), 'Install Show Tracker')
    assert.equal(ctx.stored().status, 'snoozed', 'reaching the step counts as Not now until answered')
    await ctx.click('Go to Home')
    assert.equal(ctx.doc.querySelector('[role="dialog"]'), null)
  })

  introductionClient.resetIntroductionClientForTests()
  await withDom({ userAgent: UA.chromeAndroid, touch: 5 }, async (ctx) => {
    firePrompt(ctx.window)
    ctx.window.localStorage.setItem(prefs.INSTALL_PREFERENCE_KEY, JSON.stringify({ version: 1, status: 'never', since: 1 }))
    await ctx.render(createElement(IntroductionGate))
    assert.notEqual(await lastTitle(ctx), 'Install Show Tracker', 'Don\'t ask again: no install block')
  })

  // An iPhone was offered it before the welcome, as the last part of setting up (setup-screen.test.mjs).
  for (const options of [{ userAgent: UA.safariIphone, touch: 5, prompt: false }, { userAgent: UA.firefoxWindows, prompt: false }, { userAgent: UA.chromeWindows, display: 'standalone' }, { userAgent: UA.chromeWindows }]) {
    introductionClient.resetIntroductionClientForTests()
    await withDom(options, async (ctx) => {
      await ctx.render(createElement(IntroductionGate))
      assert.notEqual(await lastTitle(ctx), 'Install Show Tracker', JSON.stringify(options))
      await ctx.click('Go to Home')
      assert.equal(ctx.stored(), null)
    })
  }
})
