// Per-route loading, empty and error states (acceptance row I-03).
//
// Renders the actual client pages in jsdom with a stubbed fetch, so every state is reached
// through the page's own data loading rather than a hand-built component. No network and
// no Supabase are used. The visual quality of the state components themselves is covered
// by the UI Kit review; this checks that each route reaches the right one.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import ts from 'typescript'

const root = new URL('../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react')) // data: stubs cannot resolve bare specifiers
const stubs = {
  'server-only': '',
  'next/navigation': `
    const router = { push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} } // stable, like Next's: pages list it as an effect dependency
    export const useRouter = () => router
    export const usePathname = () => '/'
    export const useSearchParams = () => new URLSearchParams()
    export const redirect = () => { throw new Error('redirect') }`,
  'next/link': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/ui/toast': 'export const useToast = () => ({ showToast(toast) { (globalThis.routeStatesToasts ??= []).push(toast) } })',
  '@/components/PWAFeatures': 'export const PWAFeatures = () => null',
  '@/app/auth/actions': 'export const signOut = async () => {}',
  // Only the Registration Settings server-render test uses these.
  '@/lib/admin': 'export const requireAdmin = async () => ({ ok: true, userId: "fixture-admin" })',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ supabase: {}, user: null }); export const createSupabaseServerClient = async () => ({ rpc: async (name) => globalThis.routeStatesRpc(name) })',
}
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')
const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '.mjs', '.js', '/index.tsx', '/index.ts']) {
    if (existsSync(fileURLToPath(url + extension))) return url + extension
  }
  return url
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!inRepo(url) || !/[.]tsx?$/.test(url)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})

const profile = { id: 'fixture-member', display_name: 'Fixture Member', avatar_url: null, is_admin: false }
const json = (body, status = 200) => Response.json(body, { status })
const pending = () => new Promise(() => {})

/** Mounts a page in jsdom; `routes` maps a pathname to a handler returning a Response (or a pending promise); `storage` seeds localStorage before the first render. */
async function mount(t, loadPage, routes, run, storage = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value)
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node,
    IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    IntersectionObserver: Observer, ResizeObserver: Observer, MutationObserver: window.MutationObserver,
    localStorage: window.localStorage, sessionStorage: window.sessionStorage, CustomEvent: window.CustomEvent, Event: window.Event,
  }
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  window.matchMedia = globals.matchMedia

  const requests = []
  const quiet = console.error
  console.error = () => {}
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(url.pathname)
    const handler = routes[url.pathname]
    if (!handler) return url.pathname === '/api/profile' ? json(profile) : json({})
    return handler instanceof Response ? handler.clone() : handler(init)
  })

  const { createRoot } = await import('react-dom/client')
  const Page = (await loadPage()).default ?? (await loadPage())
  const container = window.document.getElementById('root')
  const reactRoot = createRoot(container)
  const dispose = async () => {
    await act(() => reactRoot.unmount())
    console.error = quiet
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    window.close()
  }
  const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)) }) }
  try {
    await act(async () => { reactRoot.render(createElement(Page)) })
    await settle()
    return await run({
    container, requests, settle,
    text: () => container.textContent.replace(/\s+/g, ' '),
    has: (selector) => container.querySelector(selector) !== null,
    async click(label) {
      const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label)
      assert.ok(button, `no "${label}" button in: ${container.textContent.replace(/\s+/g, ' ').slice(0, 300)}`)
      await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
      await settle()
    },
    })
  } finally {
    await dispose()
  }
}

const failure = () => json({ error: 'Internal server error' }, 500)
const page = (path) => () => import(new URL(path, root).href)
const alertText = (view) => view.container.querySelector('[role="alert"]')?.textContent ?? ''
const none = { shows: [], pagination: { hasNext: false } }

test('Shows: skeletons while loading, the empty message, and an error with a working Retry', async (t) => {
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': pending, '/api/shows/past': pending }, async (view) => {
    assert.ok(view.has('[aria-label="Loading shows"]'), 'loading skeletons')
    assert.ok(!view.has('[role="alert"]'))
  })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    assert.match(view.text(), /No upcoming shows match your search and filters/)
    assert.ok(!view.has('[role="alert"]'))
  })
  let working = false
  await mount(t, page('app/shows/page.tsx'), {
    '/api/shows/upcoming': () => (working ? json([]) : failure()),
    '/api/shows/past': () => (working ? json(none) : failure()),
  }, async (view) => {
    assert.match(alertText(view), /Could not load shows/)
    assert.doesNotMatch(view.text(), /No upcoming shows match/, 'a failed load is not shown as an empty list')
    working = true
    await view.click('Retry')
    assert.ok(!view.has('[role="alert"]'))
    assert.match(view.text(), /No upcoming shows match/)
  })
})

test('My Shows: skeletons while loading, the empty state, and an error with a working retry (D-07)', async (t) => {
  const summary = { total_attended_shows: 0 }
  const shows = { upcoming: [], past: [] }
  await mount(t, page('app/my-profile/page.tsx'), { '/api/costs/summary': pending, '/api/costs/shows': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/my-profile/page.tsx'), { '/api/costs/summary': json(summary), '/api/costs/shows': json(shows) }, async (view) => {
    assert.match(view.text(), /No Shows Yet/)
    assert.ok(!view.has('[role="alert"]'))
  })
  // Either request failing is an error, never an empty history.
  for (const failing of ['/api/costs/summary', '/api/costs/shows']) {
    let working = false
    const route = (path, body) => () => (path === failing && !working ? failure() : json(body))
    await mount(t, page('app/my-profile/page.tsx'), {
      '/api/costs/summary': route('/api/costs/summary', summary), '/api/costs/shows': route('/api/costs/shows', shows),
    }, async (view) => {
      assert.match(alertText(view), /Your shows could not be loaded/)
      assert.doesNotMatch(view.text(), /No Shows Yet/, 'a failed load is not shown as an empty history')
      working = true
      await view.click('Try again')
      assert.match(view.text(), /No Shows Yet/)
      assert.ok(!view.has('[role="alert"]'))
    })
  }
})

test('Recap: skeletons while loading and an error with a retry that asks again (D-08)', async (t) => {
  await mount(t, page('app/my-profile/recap/page.tsx'), { '/api/recap': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/my-profile/recap/page.tsx'), { '/api/recap': failure }, async (view) => {
    assert.match(alertText(view), /Your recap could not be loaded/)
    assert.doesNotMatch(view.text(), /No data available/, 'a failed load is not shown as an empty year')
    const before = view.requests.filter((path) => path === '/api/recap').length
    await view.click('Try again')
    assert.equal(view.requests.filter((path) => path === '/api/recap').length, before + 1)
    assert.ok(view.has('[role="alert"]'), 'still failing, still an error')
  })
})

test('Badges: skeletons while loading and an error with a retry', async (t) => {
  await mount(t, page('app/my-profile/badges/page.tsx'), { '/api/badges': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/my-profile/badges/page.tsx'), { '/api/badges': failure }, async (view) => {
    assert.match(alertText(view), /Your badges could not be loaded/)
    const before = view.requests.filter((path) => path === '/api/badges').length
    await view.click('Try again')
    assert.equal(view.requests.filter((path) => path === '/api/badges').length, before + 1)
  })
})

test('Merch: skeletons while loading, the empty state, and an error with a retry', async (t) => {
  await mount(t, page('app/my-profile/merch/page.tsx'), { '/api/merch': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]') || view.has('[aria-hidden="true"]'))
  })
  await mount(t, page('app/my-profile/merch/page.tsx'), { '/api/merch': json({ items: [] }) }, async (view) => {
    assert.match(view.text(), /No merch items yet/)
  })
  let working = false
  await mount(t, page('app/my-profile/merch/page.tsx'), { '/api/merch': () => (working ? json({ items: [] }) : failure()) }, async (view) => {
    assert.match(alertText(view), /Couldn't load your collection/)
    assert.doesNotMatch(view.text(), /No merch items yet/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /No merch items yet/)
  })
})

test('Music: loading status, the empty state, the unavailable notice and an error with a retry', async (t) => {
  const feed = async () => ({ default: (await import(new URL('components/ReleasesFeed.tsx', root).href)).ReleasesFeed })
  const empty = { releases: [], pagination: { hasNext: false } }
  await mount(t, feed, { '/api/releases': pending }, async (view) => {
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', /Loading releases/)
  })
  await mount(t, feed, { '/api/releases': json(empty) }, async (view) => {
    assert.match(view.text(), /No recent releases/)
  })
  await mount(t, feed, { '/api/releases': json({}, 503) }, async (view) => {
    assert.ok(!view.has('[role="alert"]'), 'Spotify not configured is a notice, not a failure')
  })
  let working = false
  await mount(t, feed, { '/api/releases': () => (working ? json(empty) : failure()) }, async (view) => {
    assert.match(alertText(view), /Couldn't load releases/)
    assert.doesNotMatch(view.text(), /No recent releases/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /No recent releases/)
  })
})

test('the Apple Music link renders for a show with an Apple Music URL and no lineup, and only then (P-03)', async (t) => {
  const { ShowActions } = await import(new URL('components/ShowActions.tsx', root).href)
  const url = 'https://music.apple.com/us/album/fixture/1'
  const show = { id: 'fixture-show', title: 'Fixture Show', date: '2099-01-01', time: '20:00', venue: 'Fixture Hall', city: 'Fixture City', apple_music_url: url }
  const rsvps = { going: [], maybe: [], not_going: [] }
  const actions = (props) => async () => ({
    default: () => createElement(ShowActions, { show, rsvps, isPast: false, hasLineup: false, onCopyInfo() {}, onCopyLink() {}, ...props }),
  })
  const appleLink = (view) => [...view.container.querySelectorAll('a')].find((link) => link.textContent.trim() === 'Apple Music')

  await mount(t, actions({}), {}, async (view) => {
    const link = appleLink(view)
    assert.ok(link, 'the link is rendered')
    assert.equal(link.getAttribute('href'), url)
    assert.equal(link.getAttribute('target'), '_blank')
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer')
    assert.ok(link.querySelector('svg'), 'with the Apple Music icon')
  })
  await mount(t, actions({ isPast: true }), {}, async (view) => assert.ok(appleLink(view), 'also on a past show'))
  await mount(t, actions({ hasLineup: true }), {}, async (view) => assert.equal(appleLink(view), undefined, 'hidden when the show has a lineup'))
  await mount(t, actions({ show: { ...show, apple_music_url: null } }), {}, async (view) => assert.equal(appleLink(view), undefined, 'hidden without a URL'))
})

test('Administrator pages: access check, loading, empty and error states with a retry', async (t) => {
  const admin = json({ ...profile, is_admin: true })
  const pages = [
    { path: 'app/my-profile/invitations/admin/page.tsx', api: '/api/invitations/admin', loading: /Loading invitations/, empty: /No invitations yet/, failed: /Could not load invitations/, ok: { invitations: [] } },
    { path: 'app/my-profile/badges/admin/page.tsx', api: '/api/badges/admin', loading: /Loading badge catalog/, empty: /No secret badges yet/, failed: /Could not load badges/, ok: { definitions: [] } },
  ]
  for (const entry of pages) {
    await mount(t, page(entry.path), { '/api/profile': admin, [entry.api]: pending }, async (view) => {
      assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', entry.loading)
    })
    await mount(t, page(entry.path), { '/api/profile': admin, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    let working = false
    await mount(t, page(entry.path), { '/api/profile': admin, [entry.api]: () => (working ? json(entry.ok) : failure()) }, async (view) => {
      assert.match(alertText(view), entry.failed)
      assert.doesNotMatch(view.text(), entry.empty, 'a failed load is not shown as an empty list')
      working = true
      await view.click('Try again')
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    // The access check itself failing is an error with a retry, not a blank page.
    await mount(t, page(entry.path), { '/api/profile': failure, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(alertText(view), /Could not check administrator access/)
      assert.ok(!view.has('[data-slot="state-panel"]:not([role="alert"])'), 'no list is rendered without access')
    })
  }
})

test('a failed profile request is an error with a retry on every page that needs the profile, never an endless spinner (D-09)', async (t) => {
  const pages = ['app/shows/page.tsx', 'app/my-profile/page.tsx', 'app/my-profile/merch/page.tsx', 'app/my-profile/badges/page.tsx',
    'app/my-profile/recap/page.tsx', 'app/my-profile/settings/page.tsx']
  for (const path of pages) {
    let working = false
    const routes = { '/api/profile': () => (working ? json(profile) : failure()), '/api/badges': failure, '/api/recap': failure }
    await mount(t, page(path), routes, async (view) => {
      assert.match(alertText(view), /Your profile could not be loaded/, path)
      assert.doesNotMatch(view.text(), /Loading\.\.\./, path)
      const before = view.requests.filter((request) => request === '/api/profile').length
      working = true
      await view.click('Try again')
      assert.ok(view.requests.filter((request) => request === '/api/profile').length > before, path + ' asks again')
      assert.doesNotMatch(alertText(view), /Your profile could not be loaded/, path + ' recovers')
    })
    // A 401 is a sign-in redirect, not an error panel.
    await mount(t, page(path), { '/api/profile': json({ error: 'Unauthorized' }, 401) }, async (view) => {
      assert.doesNotMatch(alertText(view), /Your profile could not be loaded/, path + ' (401)')
    })
  }
})

test('Registration Settings shows error panels, not blank columns, when its data cannot be loaded', async () => {
  const { prerender } = await import('react-dom/static')
  const Page = (await import(new URL('app/my-profile/settings/registration/page.tsx', root).href)).default
  const render = async () => {
    const { prelude } = await prerender(await Page({ searchParams: Promise.resolve({}) }))
    return (await new Response(prelude).text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  }
  const quiet = console.error
  console.error = () => {}
  try {
    globalThis.routeStatesRpc = () => ({ data: null, error: { message: 'down' } })
    const failed = await render()
    assert.match(failed, /Registration settings are unavailable/)
    assert.match(failed, /Reload this page to try again/)

    // A malformed response is treated the same way: never a half-rendered form.
    globalThis.routeStatesRpc = () => ({ data: { mode: 'sideways' }, error: null })
    assert.match(await render(), /Registration settings are unavailable/)

    globalThis.routeStatesRpc = (name) => name === 'get_registration_settings'
      ? { data: { mode: 'invite_only', revision: 1, updated_at: '2026-12-04T00:00:00Z', changed_by_name: null }, error: null }
      : { data: { members: [], has_more: false }, error: null }
    assert.doesNotMatch(await render(), /Registration settings are unavailable/)
  } finally {
    console.error = quiet
    delete globalThis.routeStatesRpc
  }
})

test('Music: the Refresh button reports success, partial failure, total failure and a missing Spotify configuration (M-02b)', async (t) => {
  const feed = async () => ({ default: (await import(new URL('components/ReleasesFeed.tsx', root).href)).ReleasesFeed })
  const empty = { releases: [], pagination: { hasNext: false } }
  const refresh = (outcome) => async () => {
    const posts = []
    globalThis.routeStatesToasts = []
    let toasts
    await mount(t, feed, { '/api/releases': (init) => (init?.method === 'POST' ? (posts.push(init.body), outcome()) : json(empty)) }, async (view) => {
      await view.click('Refresh releases')
      assert.deepEqual(posts, ['{}'], 'the button posts an empty body, which is the refresh-everything path')
      assert.ok(view.requests.filter((path) => path === '/api/releases').length >= 3, 'the catalog is reloaded after the refresh')
      toasts = globalThis.routeStatesToasts
    })
    return toasts
  }
  const results = (...statuses) => json({ totalArtists: statuses.length, totalNewReleases: 0, results: statuses.map((status) => ({ artist: 'x', status })) })

  const ok = await refresh(() => results('success', 'no_new_releases'))()
  assert.deepEqual(ok.map((toast) => [toast.title, toast.type]), [['Refresh Complete', 'success']])
  const partial = await refresh(() => results('success', 'error', 'success'))()
  assert.deepEqual(partial.map((toast) => [toast.title, toast.type]), [['Refresh Partly Complete', 'info']])
  assert.match(partial[0].description, /1 of 3 artists could not be checked/)
  const all = await refresh(() => results('error', 'error'))()
  assert.deepEqual(all.map((toast) => [toast.title, toast.type]), [['Refresh Failed', 'error']])
  const unconfigured = await refresh(() => json({ error: 'Spotify API not configured' }, 503))()
  assert.deepEqual(unconfigured.map((toast) => [toast.title, toast.description]), [['Refresh Failed', 'Spotify API not configured']])
  const broken = await refresh(() => json({ error: 'Internal server error' }, 500))()
  assert.deepEqual(broken.map((toast) => [toast.title, toast.type]), [['Refresh Failed', 'error']])
  const noArtists = await refresh(() => json({ message: 'No artists found' }))()
  assert.deepEqual(noArtists.map((toast) => toast.title), ['Refresh Complete'], 'no artists to check is not a failure')
  delete globalThis.routeStatesToasts
})

test('the Skip to content link is the first stop in the app shell and every shell page has the target it points to (B-08)', async (t) => {
  const shell = async () => {
    const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
    return { default: () => createElement(AppNavigation, null, createElement('main', { id: 'main-content', tabIndex: -1 }, 'Page content')) }
  }
  await mount(t, shell, {}, async (view) => {
    const first = view.container.querySelector('a, button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
    assert.equal(first?.textContent, 'Skip to content', 'the first focusable element is the skip link')
    assert.equal(first.getAttribute('href'), '#main-content')
    assert.ok(view.container.querySelector('#main-content'), 'the target exists')
    assert.match(first.className, /\bsr-only\b/, 'hidden until focused')
    assert.match(first.className, /focus:not-sr-only/, 'shown when focused')
    assert.match(first.className, /focus-visible:outline-solid/, 'uses the solid focus ring convention (D-01)')
    assert.ok(view.container.querySelector('nav[aria-label="Primary"]'), 'the navigation still follows it')
  })
  // Each page rendered inside the shell names its own <main>, so each must carry the anchor target.
  for (const file of ['components/home/HomeDashboard.tsx', 'app/music/page.tsx', 'app/shows/page.tsx', 'components/ProfileShell.tsx', 'components/AdminWorkspace.tsx']) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.equal(source.match(/<main\b/g)?.length, 1, `${file} has one main landmark`)
    assert.match(source, /<main id="main-content" tabIndex=\{-1\}/, `${file} main is the skip-link target`)
  }
})

// --- MAINT-03: device-local Detailed/Compact (DEC-106) ---------------------------------------------------------

const densityKey = 'show-tracker-show-density'
const densityRoutes = { '/api/shows/upcoming': pending, '/api/shows/past': pending }
const checkedLayouts = (view) => [...view.container.querySelectorAll('[aria-label="Show layout"] input:checked')].map((input) => input.value)
const skeletonLayouts = (view) => [...view.container.querySelectorAll('.show-row[aria-hidden]')].map((row) => row.hasAttribute('data-collapsed') ? 'compact' : 'detailed')
async function chooseLayout(view, value) {
  const input = view.container.querySelector(`[aria-label="Show layout"] input[value="${value}"]`)
  await act(async () => { input.click() })
}

test('Shows: a saved Compact or Detailed choice is used from the first render, with no Detailed pass first', async (t) => {
  await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['compact', 'compact'], 'both toolbar controls (desktop and mobile instances)')
    assert.deepEqual(skeletonLayouts(view), ['compact', 'compact', 'compact'], 'loading skeletons already match')
  }, { [densityKey]: 'compact' })
  await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
    assert.deepEqual(skeletonLayouts(view), ['detailed', 'detailed', 'detailed'])
  }, { [densityKey]: 'detailed' })
})

test('Shows: missing or malformed saved values keep the Detailed default', async (t) => {
  for (const storage of [{}, { [densityKey]: '' }, { [densityKey]: 'COMPACT' }, { [densityKey]: 'true' }, { [densityKey]: '{"compact":true}' }]) {
    await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
      assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'], JSON.stringify(storage))
    }, storage)
  }
})

test('Shows: choosing a layout saves it on this device only, and search terms stay temporary', async (t) => {
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
    await chooseLayout(view, 'compact')
    assert.deepEqual(checkedLayouts(view), ['compact', 'compact'])
    assert.equal(globalThis.localStorage.getItem(densityKey), 'compact')
    await chooseLayout(view, 'detailed')
    assert.equal(globalThis.localStorage.getItem(densityKey), 'detailed')
    const keys = Object.keys(globalThis.localStorage)
    assert.deepEqual(keys, [densityKey], 'the layout is the only thing stored; search and filters are not')
    assert.ok(view.requests.every((path) => path === '/api/profile' || path.startsWith('/api/shows/')), 'nothing is sent to the server: ' + view.requests.join())
  })
})

test('Shows: blocked storage still switches layouts for the session and fails without an error', async (t) => {
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    const original = Object.getPrototypeOf(globalThis.localStorage).setItem
    Object.getPrototypeOf(globalThis.localStorage).setItem = () => { throw new Error('QuotaExceededError') }
    try {
      await chooseLayout(view, 'compact')
      assert.deepEqual(checkedLayouts(view), ['compact', 'compact'])
      assert.ok(!view.has('[role="alert"]'))
    } finally {
      Object.getPrototypeOf(globalThis.localStorage).setItem = original
    }
    await chooseLayout(view, 'detailed') // a working write clears the session fallback
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
    assert.equal(globalThis.localStorage.getItem(densityKey), 'detailed')
  })
})

test('the density hook returns the saved value on its very first render (no Detailed pass before Compact)', async (t) => {
  const { useShowDensity } = await import(new URL('lib/hooks/use-show-density.ts', root).href)
  const renders = []
  const Probe = () => { renders.push(useShowDensity()[0]); return null }
  await mount(t, async () => ({ default: Probe }), {}, async () => {
    assert.equal(renders[0], true, 'first render already Compact')
    assert.ok(renders.every((value) => value === true), 'and it never flips: ' + renders.join())
  }, { [densityKey]: 'compact' })
  renders.length = 0
  await mount(t, async () => ({ default: Probe }), {}, async () => {
    assert.deepEqual([...new Set(renders)], [false])
  }, { [densityKey]: 'nonsense' })
})
