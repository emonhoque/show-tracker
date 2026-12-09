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
import { transpileTsx, stubResolution } from './helpers/tsx-loader.mjs'

const root = new URL('../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react')) // data: stubs cannot resolve bare specifiers
const stubs = {
  'server-only': '',
  'next/navigation': `
    import { useSyncExternalStore } from ${reactUrl}
    const follow = (path) => { if (window.location.pathname.startsWith('/my-profile/settings') && path.startsWith('/my-profile/settings')) window.history.pushState(null, '', path) };
    const router = { push(path) { (globalThis.routeStatesPushed ??= []).push(path); follow(path) }, replace(path) { (globalThis.routeStatesReplaced ??= []).push(path); follow(path) }, refresh() {}, back() {}, prefetch() {} } // stable, like Next's: pages list it as an effect dependency
    export const useRouter = () => router
    export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname, () => '/')
    // Like Next's app router (next/dist/client/components/app-router.js): every history entry it owns carries __NA; a
    // pushState or replaceState whose data carries __NA or _N is taken for the router's own write and does NOT update
    // the query string it hands out; any other write, and Back or Forward, does.
    const install = () => {
      if (window.routerSearch !== undefined) return
      window.routerSearch = window.location.search
      window.History.prototype.replaceState.call(window.history, { ...window.history.state, __NA: true }, '')
      window.addEventListener('popstate', () => { window.routerSearch = window.location.search })
      for (const method of ['pushState', 'replaceState']) {
        const native = window.History.prototype[method]
        window.history[method] = function (data, unused, url) {
          if (data?.__NA || data?._N) return native.call(this, data, unused, url)
          native.call(this, { ...data, __NA: true }, unused, url)
          window.dispatchEvent(new window.Event('popstate'))
        }
      }
    }
    const subscribe = (change) => {
      install()
      window.addEventListener('popstate', change)
      return () => window.removeEventListener('popstate', change)
    }
    export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => globalThis.routeStatesSearch ?? window.routerSearch ?? window.location.search, () => globalThis.routeStatesSearch ?? ''))
    export const redirect = (path) => { throw new Error('redirect:' + path) }`,
  'next/link': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, onNavigate, onClick, ...rest }) {
      const click = (event) => {
        onClick?.(event)
        if (event.defaultPrevented || !onNavigate) return
        event.preventDefault()
        onNavigate({ preventDefault() {} })
      }
      return createElement('a', { href: String(href), onClick: click, ...rest }, children)
    }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt, onError }) { return createElement('img', { src: String(src), alt, onError }) }`,
  '@/components/ui/toast': 'export const useToast = () => ({ showToast(toast) { (globalThis.routeStatesToasts ??= []).push(toast) } })',
  '@/components/PWAFeatures': 'export const PWAFeatures = () => null',
  '@/app/auth/actions': 'export const signOut = async () => {}',
  // Only the Registration Settings server-render test uses these.
  '@/lib/admin': 'export const requireAdmin = async () => globalThis.routeStatesAccess ?? ({ ok: true, userId: "fixture-admin" })',
  '@/lib/supabase/server': 'const supabase = { rpc: async (name, args) => globalThis.routeStatesRpc(name, args) }; export const getAuthenticatedUser = async () => ({ supabase, user: globalThis.routeStatesUser ?? null }); export const createSupabaseServerClient = async () => supabase',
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
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    // The authentication form's server actions: only their identity matters when it renders.
    if (specifier === './actions' && context.parentURL?.endsWith('/app/auth/AuthForm.tsx')) {
      return stubResolution({ actions: 'export const forgotPassword = async () => "", login = forgotPassword, resetPassword = forgotPassword, signup = forgotPassword, startOAuth = forgotPassword' }, 'actions')
    }
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!inRepo(url) || !/[.]tsx?$/.test(url)) return next(url, context)
    return transpileTsx(url, { es2022: true })
  },
})

const profile = { id: 'fixture-member', display_name: 'Fixture Member', avatar_url: null, is_admin: false }
const json = (body, status = 200) => Response.json(body, { status })
const pending = () => new Promise(() => {})

/** Mounts a page in jsdom; `routes` maps a pathname to a handler (given the request init and URL) returning a Response (or a pending promise); `storage` seeds localStorage before the first render. */
async function mount(t, loadPage, routes, run, storage = {}, viewportWidth = 390) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  window.HTMLElement.prototype.scrollIntoView ??= () => {}
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value)
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
  const mediaListeners = new Set()
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, NodeFilter: window.NodeFilter,
    IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    matchMedia: (query) => ({
      get matches() { return query === '(min-width: 760px)' && viewportWidth >= 760 },
      addEventListener(_event, listener) { mediaListeners.add(listener) },
      removeEventListener(_event, listener) { mediaListeners.delete(listener) },
      addListener(listener) { mediaListeners.add(listener) },
      removeListener(listener) { mediaListeners.delete(listener) },
    }),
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
    return handler instanceof Response ? handler.clone() : handler(init, url)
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
    container, requests, settle, window,
    text: () => container.textContent.replace(/\s+/g, ' '),
    has: (selector) => container.querySelector(selector) !== null,
    async resize(width) {
      await act(async () => {
        viewportWidth = width
        for (const listener of [...mediaListeners]) listener()
      })
      await settle()
    },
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

test('Shows: skeletons while loading, the empty message, and an error with a working Try again', async (t) => {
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
    await view.click('Try again')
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
    assert.match(view.text(), /No shows yet/)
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
      assert.doesNotMatch(view.text(), /No shows yet/, 'a failed load is not shown as an empty history')
      working = true
      await view.click('Try again')
      assert.match(view.text(), /No shows yet/)
      assert.ok(!view.has('[role="alert"]'))
    })
  }
})

// ---- Recap (Phase 8 and its refinement) -----------------------------------------------------------------------------

const recapIds = {
  me: profile.id,
  other: '20000000-0000-4000-8000-0000000000b2',
  show: '10000000-0000-4000-8000-000000000001',
  artist: '40000000-0000-4000-8000-000000000001',
  venue: '50000000-0000-4000-8000-000000000001',
}
const recapMembers = new Map([[recapIds.me, { display_name: 'Fixture Member', username: 'fixture' }], [recapIds.other, { display_name: 'Other Member', username: null }]])
const recapSpending = (year) => ({
  year, total_spend: 123.45, total_shows_with_costs: 1, total_attended_shows: 1, attended_shows_with_costs: 1, attended_spend: 123.45,
  average_per_show: 123.45, spend_by_category: [{ category: 'merch', label: 'Merch', emoji: '', total: 123.45 }],
  most_expensive_show: { show_id: recapIds.show, title: 'Fixture Night', total: 123.45 }, cheapest_show: null, cost_per_artist: null,
})
/** The member's own awards as /api/badges returns them (MAINT-12): stored rows through the shared presentation. */
const recapAwardsFor = async (rows, secrets = []) => {
  const { toAwards } = await import(new URL('lib/achievements/present.ts', root).href)
  return toAwards(rows, new Map(secrets))
}
const achievedIn = (badge_key, year, scope_year = null) =>
  ({ badge_key, scope_year, unlocked_at: `${year}-03-01T12:00:00Z`, metadata: { v: 1, achievedOn: `${year}-02-28`, evidence: {}, rule: 1, origin: 'badges' } })
const secretFixture = ['secret_fixture', { kind: 'artist', name: 'Secret Fixture', description: 'Saw the fixture artist.', imageUrl: null, scope: 'year' }]
const recapTools = async () => ({
  buildRecap: (await import(new URL('lib/recap-stats.ts', root).href)).buildRecap,
  year: (await import(new URL('lib/show-calendar.ts', root).href)).showYear(new Date()),
})
/** Selects a Radix tab (Radix activates on mouse down). */
const selectTab = async (view, name, within = view.container) => {
  const trigger = [...within.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.trim() === name)
  assert.ok(trigger, `no "${name}" tab`)
  const { act } = await import('react')
  await act(async () => { trigger.dispatchEvent(new view.window.MouseEvent('mousedown', { bubbles: true, button: 0 })) })
  await view.settle()
}
const selectedTab = (view, within = view.container) => within.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim()
const count = (view, path) => view.requests.filter((request) => request === path).length

test("Recap 2.0: Personal by default with identity links, unlinked names, concealed spending, the year's own badges and the story; Community apart", async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other, show, artist, venue } = recapIds
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`),
    shows: [
      { id: show, title: 'Fixture Night', date_time: `${year}-02-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston', venue_id: venue, show_artists: [],
        rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }, { user_id: null, name: 'Legacy Lee', status: 'going' }] },
    ],
    lineup: [
      { show_id: show, slot: 0, billed_name: 'Linked Artist', billing: 'Headliner', artist_id: artist },
      { show_id: show, slot: 1, billed_name: 'Loose Name', billing: 'Support', artist_id: null },
    ],
    artists: new Map([[artist, { id: artist, artist_name: 'Linked Artist', disambiguation: null, image_url: 'https://i.scdn.co/image/fixture-artwork' }]]),
    venues: new Map([[venue, { id: venue, name: 'Fixture Hall', city: 'Boston', image_url: null }]]),
    members: recapMembers,
  })
  const badges = {
    awards: await recapAwardsFor([
      achievedIn('first_show', year),
      achievedIn('merch_big_spender', year),
      achievedIn('yearly_warrior', year - 1, year - 1),
      { badge_key: 'then_and_now', scope_year: null, unlocked_at: `${year}-01-05T12:00:00Z` },
      achievedIn('secret_fixture', year, year),
    ], [secretFixture]),
  }
  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json(badges),
  }, async (view) => {
    const href = (path) => view.container.querySelector(`a[href="${path}"]`)
    assert.equal(selectedTab(view), 'Personal', 'Personal is the default view')
    assert.ok(href(`/artists/${artist}`) && href(`/venues/${venue}`) && href(`/shows/${show}`))
    assert.match(view.text(), /Loose Name/, 'the unresolved artist is listed by billed name')
    assert.doesNotMatch(view.text(), /not linked|unlinked names|with artist pages|other billed names/i)
    assert.ok(![...view.container.querySelectorAll('a')].some((a) => a.textContent.includes('Loose Name')))
    assert.ok(!href('/members/fixture'), 'the community leaderboard is not part of the Personal view')
    assert.doesNotMatch(view.text(), /\$123\.45/, 'amounts are concealed by default')
    assert.ok(view.has('[aria-label="Hidden amount"]'))
    await view.click('Reveal spending')
    assert.match(view.text(), /\$123\.45/)
    assert.match(view.text(), /Debut/)
    assert.doesNotMatch(view.text(), /Big Spender/, 'retired spend badges never appear, even to their owner')
    assert.match(view.text(), /Secret Fixture\s*secret/)
    assert.doesNotMatch(view.text(), /Year Warrior/, 'only badges achieved in the selected year')
    assert.doesNotMatch(view.text(), /Then and Now/, 'a historical lifetime award is never placed in a year by its recorded date')

    await selectTab(view, 'Community')
    assert.equal(selectedTab(view), 'Community')
    assert.ok(href('/members/fixture'), 'own leaderboard entry links by username')
    assert.ok(href(`/members/id/${other}`), 'a member without a username links by the stable UUID route')
    assert.ok(![...view.container.querySelectorAll('a')].some((a) => a.textContent.includes('Legacy Lee')), 'imported history is never linked')
    assert.match(view.text(), /Legacy Lee\s*imported history/)
    assert.doesNotMatch(view.text(), /\$|123\.45|Big Spender|Secret Fixture|Debut/, 'no amount and no badge in the community view, even with spending revealed')

    await selectTab(view, 'Personal')
    // Artwork that fails to load (removed upstream) falls back to the icon, never a broken image.
    const art = () => [...view.container.querySelectorAll('img')].filter((img) => img.getAttribute('src') === 'https://i.scdn.co/image/fixture-artwork' && !img.closest('[role="dialog"]'))
    assert.ok(art().length >= 2, 'the identity artwork is shown in the hero and the artist list')
    const { act } = await import('react')
    await act(async () => { for (const img of art()) img.dispatchEvent(new window.Event('error')) })
    await view.settle()
    assert.equal(art().length, 0, 'every failed image is replaced')
    assert.ok(view.has('.recap-hero-art-missing'), 'the hero keeps a placeholder tile')
    await view.click('Play your story')
    const dialog = view.container.ownerDocument.querySelector('[role="dialog"]')
    assert.ok(dialog, 'the story opens')
    assert.doesNotMatch(dialog.textContent, /Big Spender|\$/, 'no spend badge or amount in the story')
  })
})

test('Recap tabs: switching views keeps the year and fetches nothing; changing the year keeps the view', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const yearRecap = (y, shows) => buildRecap({
    year: y, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: Array.from({ length: shows }, (_, i) => ({
      id: `10000000-0000-4000-8000-${String(y * 100 + i).padStart(12, '0')}`, title: `Night ${i}`, date_time: `${y}-03-${String(i + 1).padStart(2, '0')}T01:00:00Z`,
      venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }, { user_id: other, name: null, status: 'going' }],
    })),
  })
  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': (_init, url) => json({
      ...yearRecap(Number(url.searchParams.get('year')), Number(url.searchParams.get('year')) === year ? 3 : 2),
      availableYears: [year, year - 1],
    }),
    '/api/costs/summary': () => json(recapSpending(year)),
    '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const before = ['/api/recap', '/api/costs/summary', '/api/badges'].map((path) => count(view, path))
    assert.deepEqual(before, [1, 1, 1])
    await selectTab(view, 'Community')
    await selectTab(view, 'Personal')
    await selectTab(view, 'Community')
    assert.deepEqual(['/api/recap', '/api/costs/summary', '/api/badges'].map((path) => count(view, path)), before, 'switching views fetches nothing')
    assert.match(view.text(), /6 attendances across 3 shows/)

    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    assert.deepEqual([...periodSelect().options].map((option) => option.value), ['all', String(year), String(year - 1)])
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = String(year - 1)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.equal(selectedTab(view), 'Community', 'the view survives a year change')
    assert.equal(count(view, '/api/recap'), 2, 'one fetch for the new year')
    assert.equal(count(view, '/api/badges'), 1, 'badges are fetched once for every year')
    assert.match(view.text(), /4 attendances across 2 shows/)
    await selectTab(view, 'Personal')
    assert.equal(periodSelect().value, String(year - 1), 'the year is shared by both views')
    assert.match(view.text(), new RegExp(`January 1 to December 31, ${year - 1}`), 'a finished year is shown complete')
    assert.equal(count(view, '/api/recap'), 2)
  })
})

test('Recap rankings and badges: own lists show counts without ranks, community lists share ranks, lists and badges expand and collapse', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, artist } = recapIds
  const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const shows = Array.from({ length: 30 }, (_, i) => ({
    id: sid(i + 1), title: `Night ${i + 1}`, date_time: `${year}-${String((i % 11) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}T01:00:00Z`,
    venue: `Room ${String(i % 9).padStart(2, '0')}`, city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }],
  }))
  // Nova headlines three shows; Ash and Beck support two each (tied 2nd); 27 one-off local acts share 4th, unlinked.
  const lineup = [1, 2, 3].map((n) => ({ show_id: sid(n), slot: 0, billed_name: 'Nova', billing: 'Headliner', artist_id: artist }))
  lineup.push(...[[1, 'Ash'], [2, 'Ash'], [2, 'Beck'], [3, 'Beck']].map(([n, name]) => ({ show_id: sid(n), slot: name === 'Ash' ? 1 : 2, billed_name: name, billing: 'Support', artist_id: null })))
  for (let n = 4; n <= 30; n++) lineup.push({ show_id: sid(n), slot: 0, billed_name: `Local ${String(n).padStart(2, '0')}`, billing: 'Local', artist_id: null })
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), shows, lineup, members: recapMembers, venues: new Map(),
    artists: new Map([[artist, { id: artist, artist_name: 'Nova', disambiguation: null, image_url: null }]]),
  })
  const { DEFINITIONS } = await import(new URL('lib/achievements/catalogue.ts', root).href)
  const standalone = Object.values(DEFINITIONS).filter((d) => d.status === 'active' && !d.tier).slice(0, 15)
  assert.equal(standalone.length, 15)
  const awards = await recapAwardsFor([
    ...standalone.map((d) => achievedIn(d.key, year, d.scope === 'year' ? year : null)),
    achievedIn('secret_fixture', year, year),
  ], [secretFixture])
  const badges = { awards }
  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json(badges),
  }, async (view) => {
    const panel = () => view.container.querySelector('[aria-labelledby="recap-artists"]')
    const rows = () => [...panel().querySelectorAll('.recap-rank-row')]
    const counts = () => rows().map((row) => row.querySelector('.recap-rank-count').textContent)
    const clickIn = async (scope, label) => {
      const button = [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(button, `no "${label}" in: ${scope.textContent.slice(0, 200)}`)
      const { act } = await import('react')
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(panel().textContent, /30 artists/)
    assert.equal(rows().length, 6, 'every ranking starts with the same short list')
    assert.deepEqual(counts(), ['3 shows', '2 shows', '2 shows', '1 show', '1 show', '1 show'])
    assert.equal(panel().querySelector('.recap-rank-pos'), null, 'a member\'s own list has no rank column')
    assert.doesNotMatch(panel().textContent, /=\d|\d=|Tied \d|share a rank/)
    assert.ok(rows()[0].querySelector('a[href^="/artists/"]'), 'a linked artist links to its page')
    assert.ok(!rows()[3].querySelector('a') && !/not linked/.test(rows()[3].textContent), 'an unresolved artist is plain text without an identity disclosure')
    assert.match(panel().textContent, /6 of 30/)
    await clickIn(panel(), 'Show 20 more')
    assert.equal(rows().length, 26)
    await clickIn(panel(), 'Show all 30')
    assert.equal(rows().length, 30)
    assert.match(panel().textContent, /30 of 30/)
    await clickIn(panel(), 'Show fewer')
    assert.equal(rows().length, 6)

    await selectTab(view, 'Support', panel())
    assert.equal(selectedTab(view, panel()), 'Support')
    assert.deepEqual(rows().map((row) => row.querySelector('.recap-rank-name').textContent.trim()), ['Beck', 'Ash'], 'the most recent first')
    assert.deepEqual(counts(), ['2 shows', '2 shows'])
    await selectTab(view, 'Local', panel())
    assert.equal(rows().length, 6, 'a new view starts collapsed')
    assert.match(panel().textContent, /27 artists/)
    await selectTab(view, 'Headliners', panel())
    assert.deepEqual(counts(), ['3 shows'])
    assert.equal(selectedTab(view), 'Personal', 'the billing views do not change the Recap view')

    const venues = view.container.querySelector('[aria-labelledby="recap-venues"]')
    assert.equal(venues.querySelectorAll('.recap-rank-row').length, 6, 'venues start with the same number of rows')
    assert.match(venues.textContent, /6 of 9/)

    const gallery = view.container.querySelector('[aria-labelledby="recap-badges"]')
    const medals = () => gallery.querySelectorAll('.recap-badge').length
    assert.match(gallery.querySelector('.recap-count-pill').textContent, /^16$/, 'the count includes the secret badge')
    assert.equal(medals(), 12)
    const toggle = () => [...gallery.querySelectorAll('button')].find((b) => b.hasAttribute('aria-expanded'))
    assert.equal(toggle().textContent.trim(), 'Show all 16')
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    await clickIn(gallery, 'Show all 16')
    assert.equal(medals(), 16)
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.ok(gallery.querySelector('a[href="/my-profile/badges"]'), 'the full Badges page stays one link away')
    for (const medal of gallery.querySelectorAll('.recap-badge')) {
      const visible = [...medal.childNodes].filter((node) => !node.classList?.contains('sr-only')).map((node) => node.textContent).join('')
      for (const award of awards) assert.ok(!visible.includes(award.description), 'descriptions are not shown by default')
    }
    await clickIn(gallery, 'Show fewer')
    assert.equal(medals(), 12)
  })
})

test('Recap month chart: in a year so far, months not yet reached are distinct from months with no shows', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me } = recapIds
  const night = (n, date) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Night ${n}`, date_time: date,
    venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps: [{ user_id: me, name: null, status: 'going' }] })
  // June 15 of the year: January to June are covered; July to December are not reached yet.
  const recap = buildRecap({
    year, viewerId: me, now: new Date(`${year}-06-15T16:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
    shows: [night(1, `${year}-02-03T01:00:00Z`), night(2, `${year}-02-10T01:00:00Z`), night(3, `${year}-04-10T01:00:00Z`)],
  })
  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    const months = [...view.container.querySelectorAll('.recap-chart-month')]
    assert.deepEqual(months.map((month) => month.dataset.state),
      ['zero', 'peak', 'zero', 'value', 'zero', 'zero', 'future', 'future', 'future', 'future', 'future', 'future'])
    assert.match(months[0].textContent, /January: 0 shows/)
    assert.match(months[6].textContent, /July: not reached yet/)
    assert.ok(!months[6].querySelector('.recap-chart-bar'), 'no zero bar is drawn for a month not yet reached')
    assert.match(view.container.querySelector('.recap-chart').textContent, /Not yet reached/)
    assert.match(view.container.querySelector('.recap-chart').textContent, /3 shows across 2 active months · busiest February/)
    assert.match(view.text(), /So far/)
    assert.match(view.text(), /over 6 months/, 'the per-month figure divides by the months covered')
  })
})

test('Recap empty states: a year without shows, and a year the member attended nothing', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { me, other } = recapIds
  const base = { viewerId: me, now: new Date(`${year}-12-31T00:00:00Z`), lineup: [], artists: new Map(), venues: new Map(), members: recapMembers }
  const routes = (recap) => ({
    '/api/recap': () => json(recap), '/api/costs/summary': () => json(recapSpending(year)), '/api/badges': () => json({ awards: [] }),
  })
  await mount(t, page('app/my-profile/recap/page.tsx'), routes(buildRecap({ ...base, year, shows: [] })), async (view) => {
    assert.match(view.text(), new RegExp(`No shows in ${year}`))
    assert.ok(view.container.querySelector('[aria-labelledby="recap-badges"]'), 'badges stay available')
    assert.ok(!view.text().includes('Play your story'))
    await selectTab(view, 'Community')
    assert.match(view.text(), /The group has no shows to recap/)
  })
  const othersOnly = buildRecap({ ...base, year, shows: [{ id: recapIds.show, title: 'Their Night', date_time: `${year}-02-01T01:00:00Z`, venue: 'Fixture Hall', city: 'Boston',
    venue_id: null, show_artists: [], rsvps: [{ user_id: other, name: null, status: 'going' }] }] })
  await mount(t, page('app/my-profile/recap/page.tsx'), routes(othersOnly), async (view) => {
    assert.match(view.text(), new RegExp(`No attended shows in ${year}`))
    assert.ok(!view.container.querySelector('.recap-chart'), 'no empty chart or rankings')
    await selectTab(view, 'Community')
    assert.match(view.text(), /Other Member/, 'the community year is still shown')
  })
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

test('Recap B-82: rapid period switches ignore stale responses and aborted fetches', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { buildLifetimeRecap } = await import(new URL('lib/recap-stats.ts', root).href)
  const { me } = recapIds
  const now = new Date(`${year}-12-31T00:00:00Z`)
  const makeShows = (y, countShows) => Array.from({ length: countShows }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(y * 100 + i).padStart(12, '0')}`,
    title: `Show ${y}-${i}`, date_time: `${y}-05-${String(i + 1).padStart(2, '0')}T23:00:00Z`,
    venue: `Hall ${y}`, city: 'Boston', venue_id: null, show_artists: [],
    rsvps: [{ user_id: me, name: null, status: 'going' }],
  }))
  const makeYear = (y, countShows) => ({
    ...buildRecap({
      year: y, viewerId: me, now, lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
      shows: makeShows(y, countShows),
    }),
    availableYears: [year, year - 1],
  })
  const allRecap = {
    ...buildLifetimeRecap({
      viewerId: me, now, lineup: [], artists: new Map(), venues: new Map(), members: recapMembers,
      shows: makeShows(year - 1, 1),
    }),
    availableYears: [year, year - 1],
  }
  const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
  const staleRecap2026 = deferred()
  const staleSummary2026 = deferred()
  const staleRecapPrev = deferred()
  let fail2026Fast = false

  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': (init, url) => {
      const p = url.searchParams.get('year')
      if (p === String(year)) {
        if (!fail2026Fast) {
          init?.signal?.addEventListener?.('abort', () => staleRecap2026.reject(new DOMException('Aborted', 'AbortError')))
          return staleRecap2026.promise
        }
        return json(makeYear(year, 2))
      }
      if (p === 'all') return json(allRecap)
      return staleRecapPrev.promise
    },
    '/api/costs/summary': (_init, url) => {
      const p = url.searchParams.get('year')
      if (p === String(year) && !fail2026Fast) return staleSummary2026.promise
      if (p === 'all') return json({ ...recapSpending(year), year: 'all', total_spend: 11.11, attended_spend: 11.11, average_per_show: 11.11 })
      return json({ ...recapSpending(year - 1), total_spend: 22.22, attended_spend: 22.22, average_per_show: 22.22 })
    },
    '/api/badges': () => json({ awards: [] }),
  }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = 'all'
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), /Your concert journey/)
    await view.click('Reveal spending')
    assert.match(view.text(), /\$11\.11/)

    await act(async () => {
      staleRecap2026.resolve(json(makeYear(year, 9)))
      staleSummary2026.resolve(json({ ...recapSpending(year), total_spend: 999.99, attended_spend: 999.99 }))
    })
    await view.settle()
    assert.equal(view.has('[role="alert"]'), false)
    assert.match(view.text(), /Your concert journey/)
    assert.doesNotMatch(view.text(), new RegExp(`Show ${year}-`))
    assert.match(view.text(), /\$11\.11/)
    assert.doesNotMatch(view.text(), /\$999\.99/)

    // Now switch to slow (year - 1) then fast (year), then resolve stale (year - 1)
    fail2026Fast = true
    await act(async () => {
      periodSelect().value = String(year - 1)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await act(async () => {
      periodSelect().value = String(year)
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), new RegExp(`Show ${year}-`))
    await act(async () => {
      staleRecapPrev.resolve(json(makeYear(year - 1, 5)))
    })
    await view.settle()
    assert.equal(view.has('[role="alert"]'), false)
    assert.match(view.text(), new RegExp(`Show ${year}-`))
    assert.doesNotMatch(view.text(), new RegExp(`Show ${year - 1}-`))
  })
})

test('Recap MAINT-14: All-time Personal, Community, chart navigation, and empty personal history', async (t) => {
  const { buildRecap, year } = await recapTools()
  const { buildLifetimeRecap } = await import(new URL('lib/recap-stats.ts', root).href)
  const { me, other, artist, venue } = recapIds
  const now = new Date(`${year}-12-15T18:00:00Z`)
  const mkShow = (n, y, m, attendees) => ({
    id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: `Night ${n}`, date_time: `${y}-${String(m).padStart(2, '0')}-15T23:00:00Z`,
    venue: 'Fixture Hall', city: 'Boston', venue_id: venue, show_artists: [],
    rsvps: attendees.map((user_id) => ({ user_id, name: null, status: 'going' })),
  })
  const shows = [
    mkShow(1, year - 2, 4, [me, other]),
    mkShow(2, year - 2, 5, [me]),
    mkShow(3, year - 1, 6, [other]),
    mkShow(4, year, 2, [me]),
    mkShow(5, year, 3, [me]),
    mkShow(6, year, 4, [me]),
  ]
  const lineup = shows.map((s) => ({ show_id: s.id, slot: 0, billed_name: 'Linked Artist', billing: 'Headliner', artist_id: artist }))
  const artists = new Map([[artist, { id: artist, artist_name: 'Linked Artist', disambiguation: null, image_url: null }]])
  const venues = new Map([[venue, { id: venue, name: 'Fixture Hall', city: 'Boston', image_url: null }]])
  const availableYears = [year, year - 1, year - 2]
  const life = { ...buildLifetimeRecap({ viewerId: me, now, shows, lineup, artists, venues, members: recapMembers }), availableYears }
  const annual = (y) => ({ ...buildRecap({ year: y, viewerId: me, now, shows, lineup, artists, venues, members: recapMembers }), availableYears })
  const badges = { awards: await recapAwardsFor([achievedIn('yearly_warrior', year - 2, year - 2), achievedIn('yearly_warrior', year, year)]) }
  const spendingAll = { ...recapSpending(year), year: 'all', total_spend: 250, attended_spend: 150, cost_per_artist: 75 }

  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': (_init, url) => json(url.searchParams.get('year') === 'all' ? life : annual(Number(url.searchParams.get('year')))),
    '/api/costs/summary': (_init, url) => json(url.searchParams.get('year') === 'all' ? spendingAll : recapSpending(Number(url.searchParams.get('year')))),
    '/api/badges': () => json(badges),
  }, async (view) => {
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const switchTo = async (value) => {
      const { act } = await import('react')
      await act(async () => {
        periodSelect().value = value
        periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
      })
      await view.settle()
    }
    await switchTo('all')
    assert.match(view.text(), /Your concert journey/)
    assert.match(view.text(), /So far/)
    assert.match(view.text(), /Busiest year/)
    assert.match(view.text(), /Longest monthly streak/)
    assert.match(view.text(), /Year by year/)
    assert.match(view.text(), /Milestone shows/)
    assert.match(view.text(), /Achievement collection/)
    assert.match(view.text(), /Yearly ones list their years/)
    assert.match(view.text(), new RegExp(`Year Warrior.*${year}, ${year - 2}`))
    assert.match(view.text(), /How Recap counts/)
    assert.doesNotMatch(view.text(), /Per month/)
    await view.click('Reveal spending')
    assert.match(view.text(), /Per artist attendance/)
    assert.match(view.text(), /\$75\.00/)

    await selectTab(view, 'Community')
    assert.match(view.text(), /The group, all time so far · since/)
    assert.match(view.text(), /Yearly trend/)
    assert.match(view.text(), /Year grid/)
    assert.match(view.text(), /Busiest year/)
    const gridYearBtn = [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === String(year - 2))
    assert.ok(gridYearBtn, 'Community Year grid header button exists')
    const { act } = await import('react')
    await act(async () => { gridYearBtn.click() })
    await view.settle()
    assert.equal(periodSelect().value, String(year - 2))

    await selectTab(view, 'Personal')
    await switchTo('all')
    const yearBtn = [...view.container.querySelectorAll('button')].find((b) => b.textContent.includes(String(year - 2)))
    assert.ok(yearBtn, 'Personal Year by year button exists')
    await act(async () => { yearBtn.click() })
    await view.settle()
    assert.equal(periodSelect().value, String(year - 2))
  })

  // Zero-attendance All-time empty state preserves collection and spending, omits hero/story/copy/artwork
  const lifeEmpty = {
    ...buildLifetimeRecap({ viewerId: me, now, shows: [mkShow(9, year - 1, 6, [other])], lineup, artists, venues, members: recapMembers }),
    availableYears: [year, year - 1],
  }
  await mount(t, page('app/my-profile/recap/page.tsx'), {
    '/api/recap': (_init, url) => json(url.searchParams.get('year') === 'all' ? lifeEmpty : annual(Number(url.searchParams.get('year')))),
    '/api/costs/summary': () => json({ ...recapSpending(year), year: 'all', total_spend: 40, attended_spend: 0, total_attended_shows: 0, cost_per_artist: null }),
    '/api/badges': () => json(badges),
  }, async (view) => {
    const periodSelect = () => view.container.querySelector('select[aria-label="Recap period"]')
    const { act } = await import('react')
    await act(async () => {
      periodSelect().value = 'all'
      periodSelect().dispatchEvent(new view.window.Event('change', { bubbles: true }))
    })
    await view.settle()
    assert.match(view.text(), /Your concert history starts with your first show/)
    assert.match(view.text(), /Achievement collection/)
    assert.match(view.text(), /Your spending/)
    assert.doesNotMatch(view.text(), /Play your story|Copy summary/)
  })
})

test('Badges: skeletons while loading and an error with a retry', async (t) => {
  await mount(t, page('app/my-profile/badges/page.tsx'), { '/api/badges': pending }, async (view) => {
    assert.ok(view.has('[data-slot="skeleton"]'))
  })
  await mount(t, page('app/my-profile/badges/page.tsx'), { '/api/badges': failure }, async (view) => {
    assert.match(alertText(view), /Your achievements could not be loaded/)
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
    assert.match(alertText(view), /Could not load your collection/)
    assert.doesNotMatch(view.text(), /No merch items yet/)
    working = true
    await view.click('Try again')
    assert.match(view.text(), /No merch items yet/)
  })
})

test('Music: loading status, the empty state, the unavailable notice and an error with a retry', async (t) => {
  const feed = page('app/music/page.tsx')
  const empty = { releases: [], pagination: { hasNext: false } }
  await mount(t, feed, { '/api/releases': pending }, async (view) => {
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', /Loading releases/)
  })
  await mount(t, feed, { '/api/releases': (_init, url) => {
    assert.equal(url.searchParams.get('weeks'), '13')
    return json(empty)
  } }, async (view) => {
    assert.equal(view.container.querySelector('.music-range').textContent, '90 days')
    assert.match(view.text(), /No recent releases/)
    assert.match(view.text(), /in the last 90 days/)
  })
  await mount(t, feed, { '/api/releases': json({}, 503) }, async (view) => {
    assert.ok(!view.has('[role="alert"]'), 'Spotify not configured is a notice, not a failure')
  })
  let working = false
  await mount(t, feed, { '/api/releases': () => (working ? json(empty) : failure()) }, async (view) => {
    assert.match(alertText(view), /Could not load releases/)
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
  const actions = (props) => async () => ({
    default: () => createElement(ShowActions, { show, isPast: false, hasLineup: false, onCopyInfo() {}, onCopyLink() {}, ...props }),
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

test('Server-authorized administrator content: loading, empty and error states with a retry', async (t) => {
  const admin = json({ ...profile, is_admin: true })
  const pages = [
    { path: 'app/my-profile/settings/registration/RegistrationMembersTabs.tsx', api: '/api/invitations/admin', loading: /Loading invitations/, empty: /No invitations yet/, failed: /Could not load invitations/, ok: { invitations: [] } },
    { path: 'app/my-profile/badges/admin/BadgesAdmin.tsx', api: '/api/badges/admin', loading: /Loading badge catalog/, empty: /No secret badges yet/, failed: /Could not load badges/, ok: { definitions: [] } },
    { path: 'components/audit/AuditLog.tsx', api: '/api/audit/admin', loading: /Loading the audit log/, empty: /No changes recorded since the log began/, failed: /Could not load the audit log/, ok: { events: [], more: false, actors: [] } },
  ]
  for (const entry of pages) {
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: pending }, async (view) => {
      assert.match(view.container.querySelector('[role="status"]')?.textContent ?? '', entry.loading)
    })
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    let working = false
    await mount(t, adminPage(entry.path), { '/api/profile': admin, [entry.api]: () => (working ? json(entry.ok) : failure()) }, async (view) => {
      assert.match(alertText(view), entry.failed)
      assert.doesNotMatch(view.text(), entry.empty, 'a failed load is not shown as an empty list')
      working = true
      await view.click('Try again')
      assert.match(view.text(), entry.empty)
      assert.ok(!view.has('[role="alert"]'))
    })
    // Profile chrome is independent of leaf authorization. A failed chrome read must not suppress the
    // server-authorized route slot (including its redirects/errors) or prevent management from loading.
    await mount(t, adminPage(entry.path), { '/api/profile': failure, [entry.api]: json(entry.ok) }, async (view) => {
      assert.match(view.text(), entry.empty)
      assert.equal(view.container.querySelector('.settings-admin-toggle'), null)
    })
  }
})

test('a failed profile request is an error with a retry on every page that needs the profile, never an endless spinner (D-09)', async (t) => {
  const pages = ['app/shows/page.tsx', 'app/my-profile/page.tsx', 'app/my-profile/merch/page.tsx', 'app/my-profile/badges/page.tsx',
    'app/my-profile/recap/page.tsx', 'components/settings/SettingsWorkspace.tsx']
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

test('Registration & Members streams only the active tab’s server data and reports unavailable records', async () => {
  const { prerender } = await import('react-dom/static')
  const Page = (await import(new URL('app/my-profile/settings/admin/registration/page.tsx', root).href)).default
  const render = async (search = {}) => {
    const { prelude } = await prerender(await Page({ searchParams: Promise.resolve(search) }))
    return (await new Response(prelude).text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  }
  const quiet = console.error
  console.error = () => {}
  try {
    globalThis.routeStatesUser = { id: 'fixture-admin' }
    globalThis.routeStatesRpc = () => ({ data: null, error: { message: 'down' } })
    const failed = await render()
    assert.match(failed, /Registration settings are unavailable/)
    assert.match(failed, /Reload this page to try again/)
    assert.match(failed, /Unavailable/)
    assert.match(await render({ tab: 'members' }), /Could not load members/)

    // A malformed response is treated the same way: never a half-rendered form.
    globalThis.routeStatesRpc = () => ({ data: { mode: 'sideways' }, error: null })
    assert.match(await render(), /Registration settings are unavailable/)

    const member = { display_name: 'Fixture Account', joined_at: '2026-12-04T00:00:00Z', last_sign_in_at: '2026-12-05T00:00:00Z', email_verified: true, is_admin: true, providers: ['google'] }
    const calls = []
    globalThis.routeStatesRpc = (name, args) => {
      calls.push([name, args?.p_offset])
      return name === 'get_registration_settings'
        ? { data: { mode: 'invite_only', revision: 1, updated_at: '2026-12-04T00:00:00Z', changed_by_name: null }, error: null }
        : { data: { members: args.p_offset === 0 ? Array(25).fill(member) : [member], has_more: args.p_offset === 0 }, error: null }
    }
    const overview = await render()
    assert.match(overview, /Current mode · Invite only/)
    assert.match(overview, /Members 26/)
    assert.doesNotMatch(overview, /Fixture Account/)
    assert.deepEqual(calls.filter(([name]) => name === 'list_registration_members'), [['list_registration_members', 0], ['list_registration_members', 25]])
    calls.length = 0
    const directory = await render({ page: '2' })
    assert.match(directory, /Member Joined Last sign-in Sign-in methods Email/, 'one column header row')
    assert.match(directory, /Fixture Account Role Administrator Joined .*Last sign-in .*Sign-in methods Google Email Verified/)
    assert.deepEqual(calls, [['list_registration_members', 25]])
    calls.length = 0
    const invitationsTab = await render({ tab: 'invitations' })
    assert.match(invitationsTab, /Invite member/)
    assert.doesNotMatch(invitationsTab, /Invite a member/, 'Overview owns the shortcut; the tab has its own button')
    assert.deepEqual(calls, [])
  } finally {
    console.error = quiet
    delete globalThis.routeStatesRpc
    delete globalThis.routeStatesUser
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
  assert.deepEqual(ok.map((toast) => [toast.title, toast.type]), [['Refresh complete', 'success']])
  const partial = await refresh(() => results('success', 'error', 'success'))()
  assert.deepEqual(partial.map((toast) => [toast.title, toast.type]), [['Refresh partly complete', 'info']])
  assert.match(partial[0].description, /1 of 3 artists could not be checked/)
  const all = await refresh(() => results('error', 'error'))()
  assert.deepEqual(all.map((toast) => [toast.title, toast.type]), [['Refresh failed', 'error']])
  const unconfigured = await refresh(() => json({ error: 'Spotify is not configured' }, 503))()
  assert.deepEqual(unconfigured.map((toast) => [toast.title, toast.description]), [['Refresh failed', 'Spotify is not configured']])
  const broken = await refresh(() => json({ error: 'Internal server error' }, 500))()
  assert.deepEqual(broken.map((toast) => [toast.title, toast.type]), [['Refresh failed', 'error']])
  const noArtists = await refresh(() => json({ message: 'No artists found' }))()
  assert.deepEqual(noArtists.map((toast) => toast.title), ['Refresh complete'], 'no artists to check is not a failure')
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
    assert.doesNotMatch(first.className, /outline-(none|hidden)/, 'draws the shared focus ring (D-01)')
    assert.ok(view.container.querySelector('nav[aria-label="Primary"]'), 'the navigation still follows it')
  })
  // Each page rendered inside the shell names its own <main>, so each must carry the anchor target.
  for (const file of [
    'components/home/HomeDashboard.tsx', 'app/music/page.tsx', 'app/shows/page.tsx', 'components/ProfileShell.tsx',
    'components/ProfileLoadError.tsx', 'components/ShowDetail.tsx', 'components/SeriesDetail.tsx', 'components/EntityPage.tsx',
    'components/MemberProfileView.tsx', 'app/not-found.tsx',
  ]) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.equal(source.match(/<main\b/g)?.length, 1, `${file} has one main landmark`)
    assert.match(source, /<main\b[^>]*id="main-content"[^>]*tabIndex=\{-1\}/, `${file} main is the skip-link target`)
  }
  assert.match(readFileSync(new URL('components/settings/SettingsWorkspace.tsx', root), 'utf8'), /<ProfileShell/, 'administration inherits the same main landmark and skip target')
  for (const file of ['components/ShowDetail.tsx', 'components/SeriesDetail.tsx', 'components/EntityPage.tsx', 'components/MemberProfileView.tsx']) {
    assert.match(readFileSync(new URL(file, root), 'utf8'), /<DetailBackLink/, `${file} uses the shared detail return control`)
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

// ---- Phase 5C: series on the Shows list (grouping, Filters > Display options, legacy links, past completion) ----------
const SERIES_A = { id: '30000000-0000-4000-8000-00000000000a', name: 'Winter Tour', type: 'tour', description: null, artwork_url: null }
const listShow = (id, title, day, extra = {}) => ({
  id, title, date_time: `2099-01-${day}T01:00:00Z`, time_local: '20:00', city: 'Boston', venue: 'Hall', myStatus: null,
  rsvps: { going: [], maybe: [], not_going: [] }, ...extra,
})
const upcomingFixture = [
  listShow('10000000-0000-4000-8000-000000000a01', 'Night One', '10', { series_id: SERIES_A.id, series: SERIES_A }),
  listShow('10000000-0000-4000-8000-000000000a02', 'Loose Show', '11'),
  listShow('10000000-0000-4000-8000-000000000a03', 'Night Two', '12', { series_id: SERIES_A.id, series: SERIES_A }),
]
const cards = (view) => [...view.container.querySelectorAll('article.show-row')].map((card) => card.querySelector('.show-title')?.textContent.replace('Past', '').trim())
const seriesCards = (view) => view.container.querySelectorAll('section.series-card')
const shows = { '/api/shows/upcoming': json(upcomingFixture), '/api/shows/past': json(none) }
const GROUPING_KEY = 'show-tracker-show-grouping'

test('Shows: the upcoming and past filters ignore accents in titles, cities, venues and billed artists', async (t) => {
  const upcoming = listShow(upcomingFixture[0].id, 'Éclair Night', '10', { city: 'Montréal', venue: 'Café Étoile', show_artists: [{ artist: 'Tiësto' }] })
  const past = { ...upcoming, title: 'Éclair Rewind', date_time: '2000-01-10T01:00:00Z' }
  await mount(t, page('app/shows/page.tsx'), {
    '/api/shows/upcoming': json([upcoming, upcomingFixture[1]]),
    '/api/shows/past': json({ ...none, shows: [past] }),
  }, async (view) => {
    const search = async (query) => {
      const input = view.container.querySelector('input[type="search"]')
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, query)
        input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    for (const query of ['ECLAIR', 'montreal', 'cafe etoile', 'Tie\u0308sto']) {
      await search(query)
      assert.deepEqual(cards(view), ['Éclair Night'], query)
    }
    await search('night montreal')
    assert.deepEqual(cards(view), [], 'a phrase still has to match within a single field')

    await selectTab(view, 'Past')
    await search('tiesto')
    assert.deepEqual(cards(view), ['Éclair Rewind'])
    await search('missing')
    assert.deepEqual(cards(view), [])
  }, { [GROUPING_KEY]: 'off' })
})

test('Shows: shows of one series are one collapsed card, the count is still of shows, and expanding reveals the real cards', async (t) => {
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.match(view.text(), /3 upcoming shows/, 'stats count individual shows, not cards')
    assert.equal(seriesCards(view).length, 1)
    assert.deepEqual(cards(view), ['Loose Show'], 'the grouped dates are not rendered while collapsed')
    const toggle = view.container.querySelector('section.series-card button[aria-expanded]')
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(toggle.getAttribute('aria-label'), 'Expand Winter Tour, 2 stops')
    assert.ok(view.container.querySelector('section.series-card a[href="/series/' + SERIES_A.id + '"]'), 'the series name links to its page')
    await view.click('Expand Winter Tour, 2 stops')
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'true')
    assert.deepEqual(cards(view).sort(), ['Loose Show', 'Night One', 'Night Two'])
    assert.equal(view.container.querySelector('section.series-card .series-card-body').querySelectorAll('article').length, 2)
    assert.match(view.text(), /3 upcoming shows/)
    await view.click('Collapse Winter Tour, 2 stops')
    assert.deepEqual(cards(view), ['Loose Show'])
    const input = view.container.querySelector('input[type="search"]')
    const search = async (query) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, query)
        input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    await search('Night')
    assert.match(seriesCards(view)[0].textContent, /Tour · 2 stops shown/)
    assert.match(view.text(), /2 upcoming shows/, 'the list total remains individual matching shows')
    await search('Night One')
    assert.equal(seriesCards(view).length, 0)
    assert.deepEqual(cards(view), ['Night One'])
  })
})

test('Shows: with grouping off every show is its own card, and a series with one matching date links to its page', async (t) => {
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.equal(seriesCards(view).length, 0)
    assert.deepEqual(cards(view), ['Night One', 'Loose Show', 'Night Two'])
    assert.ok(view.container.querySelector('a.show-series-link[href="/series/' + SERIES_A.id + '"]'), 'each Detailed card links to its series')
  }, { [GROUPING_KEY]: 'off' })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([upcomingFixture[0], upcomingFixture[1]]), '/api/shows/past': json(none) }, async (view) => {
    assert.equal(seriesCards(view).length, 0, 'one matching date is a normal card even with grouping on')
    assert.deepEqual(cards(view), ['Night One', 'Loose Show'])
    assert.ok(view.container.querySelector('a.show-series-link'), 'with a link to the series')
  })
})

test('Shows: Filters > Display options holds the device-local grouping switch, which Clear filters does not touch', async (t) => {
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Filters'))
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Group RSVP/.test(button.textContent)), 'the desktop disclosure is now Filters')
    await view.click('Filters')
    const heading = [...view.container.querySelectorAll('h3')].find((node) => node.textContent === 'Display options')
    assert.ok(heading, 'Display options section')
    const toggle = view.container.querySelector('[role="switch"]')
    assert.equal(toggle.getAttribute('aria-checked'), 'true', 'grouping defaults to on')
    assert.match(document.getElementById(toggle.getAttribute('aria-labelledby')).textContent, /Group related shows/)
    await act(async () => { toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(window.localStorage.getItem(GROUPING_KEY), 'off')
    assert.equal(view.container.querySelector('[role="switch"]').getAttribute('aria-checked'), 'false')
    assert.equal(seriesCards(view).length, 0)
    assert.equal(heading.closest('.shows-group-panel') !== null, true)
  })
})

test('Shows: a legacy #show- link expands the collapsed series that owns the show, and an unknown show opens its own page', async (t) => {
  globalThis.routeStatesReplaced = []
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.equal(view.container.querySelector('#show-' + upcomingFixture[2].id), null, 'collapsed: the card is not on the page')
    window.location.hash = '#show-' + upcomingFixture[2].id
    await view.settle()
    assert.ok(view.container.querySelector('#show-' + upcomingFixture[2].id), 'the owning series expanded')
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'true')
    const unknown = '10000000-0000-4000-8000-000000000fff'
    window.location.hash = '#show-' + unknown
    await view.settle()
    assert.ok(globalThis.routeStatesReplaced.includes('/shows/' + unknown), 'canonical show page fallback: ' + globalThis.routeStatesReplaced.join())
  })
})

test('Shows: the Past tab completes series cards from the extra dates, counts loaded shows, and falls back to ungrouped when told to', async (t) => {
  const past = (id, title, day, extra = {}) => listShow(id, title, day, { date_time: `2020-01-${day}T01:00:00Z`, ...extra })
  const onPage = [past('10000000-0000-4000-8000-000000000b01', 'Old Night Two', '20', { series_id: SERIES_A.id, series: SERIES_A }), past('10000000-0000-4000-8000-000000000b02', 'Old Loose', '19')]
  const extras = [past('10000000-0000-4000-8000-000000000b03', 'Old Night One', '15', { series_id: SERIES_A.id, series: SERIES_A })]
  const pagination = { page: 1, limit: 20, total: 45, totalPages: 3, hasNext: true, hasPrev: false }
  const openPast = async (view) => {
    const tab = [...view.container.querySelectorAll('[role="tab"]')].find((node) => node.textContent === 'Past')
    await act(async () => { tab.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 })) })
    await view.settle()
  }
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
    await openPast(view)
    assert.match(view.text(), /3 past shows loaded/, 'more pages exist, so the count says loaded; it counts shows inside the series card')
    assert.equal(seriesCards(view).length, 1)
    assert.match(seriesCards(view)[0].textContent, /2 stops/, 'the card is completed with the extra past date')
    assert.deepEqual(cards(view), ['Old Loose'])
    await view.click('Expand Winter Tour, 2 stops')
    assert.deepEqual(cards(view).sort(), ['Old Loose', 'Old Night One', 'Old Night Two'], 'one card per show, none repeated')
  })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: [], seriesShowsTruncated: true, pagination }) }, async (view) => {
    await openPast(view)
    assert.equal(seriesCards(view).length, 0, 'never a silently incomplete series card')
    assert.match(view.text(), /2 past shows loaded/)
    assert.match(view.text(), /too many past shows to display together/)
  })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
    await openPast(view)
  }, { [GROUPING_KEY]: 'off' })
})

// ---- Phase 5: calendar tab, dedicated show page, series page -----------------------------------------------------------

test('Calendar: days belong to their Eastern day, the picked day lists each performance, and a failed month can be retried', async (t) => {
  globalThis.routeStatesSearch = 'view=calendar&month=2099-01&day=2099-01-05'
  const early = '10000000-0000-4000-8000-000000000c01', late = '10000000-0000-4000-8000-000000000c02', newYearsEve = '10000000-0000-4000-8000-000000000c03'
  const month = { month: '2099-01', shows: [
    listShow(early, 'Early Set', '06'), { ...listShow(late, 'Late Set', '06'), date_time: '2099-01-06T03:00:00Z' },
    { ...listShow(newYearsEve, 'Edge Night', '01'), date_time: '2099-02-01T04:30:00Z' }, // 11:30 PM Jan 31 Eastern
  ] }
  try {
    await mount(t, page('app/shows/page.tsx'), { '/api/shows/month': json(month), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
      const days = [...view.container.querySelectorAll('button.cal-day')].map((button) => button.getAttribute('aria-label'))
      assert.ok(days.some((label) => /Jan 5, 2 shows/.test(label)), 'the 03:00Z show is still Jan 5 Eastern: ' + days.join(' | '))
      assert.ok(days.some((label) => /Jan 31, 1 show/.test(label)), 'a show at 11:30 PM Eastern on the 31st stays in January, not February')
      assert.ok(!days.some((label) => /Feb/.test(label)))
      const panel = view.container.querySelector('#cal-panel')
      assert.equal(panel.hidden, false)
      assert.deepEqual([...panel.querySelectorAll('a')].map((link) => link.getAttribute('href')), ['/shows/' + early, '/shows/' + late], 'each performance links to its own page, in time order')
      assert.match(panel.textContent, /Late Set/)
      assert.match(panel.textContent, /Early Set/)
      assert.ok(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent === 'Calendar')
      assert.ok(!view.has('[aria-label="Search shows"]'), 'search and filters belong to the lists, not the calendar')
    })
    let working = false
    await mount(t, page('app/shows/page.tsx'), { '/api/shows/month': () => (working ? json(month) : failure()), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
      assert.match(alertText(view), /Could not load/i)
      working = true
      await view.click('Try again')
      assert.ok(view.has('button.cal-day'))
    })
  } finally { delete globalThis.routeStatesSearch }
})

const SHOW_ID = '10000000-0000-4000-8000-000000000d01'
const showPage = () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId: SHOW_ID }) }))
const seriesPageComponent = () => import(new URL('components/SeriesDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.SeriesDetail, { seriesId: SERIES_A.id }) }))

test('Show page: loading, missing, error with retry, and the Detailed card as the page heading with the member\'s own expenses', async (t) => {
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: pending }, async (view) => { assert.ok(view.has('[aria-label="Loading show"]')) })
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json({ error: 'Show not found' }, 404) }, async (view) => {
    assert.match(view.text(), /This show doesn.t exist/)
    assert.ok(!view.has('[role="alert"]'))
  })
  let working = false
  const ready = listShow(SHOW_ID, 'Dedicated Night', '15', { series_id: SERIES_A.id, series: SERIES_A })
  await mount(t, showPage, {
    [`/api/shows/${SHOW_ID}`]: () => (working ? json(ready) : failure()),
    [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }),
  }, async (view) => {
    assert.match(alertText(view), /Could not load this show/)
    working = true
    await view.click('Try again')
    assert.equal(view.container.querySelector('h1').textContent.replace('Past', '').trim(), 'Dedicated Night')
    assert.ok(view.container.querySelector('a[href="/shows"]'), 'back to the list')
    assert.ok(view.container.querySelector('a.show-series-link[href="/series/' + SERIES_A.id + '"]'), 'the show links to its series')
    assert.ok(view.requests.includes(`/api/shows/${SHOW_ID}/costs`), 'the expenses section loads the caller\'s own costs')
    assert.equal(view.container.querySelectorAll('article.show-row').length, 1)
  })
})

test('Series page: missing and empty states, upcoming-first order, More actions menu, admin-only delete', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const openGroupMenu = async (view) => {
    const trigger = view.container.querySelector('button[aria-label="More group actions"]')
    assert.ok(trigger, 'More group actions menu trigger')
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    return [...doc().querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => node.textContent.trim())
  }
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ error: 'Group not found' }, 404) }, async (view) => {
    assert.match(view.text(), /This group doesn.t exist/)
  })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: [] }) }, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'Winter Tour')
    assert.match(view.text(), /No shows yet/)
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Add show'))
    const menuLabels = await openGroupMenu(view)
    assert.deepEqual(menuLabels, ['Add existing shows', 'Edit group'])
  })
  const dates = [
    listShow('10000000-0000-4000-8000-000000000e01', 'Opening Night', '05', { date_time: '2020-01-05T01:00:00Z', myStatus: 'going' }),
    listShow('10000000-0000-4000-8000-000000000e02', 'Closing Night', '20', { myStatus: 'going', myTicket: { status: 'secured' } }),
  ]
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }) }, async (view) => {
    const headings = [...view.container.querySelectorAll('.detail-section-head > h2')].map((node) => node.textContent)
    assert.deepEqual(headings, ['Next stops', 'Past stops'], 'upcoming first, then past history')
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'])
    assert.match(view.text(), /Tickets secured/)
    assert.match(view.text(), /1 of 1/)
    assert.ok(!view.has('.series-date, .series-date-actions'), 'no standalone Remove button or spacing wrapper beneath the cards')
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Remove from group/.test(button.textContent)), 'the action lives in each card\'s overflow menu')
    assert.deepEqual(await openGroupMenu(view), ['Add existing shows', 'Edit group'], 'delete is for administrators only')
    assert.ok(![...view.container.querySelectorAll('a.show-series-link')].length, 'the page itself already names the series')
  })
  const adminProfile = json({ ...profile, is_admin: true })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), '/api/profile': adminProfile }, async (view) => {
    assert.deepEqual(await openGroupMenu(view), ['Add existing shows', 'Edit group', 'Delete group'])
  })
})

test('Series page: Remove from group lives in the card overflow menu (past and upcoming), detaches without deleting, and cancel or failure keeps the show', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const pastId = '10000000-0000-4000-8000-000000000f01', upcomingId = '10000000-0000-4000-8000-000000000f02'
  const dates = [
    listShow(pastId, 'Opening Night', '05', { date_time: '2020-01-05T01:00:00Z', myStatus: 'going' }),
    listShow(upcomingId, 'Closing Night', '20'),
  ]
  const detach = (id) => `${seriesUrl}/shows/${id}`
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const press = async (view, node) => { await act(async () => { node.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true })) }); await view.settle() }
  const openMenu = async (view, title) => {
    const expand = view.container.querySelector(`button[aria-label="Expand ${title}"]`)
    if (expand) await press(view, expand)
    const trigger = view.container.querySelector(`button[aria-label="More options for ${title}"]`)
    assert.ok(trigger, `the overflow menu of ${title}`)
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    return [...doc().querySelectorAll('[role="menu"] [role="menuitem"]')]
  }
  const removeItem = (items) => items.find((item) => item.textContent.trim() === 'Remove from group')
  const dialogButton = (label) => [...doc().querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === label)

  // Both a past and an upcoming date offer it, keyboard-operable (Enter on the trigger), distinct from the destructive Delete.
  const admin = json({ ...profile, is_admin: true })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), '/api/profile': admin }, async (view) => {
    for (const title of ['Opening Night', 'Closing Night']) {
      const items = await openMenu(view, title)
      const item = removeItem(items)
      assert.ok(item, `${title}: Remove from group is in the menu`)
      assert.ok(item.querySelector('svg'), 'with an icon')
      assert.notEqual(item.getAttribute('data-variant'), 'destructive', 'not styled as Delete')
      const labels = items.map((entry) => entry.textContent.trim())
      assert.ok(labels.indexOf('Remove from group') < labels.indexOf('Delete'), 'kept apart from, and before, the destructive Delete')
      assert.equal(items.find((entry) => entry.textContent.trim() === 'Delete').getAttribute('data-variant'), 'destructive')
      await act(async () => { doc().dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })) })
      await view.settle()
    }
  })

  // Confirmation: Cancel sends nothing; confirming detaches exactly that show and reloads the series.
  let removed = false
  const requests = []
  const routes = {
    [seriesUrl]: () => json({ series: SERIES_A, shows: removed ? dates.filter((show) => show.id !== pastId) : dates }),
    [detach(pastId)]: (init) => { requests.push(init?.method); removed = true; return json({ ok: true }) },
  }
  await mount(t, seriesPageComponent, routes, async (view) => {
    await press(view, removeItem(await openMenu(view, 'Opening Night')))
    assert.match(doc().querySelector('[role="dialog"]').textContent, /Remove from group\?.*Opening Night.*stays in Shows/s)
    await press(view, dialogButton('Cancel'))
    assert.deepEqual(requests, [], 'Cancel sends no request')
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'])

    await press(view, removeItem(await openMenu(view, 'Opening Night')))
    await press(view, dialogButton('Remove'))
    assert.deepEqual(requests, ['DELETE'], 'one DELETE for that show only')
    assert.deepEqual(cards(view), ['Closing Night'], 'the page reloads without the detached date')
    assert.ok(!view.requests.includes(`/api/shows/${pastId}`), 'the show itself is never deleted')
    assert.ok(!doc().querySelector('[role="dialog"]'), 'the dialog closes after success')
  })

  // A failed request keeps the dialog open with the error, keeps the show, and does not reload.
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), [detach(upcomingId)]: json({ error: 'Not allowed' }, 403) }, async (view) => {
    const before = view.requests.filter((path) => path === seriesUrl).length
    await press(view, removeItem(await openMenu(view, 'Closing Night')))
    await press(view, dialogButton('Remove'))
    assert.match(doc().querySelector('[role="dialog"]').textContent, /Not allowed/)
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'], 'the show is preserved')
    assert.equal(view.requests.filter((path) => path === seriesUrl).length, before, 'no reload after a failure')
  })
})

test('Remove from group is offered only where a card is on its own series page', async (t) => {
  // The Shows list renders series dates and loose shows, and ShowActions without the callback has no such item.
  const { ShowActions } = await import(new URL('components/ShowActions.tsx', root).href)
  const show = { id: 'fixture-show', title: 'Fixture Show', date_time: '2099-01-01T01:00:00Z', time_local: '20:00', venue: 'Fixture Hall', city: 'Fixture City' }
  const menu = (props) => async () => ({ default: () => createElement(ShowActions, { show, isPast: false, hasLineup: false, onCopyInfo() {}, onCopyLink() {}, ...props }) })
  for (const [props, expected] of [[{}, false], [{ onRemoveFromSeries() {} }, true]]) {
    await mount(t, menu(props), {}, async (view) => {
      const trigger = view.container.querySelector('button[aria-label="More options for Fixture Show"]')
      await act(async () => { trigger.dispatchEvent(new globalThis.document.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      await view.settle()
      const labels = [...globalThis.document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim())
      assert.equal(labels.includes('Remove from group'), expected)
    })
  }
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Remove from group/.test(button.textContent)))
    const source = readFileSync(new URL('app/shows/page.tsx', root), 'utf8')
    assert.ok(!/onRemoveFromSeries/.test(source), 'the Shows list never passes the callback')
  })
  for (const path of ['components/ShowDetail.tsx', 'components/home/FeaturedShow.tsx']) {
    assert.ok(!/onRemoveFromSeries/.test(readFileSync(new URL(path, root), 'utf8')), `${path} never passes the callback`)
  }
})

test('Series field: archived series (every date started) stay out of the list until asked for, and the show\'s own series is never lost', async (t) => {
  const { SeriesField } = await import(new URL('components/SeriesField.tsx', root).href)
  const row = (id, name, count, first, last, type = null) => ({ id, name, type, description: null, artwork_url: null, show_count: count, first_date: first, last_date: last })
  const ACTIVE = row('30000000-0000-4000-8000-0000000000a1', 'Spring Run', 2, '2020-01-05T01:00:00Z', '2099-01-05T01:00:00Z', 'tour')
  const EMPTY = row('30000000-0000-4000-8000-0000000000a2', 'Planned Tour', 0, null, null)
  const FESTIVAL = row('30000000-0000-4000-8000-0000000000a5', 'Harbor Lights', 0, null, null, 'festival')
  const OTHER = row('30000000-0000-4000-8000-0000000000a6', 'Warehouse Residency', 0, null, null, 'other')
  const OLD_A = row('30000000-0000-4000-8000-0000000000a3', 'Old Tour', 3, '2019-01-05T01:00:00Z', '2019-02-05T01:00:00Z')
  const OLD_B = row('30000000-0000-4000-8000-0000000000a4', 'Last Year Festival', 1, '2020-06-05T01:00:00Z', '2020-06-05T01:00:00Z')
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const field = (props) => async () => ({ default: () => createElement(SeriesField, { value: '', onChange() {}, ...props }) })
  const routes = (series) => ({ '/api/series': json({ series }) })
  const labels = () => [...doc().querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent.trim())
  const open = async (view) => {
    win().HTMLElement.prototype.scrollIntoView ??= () => {} // jsdom has none; the open menu scrolls its selected item into view
    const trigger = view.container.querySelector('[data-slot="select-control"]')
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
  }
  const close = async (view) => { await act(async () => { doc().dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })) }); await view.settle() }
  // The show/hide control is an item inside the open list.
  const toggle = () => [...doc().querySelectorAll('[role="menuitem"]')].find((item) => /^Archived groups/.test(item.textContent.trim()))
  const press = async (view, element) => {
    await act(async () => { element.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true, cancelable: true })) })
    await view.settle()
  }

  // Default view (Add Show): active and empty series only; the archived ones are in a closed section with a count.
  await mount(t, field({}), routes([ACTIVE, EMPTY, FESTIVAL, OTHER, OLD_A, OLD_B]), async (view) => {
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /archived/i.test(button.textContent)), 'nothing under the field')
    await open(view)
    assert.deepEqual([...doc().querySelectorAll('[data-slot="dropdown-menu-label"]')].map((node) => node.textContent),
      ['Tours', 'Festivals', 'Other groups', 'Groups'])
    assert.equal(toggle().textContent.trim(), 'Archived groups (2)')
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    const shown = labels()
    assert.ok(shown.some((label) => /^Spring Run/.test(label)), 'a series with an upcoming date is active')
    assert.ok(shown.some((label) => /^Planned Tour \(no shows yet\)/.test(label)), 'a series with no shows is active')
    assert.ok(!shown.some((label) => /Old Tour|Last Year Festival/.test(label)), 'archived series are hidden by default')
    assert.ok(shown.includes('None') && shown.some((label) => /Create group/.test(label)))

    await press(view, toggle())
    assert.ok(doc().querySelector('[role="menu"]'), 'opening the section leaves the list open')
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.ok(labels().some((label) => /^Old Tour/.test(label)) && labels().some((label) => /^Last Year Festival/.test(label)), 'revealed on request')
    await press(view, toggle())
    assert.ok(!labels().some((label) => /Old Tour/.test(label)), 'hidden again')
    await close(view)
  })

  // Edit Show of a historical show: its own archived series stays listed and selected without revealing the rest.
  await mount(t, field({ value: OLD_A.id, current: { id: OLD_A.id, name: OLD_A.name, description: null, artwork_url: null } }), routes([ACTIVE, OLD_A, OLD_B]), async (view) => {
    assert.match(view.container.querySelector('[data-slot="select-control"]').textContent, /Old Tour/, 'the assigned series is still the selected value')
    await open(view)
    assert.equal(toggle().textContent.trim(), 'Archived groups (2)')
    assert.ok(labels().some((label) => /^Old Tour/.test(label)), 'the current series is listed')
    assert.ok(!labels().some((label) => /Last Year Festival/.test(label)))
    await close(view)
  })

  // Even if the list cannot be loaded, the current series stays selectable (unchanged behaviour).
  await mount(t, field({ value: OLD_A.id, current: { id: OLD_A.id, name: OLD_A.name, description: null, artwork_url: null } }), { '/api/series': () => failure() }, async (view) => {
    await open(view)
    assert.ok(labels().includes('Old Tour'))
    assert.ok(!toggle())
  })

  // Add date on an archived series (series page): the preselected archived series is listed and selected.
  await mount(t, field({ value: OLD_B.id }), routes([ACTIVE, OLD_A, OLD_B]), async (view) => {
    assert.match(view.container.querySelector('[data-slot="select-control"]').textContent, /Last Year Festival/)
    await open(view)
    assert.ok(labels().some((label) => /^Last Year Festival/.test(label)) && !labels().some((label) => /^Old Tour/.test(label)))
    await close(view)
  })

  // An archived series that is the only one and in use has nothing to open or close.
  await mount(t, field({ value: OLD_A.id }), routes([ACTIVE, OLD_A]), async (view) => {
    await open(view)
    assert.ok(!toggle())
    assert.match(doc().querySelector('[role="menu"]').textContent, /Archived/, 'still under its own heading')
    await close(view)
  })

  // Choosing a revealed archived series reports it; no archived series means no link at all.
  let chosen = null
  await mount(t, field({ onChange: (id) => { chosen = id } }), routes([ACTIVE, OLD_A]), async (view) => {
    await open(view)
    await press(view, toggle())
    const item = [...doc().querySelectorAll('[role="menuitemradio"]')].find((entry) => /^Old Tour/.test(entry.textContent.trim()))
    await act(async () => { item.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true })) })
    await view.settle()
    assert.equal(chosen, OLD_A.id)
  })
  await mount(t, field({}), routes([ACTIVE, EMPTY]), async (view) => {
    await open(view)
    assert.ok(!toggle() && !/Archived/.test(doc().querySelector('[role="menu"]').textContent), 'nothing archived: no section')
    await close(view)
  })
})

test('Image dropzone: a file dropped on an existing image reaches the drop handler', async (t) => {
  const { ImageDropzone } = await import(new URL('components/ui/image-dropzone.tsx', root).href)
  for (const hasImage of [false, true]) {
    const seen = []
    const props = {
      id: 'fixture-poster', label: 'Poster', hint: 'Synthetic hint', hasImage, previewUrl: null, onSelect() {}, onRemove() {},
      dragHandlers: { onDragOver: (e) => { e.preventDefault(); seen.push('over') }, onDrop: (e) => { e.preventDefault(); seen.push('drop') } },
    }
    await mount(t, async () => ({ default: () => createElement(ImageDropzone, props) }), {}, async (view) => {
      const target = hasImage
        ? [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Remove')
        : view.container.querySelector('label')
      for (const type of ['dragover', 'drop']) {
        await act(async () => { target.dispatchEvent(new view.window.Event(type, { bubbles: true, cancelable: true })) })
      }
      assert.deepEqual(seen, ['over', 'drop'], hasImage ? 'with an image' : 'with no image')

      assert.ok(!view.container.querySelector('[aria-label="Remove image"]'), 'one Remove, no second X')
      if (!hasImage) return
      const overlay = () => view.container.querySelector('[data-slot="drop-overlay"]')
      const drag = async (type, relatedTarget = null) => {
        const event = new view.window.MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget })
        Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [] } })
        await act(async () => { target.dispatchEvent(event) })
      }
      await drag('dragenter')
      assert.equal(overlay().textContent.trim(), 'Drop to replace image')
      await drag('dragleave', target.parentElement)
      assert.ok(overlay(), 'moving between the preview and its buttons keeps it')
      await drag('dragleave', view.window.document.body)
      assert.ok(!overlay(), 'leaving removes it')
      await drag('dragenter')
      await drag('drop')
      assert.ok(!overlay(), 'dropping removes it')
    })
  }
})

// ---- Lineup editor rows (MAINT-09.7) --------------------------------------------------------------------------------

const lineupId = (n) => `50000000-0000-4000-8000-00000000000${n}`
const savedLineup = [
  { artist: 'Linked Headliner', position: 'Headliner', artist_id: lineupId(1), entry_id: lineupId(4), image_url: 'https://i.scdn.co/image/fixture', spotify_id: '', spotify_url: '' },
  { artist: 'Unmatched Support', position: 'Support', artist_id: null, entry_id: lineupId(5) },
  { artist: 'Unmatched Local', position: 'Local', artist_id: null, entry_id: lineupId(6) },
]

async function lineupEditor(t, routes, run, initial = savedLineup) {
  const state = { list: initial }
  // Imported inside the loader: a menu library first loaded without a DOM never opens.
  const load = async () => {
    const { ShowArtistsManager } = await import(new URL('components/ShowArtistsManager.tsx', root).href)
    const { ToastProvider } = await import(new URL('components/ui/toast.tsx', root).href)
    const { useState } = await import('react')
    const Editor = () => {
      const [list, setList] = useState(initial)
      state.list = list
      return createElement(ShowArtistsManager, { showArtists: list, onArtistsChange: setList, savedArtists: initial })
    }
    return { default: () => createElement(ToastProvider, null, createElement(Editor)) }
  }
  await mount(t, load, routes, async (view) => {
    const doc = view.window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const named = (label) => view.container.querySelector(`[aria-label="${label}"]`)
    const press = (element) => send(element, new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const openMenu = (artist) => send(named(`More options for ${artist}`), new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const items = () => [...doc.querySelectorAll('[role="menuitem"]')]
    const choose = async (artist, label) => { await openMenu(artist); await press(items().find((item) => item.textContent.trim() === label)) }
    const rows = () => [...view.container.querySelectorAll('ol[aria-label="Lineup order"] > li')]
    await run({ view, state, named, press, send, openMenu, items, choose, rows })
  })
}

test('Lineup rows: the full name, billing and Remove are on the row; identity and order actions are in one menu', async (t) => {
  await lineupEditor(t, {}, async ({ view, openMenu, items, send, rows }) => {
    assert.ok(!/Linked$|Not linked/m.test(view.text()), 'no permanent link badge')
    assert.deepEqual(rows().map((row) => row.querySelector('p').textContent), savedLineup.map((entry) => entry.artist), 'names are text, which wraps')
    assert.equal(view.container.querySelectorAll('ol input:not([type="radio"])').length, 0)
    assert.ok(rows()[0].querySelector('img'), 'artist image kept')
    for (const row of rows()) {
      const labels = [...row.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
      assert.equal(labels.length, 2, 'only the menu and Remove')
      assert.match(labels.join('|'), /More options for .*\|Remove /)
      assert.equal(row.querySelectorAll('[role="radiogroup"] input').length, 3, 'segmented billing control')
    }
    await openMenu('Linked Headliner')
    assert.deepEqual(items().map((item) => item.textContent.trim()), ['Edit name', 'Change artist profile', 'Disconnect artist profile', 'Move up', 'Move down'])
    assert.ok(items()[3].hasAttribute('data-disabled'), 'the first entry cannot move up')
    await send(view.window.document, new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await openMenu('Unmatched Local')
    assert.deepEqual(items().map((item) => item.textContent.trim()), ['Edit name', 'Choose artist profile', 'Move up', 'Move down'])
    assert.ok(items()[3].hasAttribute('data-disabled'), 'the last entry cannot move down')
  })
})

test('Lineup menu: moving, disconnecting and renaming keep the entry ids; a changed name still asks about the same act', async (t) => {
  await lineupEditor(t, {}, async ({ view, state, choose, named, press, send }) => {
    await choose('Linked Headliner', 'Move down')
    assert.deepEqual(state.list.map((entry) => entry.entry_id), [lineupId(5), lineupId(4), lineupId(6)])
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'More options for Linked Headliner', 'focus follows the entry')

    await choose('Linked Headliner', 'Disconnect artist profile')
    assert.deepEqual([state.list[1].artist_id, state.list[1].entry_id, state.list[1].artist], [null, lineupId(4), 'Linked Headliner'])
    assert.ok(!/same act as/.test(view.text()), 'disconnecting alone does not ask')

    await choose('Unmatched Local', 'Edit name')
    const input = view.container.querySelector('ol input:not([type="radio"])')
    assert.equal(view.window.document.activeElement, input)
    const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
    await act(async () => { setter.call(input, 'Another Act'); input.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
    await send(input, new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    assert.equal(view.container.querySelectorAll('ol input:not([type="radio"])').length, 0, 'Enter finishes the name')
    assert.equal(state.list[2].entry_id, lineupId(6))
    assert.match(view.text(), /Is this still the same act as “Unmatched Local”\?/)

    await press(named('Remove Unmatched Support'))
    assert.deepEqual(state.list.map((entry) => entry.entry_id), [lineupId(4), lineupId(6)])
  })
})

test('Lineup menu: choosing another artist profile keeps the entry and asks whether it is the same act', async (t) => {
  const identity = { id: lineupId(2), artist_name: 'Replacement Act', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: true }
  await lineupEditor(t, { '/api/artists/identities': () => json({ artists: [identity] }) }, async ({ view, state, choose, named, press }) => {
    await choose('Linked Headliner', 'Change artist profile')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })
    assert.match(view.text(), /Choose the artist profile for “Linked Headliner”/)
    await press(named('Use Replacement Act'))
    assert.deepEqual([state.list[0].artist_id, state.list[0].entry_id, state.list[0].artist], [identity.id, lineupId(4), 'Linked Headliner'])
    assert.match(view.text(), /same act as “Linked Headliner”/)
  })
})

test('Lineup drag handle: releasing over another row moves the entry there once, keeping its id; cancelling does nothing', async (t) => {
  await lineupEditor(t, {}, async ({ view, state, send, rows }) => {
    rows().forEach((row, index) => { row.getBoundingClientRect = () => ({ top: index * 100, bottom: index * 100 + 100 }) })
    const handle = () => rows()[0].querySelector('[data-slot="drag-handle"]')
    const pointer = (type, clientY) => send(handle(), new view.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY }))
    const order = () => state.list.map((entry) => entry.entry_id)

    await pointer('pointerdown', 50)
    await pointer('pointermove', 250)
    assert.deepEqual(order(), [lineupId(4), lineupId(5), lineupId(6)], 'nothing moves while dragging')
    assert.equal(rows()[2].dataset.drop, 'below')
    await pointer('pointercancel', 250)
    assert.deepEqual(order(), [lineupId(4), lineupId(5), lineupId(6)])

    await pointer('pointerdown', 50)
    await pointer('pointermove', 250)
    await pointer('pointerup', 250)
    assert.deepEqual(order(), [lineupId(5), lineupId(6), lineupId(4)])
    assert.equal(handle().getAttribute('aria-hidden'), 'true', 'a pointer shortcut; the menu is the accessible way')
  })
})

// ---- Edit Show opening, Cancel and reopening (MAINT-09.7) ------------------------------------------------------------

const editId = '60000000-0000-4000-8000-000000000001'
const editSeries = { id: '60000000-0000-4000-8000-000000000002', name: 'Fixture Tour', show_count: 1, first_date: '2099-01-01T00:00:00Z', last_date: '2099-01-01T00:00:00Z' }
const persistedShow = {
  id: editId, title: 'Saved Title', date_time: '2099-06-10T00:00:00Z', time_local: '20:00', city: 'Saved City', venue: 'Saved Venue', venue_id: null,
  ticket_url: 'https://example.test/tickets', ticket_provider: null, google_photos_url: null, poster_url: 'https://blob.example.test/saved.png',
  notes: 'Saved notes', series_id: null, series: null, lineup_revision: 3, show_artists: savedLineup,
}

async function showEditor(t, extraRoutes, run, listCopy = { ...persistedShow, title: 'Older list copy' }) {
  // As on the real pages, every click hands over the list's same object, which can be older than what is saved.
  const server = { show: persistedShow, writes: [] }
  const load = async () => {
    const { useShowManagement } = await import(new URL('components/ShowManagement.tsx', root).href)
    const Host = () => {
      const management = useShowManagement({ onChanged() {} })
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => management.editShow(listCopy) }, 'Open editor'),
        management.dialogs)
    }
    return { default: Host }
  }
  await mount(t, load, {
    [`/api/shows/${editId}`]: (init) => {
      if (init?.method && init.method !== 'GET') server.writes.push(init.method)
      return json(server.show)
    },
    '/api/series': () => json({ series: [editSeries] }),
    '/api/upload-poster': () => { server.writes.push('upload'); return json({ url: 'https://blob.example.test/new.png' }) },
    ...extraRoutes,
  }, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const dialog = () => doc.querySelector('[role="dialog"]')
    const button = (text) => [...doc.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text || candidate.getAttribute('aria-label') === text)
    const field = (label) => {
      const node = [...dialog().querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
      assert.ok(node, `no "${label}" field`)
      return doc.getElementById(node.htmlFor)
    }
    const type = async (label, value) => {
      const input = field(label)
      const prototype = Object.getPrototypeOf(input)
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value)
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    const values = () => ({
      ...Object.fromEntries(['Title', 'Date', 'Time', 'Venue', 'City', 'Ticket URL', 'Notes'].map((label) => [label, field(label).value])),
      series: field('Part of').textContent,
      poster: dialog().querySelector('img[src*="blob"]')?.getAttribute('src') ?? null,
      lineup: [...dialog().querySelectorAll('ol[aria-label="Lineup order"] > li p')].map((node) => node.textContent),
    })
    await run({ view, server, send, press, dialog, button, field, type, values, open: () => press(button('Open editor')) })
  })
}

test('Edit Show: unchanged closes at once; Cancel, Escape and Close prompt before discarding unsaved changes, and reopening shows what is saved', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:replacement')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  await showEditor(t, {}, async ({ view, server, send, press, dialog, button, field, type, values, open }) => {
    await open()
    const saved = values()
    assert.deepEqual(saved, {
      Title: 'Saved Title', Date: '2099-06-09', Time: '20:00', Venue: 'Saved Venue', City: 'Saved City',
      'Ticket URL': 'https://example.test/tickets', Notes: 'Saved notes', series: 'None',
      poster: 'https://blob.example.test/saved.png', lineup: savedLineup.map((entry) => entry.artist),
    })

    // Unchanged form closes at once without prompting.
    await press(button('Cancel'))
    assert.ok(!dialog(), 'unchanged form closes immediately')
    await open()

    const changeEverything = async () => {
      for (const [label, value] of [['Title', 'Unsaved'], ['Date', '2099-07-01'], ['Time', '22:00'], ['Venue', 'Unsaved Venue'], ['City', 'Unsaved City'], ['Ticket URL', 'https://example.test/other'], ['Notes', 'Unsaved notes']]) await type(label, value)
      await send(field('Part of'), new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await press([...view.window.document.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.startsWith('Fixture Tour')))
      await press(button('Remove Unmatched Support'))
    }
    const exits = {
      'Cancel after removing the poster': {
        prepare: async () => { await press(button('Remove')) },
        trigger: async () => { await press(button('Cancel')) },
      },
      'Escape after replacing the poster': {
        prepare: async () => {
          const drop = new view.window.MouseEvent('drop', { bubbles: true, cancelable: true })
          Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [{ name: 'new.png', type: 'image/png', size: 10 }] } })
          await send(dialog().querySelector('img[src*="blob"]'), drop)
          assert.equal(values().poster, 'blob:replacement')
        },
        trigger: async () => {
          await send(view.window.document.activeElement, new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        },
      },
      'the close button': {
        prepare: async () => {},
        trigger: async () => { await press(button('Close')) },
      },
    }
    for (const [name, exit] of Object.entries(exits)) {
      await changeEverything()
      await exit.prepare()
      assert.equal(values().Title, 'Unsaved', name)
      assert.match(values().series, /Fixture Tour/, name)
      assert.equal(values().lineup.length, 2, name)
      await exit.trigger()
      assert.match(view.window.document.body.textContent, /Discard changes\?/, `${name} asks before discarding`)
      await press(button('Keep editing'))
      assert.equal(values().Title, 'Unsaved', `${name}: Keep editing preserves changes`)
      await exit.trigger()
      await press(button('Discard'))
      assert.ok(!dialog(), `${name} closes after Discard`)
      await open()
      assert.deepEqual(values(), saved, name)
    }
    assert.deepEqual(server.writes, [], 'nothing was saved or uploaded')

    // Another member saves in between: the next opening shows it.
    await press(button('Cancel'))
    server.show = { ...persistedShow, title: 'Changed by another member', lineup_revision: 4, show_artists: savedLineup.slice(0, 1) }
    await open()
    assert.deepEqual([values().Title, values().lineup], ['Changed by another member', ['Linked Headliner']])
  })
})

test('Edit Show: when the saved show cannot be read, no editor opens and the member is told', async (t) => {
  await showEditor(t, { [`/api/shows/${editId}`]: () => failure() }, async ({ dialog, open }) => {
    globalThis.routeStatesToasts = []
    await open()
    assert.ok(!dialog())
    assert.equal(globalThis.routeStatesToasts.at(-1)?.title, 'Could not open the show')
  })
})

// ---- Stacked dialogs and focus return (MAINT-09.7) -------------------------------------------------------------------

const contents = (doc) => [...doc.querySelectorAll('[data-slot="dialog-content"]')]
const overlays = (doc) => [...doc.querySelectorAll('[data-slot="dialog-overlay"]')]

test('Series dialog over Edit Show: narrower and lifted; Escape and Cancel close only it, keep the form and return focus', async (t) => {
  const created = { id: '60000000-0000-4000-8000-000000000003', name: 'Brand New Tour', type: 'tour' }
  let createBody
  await showEditor(t, { '/api/series': (init) => {
    if (init?.method !== 'POST') return json({ series: [editSeries] })
    createBody = JSON.parse(init.body)
    return json({ series: created }, 201)
  } },
    async ({ view, send, press, button, field, type, values, open }) => {
      const { window } = view
      const doc = window.document
      Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 512 } })
      await open()
      assert.ok(!contents(doc)[0].hasAttribute('data-nested'), 'a single dialog is ordinary')
      await type('Title', 'Typed but not saved')
      const select = field('Part of')
      const openChild = async () => {
        await send(select, new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await press([...doc.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.startsWith('Create group')))
        assert.equal(contents(doc).length, 2)
      }
      const parentTitle = () => contents(doc)[0].querySelector('input').value
      const closed = (how) => {
        assert.equal(contents(doc).length, 1, `${how}: only the child closed`)
        assert.ok(!contents(doc)[0].hasAttribute('data-covered'), `${how}: the parent is active again`)
        assert.equal(parentTitle(), 'Typed but not saved', `${how}: the form is kept`)
        assert.equal(doc.activeElement, select, `${how}: focus returns to the Series field`)
      }

      await openChild()
      const [parent, child] = contents(doc)
      assert.ok(parent.hasAttribute('data-covered'))
      assert.ok(child.hasAttribute('data-nested'))
      assert.equal(child.style.width, 'max(440px, min(20rem, 512px))', '86% of the parent, never under a comfortable width where there is room')
      assert.deepEqual(overlays(doc).map((node) => node.hasAttribute('data-nested')), [false, true], 'the page is darkened once')
      assert.ok(child.contains(doc.activeElement), 'focus is in the child')
      await send(doc.activeElement, new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      closed('Escape')

      await openChild()
      await press([...contents(doc)[1].querySelectorAll('button')].find((node) => node.textContent.trim() === 'Cancel'))
      closed('Cancel')

      await openChild()
      const name = contents(doc)[1].querySelector('input')
      const typeControl = contents(doc)[1].querySelector('select')
      assert.equal(typeControl.value, '')
      assert.equal(typeControl.required, true)
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name, created.name)
        name.dispatchEvent(new window.Event('input', { bubbles: true }))
        typeControl.value = 'tour'
        typeControl.dispatchEvent(new window.Event('change', { bubbles: true }))
      })
      await press([...contents(doc)[1].querySelectorAll('button')].find((node) => node.textContent.trim() === 'Create group'))
      closed('Create')
      assert.equal(createBody.type, 'tour')
      assert.match(values().series, /Brand New Tour/)
      assert.ok(button('Save changes'))
    })
})

test('Dialogs from a menu return focus to its button; a confirmation declared beside its parent still stacks over it', async (t) => {
  const load = async () => {
    const { useState } = await import('react')
    const menu = await import(new URL('components/ui/dropdown-menu.tsx', root).href)
    const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
    const { ConfirmDialog } = await import(new URL('components/ui/confirm-dialog.tsx', root).href)
    const Page = () => {
      const [open, setOpen] = useState(false)
      const [confirm, setConfirm] = useState(false)
      return createElement('div', null,
        createElement(menu.DropdownMenu, null,
          createElement(menu.DropdownMenuTrigger, { 'aria-label': 'More options' }, '…'),
          createElement(menu.DropdownMenuContent, null, createElement(menu.DropdownMenuItem, { onSelect: () => setOpen(true) }, 'Edit'))),
        createElement(Dialog, { open, onOpenChange: setOpen },
          createElement(DialogContent, null, createElement(DialogTitle, null, 'Parent'),
            createElement('button', { type: 'button', onClick: () => setConfirm(true) }, 'Discard…'))),
        createElement(ConfirmDialog, { open: confirm, onOpenChange: setConfirm, title: 'Discard changes?', description: 'Not saved.', confirmLabel: 'Discard', onConfirm() {} }))
    }
    return { default: Page }
  }
  await mount(t, load, {}, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const key = (element, name) => send(element, new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const trigger = doc.querySelector('[aria-label="More options"]')
    await key(trigger, 'Enter')
    await press(doc.querySelector('[role="menuitem"]'))
    const opener = [...doc.querySelectorAll('button')].find((node) => node.textContent === 'Discard…')
    opener.focus()
    await press(opener)
    assert.equal(contents(doc).length, 2)
    assert.ok(contents(doc)[0].hasAttribute('data-covered') && contents(doc)[1].hasAttribute('data-nested'))
    await key(doc.activeElement, 'Escape')
    assert.equal(contents(doc).length, 1, 'Escape closes the top dialog only')
    assert.equal(doc.activeElement, opener)
    await key(doc.activeElement, 'Escape')
    assert.equal(contents(doc).length, 0)
    assert.equal(doc.activeElement, trigger, 'back to the menu button, not the page body')
  })
})

// ---- Settings categories (MAINT-08.3) --------------------------------------------------------------------------------

function adminPage(path, registrationSearch = '?tab=invitations') {
  return async () => {
    const id = path.includes('/registration/') ? 'registration' : path.includes('/audit/') ? 'audit-log' : 'secret-badges'
    const { settingsHref, registrationTabFromSearch } = await import(new URL('lib/settings-sections.ts', root).href)
    window.history.replaceState(null, '', settingsHref(id) + (id === 'registration' ? registrationSearch : ''))
    const Workspace = (await page('components/settings/SettingsWorkspace.tsx')()).default
    if (id === 'registration') {
      const { RegistrationMembersTabs } = await import(new URL(path, root).href)
      const { useSearchParams } = await import('next/navigation')
      function Content() {
        const tab = registrationTabFromSearch(Object.fromEntries(useSearchParams()))
        return createElement(RegistrationMembersTabs, { tab, memberCount: 3, policy: 'Registration mode options', members: 'Member directory' })
      }
      return { default: () => createElement(Workspace, null, createElement(Content)) }
    }
    const Content = (await page(path)()).default
    return { default: () => createElement(Workspace, null, createElement(Content)) }
  }
}
const settingsPage = async () => { if (window.location.pathname === '/') window.history.replaceState(null, '', '/my-profile/settings'); return page('components/settings/SettingsWorkspace.tsx')() }
const memberProfile = { ...profile, username: 'fixture', bio: 'Synthetic bio.' }
const adminProfile = { ...memberProfile, is_admin: true }
const settingsRoutes = (who) => ({ '/api/profile': json(who), '/api/profile/expense-visibility': json({ show_expenses_by_default: false }) })
const registrationTabsPath = 'app/my-profile/settings/registration/RegistrationMembersTabs.tsx'
// MAINT-22 (22E): grouped as Content management, Community and System, in that order.
const adminHrefs = ['/my-profile/settings/admin/shows', '/my-profile/settings/admin/artists', '/my-profile/settings/admin/releases', '/my-profile/settings/admin/venues', '/my-profile/settings/admin/groups', '/my-profile/settings/admin/bulk-importer', '/my-profile/settings/admin/registration', '/my-profile/settings/admin/badges', '/my-profile/settings/admin/integrations', '/my-profile/settings/admin/data', '/my-profile/settings/admin/audit']

const categoryLinks = (view) => [...view.container.querySelectorAll('.settings-nav-link')].map((link) => link.dataset.section)
const visibleHeadings = (view) => [...view.container.querySelectorAll('h2')].filter((heading) => !heading.closest('[hidden]')).map((heading) => heading.textContent)
const adminLinks = (view) => [...view.container.querySelectorAll('a')].map((link) => link.getAttribute('href')).filter((href) => adminHrefs.includes(href))
async function follow(view, selector) {
  const link = view.window.document.querySelector(selector)
  assert.ok(link, 'no link ' + selector)
  await act(async () => { link.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })) })
  await view.settle()
}
const category = (id) => `.settings-nav-link[data-section="${id}"]`
async function go(view, query) {
  await act(async () => { view.window.history.pushState(null, '', '/my-profile/settings' + query) })
  await view.settle()
}
async function type(view, field, value) {
  const prototype = field.tagName === 'TEXTAREA' ? view.window.HTMLTextAreaElement.prototype : view.window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  await act(async () => {
    setter.call(field, value)
    field.dispatchEvent(new view.window.Event('input', { bubbles: true }))
  })
}

test('Settings: each category has a canonical path and the base route remains the responsive directory', async (t) => {
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    assert.deepEqual(categoryLinks(view), ['account', 'appearance', 'privacy'])
    assert.equal(view.container.querySelector('.settings').dataset.view, 'directory')
    assert.deepEqual(visibleHeadings(view), ['Account'])
    for (const [id, title] of [['appearance', 'Appearance'], ['privacy', 'Privacy'], ['account', 'Account']]) {
      await follow(view, category(id))
      assert.equal(view.window.location.pathname, '/my-profile/settings/' + id)
      assert.equal(view.container.querySelector('.settings').dataset.view, 'category')
      assert.deepEqual(visibleHeadings(view), [title])
    }

    await go(view, '/privacy')
    assert.deepEqual(visibleHeadings(view), ['Privacy'])
    assert.match(view.text(), /Expense visibility.*Your expense amounts are hidden by default.*Temporarily revealing or hiding expenses on a page does not change your saved preference.*Your preference applies across all your devices.*Other members cannot see your expenses/)
  })
})

test('Settings: a saved #appearance link opens Appearance', async (t) => {
  const bookmarked = async () => {
    window.history.replaceState(null, '', '/my-profile/settings#appearance')
    return settingsPage()
  }
  await mount(t, bookmarked, settingsRoutes(memberProfile), async (view) => {
    assert.equal(view.window.location.pathname, '/my-profile/settings/appearance')
    assert.deepEqual(visibleHeadings(view), ['Appearance'])
  })
})

test('Settings: the canonical Account includes identity, read-only community rows, visibility and sign out', async (t) => {
  await mount(t, async () => {
    window.history.replaceState(null, '', '/my-profile/settings/account')
    return settingsPage()
  }, settingsRoutes(memberProfile), async (view) => {
    assert.equal(view.window.location.pathname, '/my-profile/settings/account')
    assert.deepEqual(visibleHeadings(view), ['Account'])
    assert.ok(!view.has('#settings-bio'))
    assert.match(view.text(), /@fixture/)
    assert.match(view.text(), /Synthetic bio/)
    assert.match(view.text(), /Fixture Member/)
    assert.match(view.text(), /never your email, tickets or expenses/)
    assert.doesNotMatch(view.text(), /Your name and photo are changed under/)
    for (const label of ['Edit profile', 'Edit username', 'Edit bio', 'Sign out']) {
      assert.ok([...view.container.querySelectorAll('button')].some((button) => (button.getAttribute('aria-label') ?? button.textContent.trim()) === label), label)
    }
    assert.ok(view.has('a[href="/members/fixture"]'))
    const account = view.container.querySelector('.settings-card')
    assert.ok(account.querySelector('.settings-account-group').compareDocumentPosition(account.querySelector('.settings-signout')) & view.window.Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

test('Integrated administration pages authorize on the server before returning management components', async () => {
  for (const path of ['app/my-profile/settings/admin/page.tsx', 'app/my-profile/settings/admin/registration/page.tsx', 'app/my-profile/settings/admin/invitations/page.tsx', 'app/my-profile/settings/admin/badges/page.tsx', 'app/my-profile/settings/admin/bulk-importer/page.tsx', 'app/my-profile/settings/admin/artists/page.tsx', 'app/my-profile/settings/admin/groups/page.tsx', 'app/my-profile/settings/admin/audit/page.tsx', 'app/my-profile/settings/admin/shows/page.tsx', 'app/my-profile/settings/admin/venues/page.tsx', 'app/my-profile/settings/admin/integrations/page.tsx', 'app/my-profile/settings/admin/data/page.tsx', 'app/my-profile/settings/registration/page.tsx', 'app/my-profile/invitations/admin/page.tsx', 'app/my-profile/badges/admin/page.tsx']) {
    const Page = (await import(new URL(path, root).href)).default
    for (const status of [401, 403]) {
      globalThis.routeStatesAccess = { ok: false, response: { status } }
      await assert.rejects(() => Page({ searchParams: Promise.resolve({}) }), /redirect/)
    }
  }
  delete globalThis.routeStatesAccess
})

test('Integrated administration keeps the shared Settings and Profile navigation, highlights its destination and expands on direct entry', async (t) => {
  for (const [file, id, label, api, data] of [
    [registrationTabsPath, 'registration', 'Registration & Members', '/api/invitations/admin', { invitations: [] }],
    ['app/my-profile/badges/admin/BadgesAdmin.tsx', 'secret-badges', 'Secret Badges', '/api/badges/admin', { definitions: [] }],
  ]) {
    await mount(t, adminPage(file), { '/api/profile': json(adminProfile), [api]: json(data) }, async (view) => {
      assert.equal(view.container.querySelectorAll('main#main-content').length, 1)
      assert.ok(view.has('nav[aria-label="Profile"]'))
      assert.equal(view.container.querySelector(`${category(id)}[aria-current="page"]`)?.textContent, label)
      assert.ok(!view.has(category('invitations')))
      const toggle = view.container.querySelector('.settings-admin-toggle')
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      assert.ok(!view.container.querySelector('#settings-admin-navigation').hidden)
      await act(async () => toggle.click())
      assert.equal(toggle.getAttribute('aria-expanded'), 'false')
      assert.ok(view.container.querySelector('#settings-admin-navigation').hidden)
      await act(async () => toggle.click())
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      assert.equal(view.container.querySelector('a.settings-back').getAttribute('href'), '/my-profile/settings/admin')
    }, {}, 1440)
    // Member/signed-out denial is exercised against the actual server leaves above. Mounting their raw
    // client content bypasses that boundary and would not represent an application entry point.
  }
})

test('Registration & Members shares invitation counts, keeps the signup link across tabs and honors old member bookmarks', async (t) => {
  const invitation = { id: 'fixture-invite', email: 'example@example.invalid', status: 'pending', created_at: '2026-12-04T00:00:00Z', expires_at: '2026-12-11T00:00:00Z', note: null }
  const load = (init) => init?.method === 'POST' ? json({ invitation, signupUrl: '/auth/signup?token=fixture' }, 201) : json({ invitations: [invitation] })
  const routes = { ...settingsRoutes(adminProfile), '/api/invitations/admin': load }

  await mount(t, adminPage(registrationTabsPath, ''), routes, async (view) => {
    const selectedTab = () => view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
    const openTab = async (name) => {
      const tab = [...view.container.querySelectorAll('[role="tab"]')].find((item) => item.textContent === name)
      await act(async () => tab.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    }
    assert.equal(selectedTab(), 'Overview')
    assert.match(view.text(), /Members3Invitations1Pending invitations1/)
    await view.click('Invite a member')
    assert.equal(view.window.location.search, '?tab=invitations')
    assert.equal(selectedTab(), 'Invitations')
    // MAINT-19D: the Overview shortcut opens the Invitations tab with its Invite member dialog, focused on Email.
    const dialog = () => view.window.document.querySelector('[role="dialog"]')
    const clickInDialog = async (label) => {
      const button = [...(dialog()?.querySelectorAll('button') ?? [])].find((candidate) => candidate.textContent.trim() === label)
      assert.ok(button, `no "${label}" button in the dialog`)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    assert.match(dialog()?.textContent ?? '', /Invite a member/)
    assert.equal(view.window.document.activeElement?.getAttribute('name'), 'email')
    await type(view, dialog().querySelector('input[name="email"]'), invitation.email)
    await clickInDialog('Create invitation')
    assert.match(dialog()?.textContent ?? '', /Invitation ready/)
    assert.match(dialog()?.querySelector('input[readonly]')?.value ?? '', /\/auth\/signup\?token=fixture$/)
    await clickInDialog('Done')
    assert.equal(dialog(), null)
    const signupLink = () => view.container.querySelector('input[readonly]')
    assert.match(signupLink()?.value ?? '', /\/auth\/signup\?token=fixture$/, 'the link stays available on the Invitations tab after the dialog closes')
    await openTab('Members')
    assert.equal(view.window.location.search, '?tab=members')
    assert.equal(selectedTab(), 'Members')
    assert.equal(signupLink()?.closest('[role="tabpanel"]').hidden, true)
    await openTab('Invitations')
    assert.equal(selectedTab(), 'Invitations')
    assert.match(signupLink()?.value ?? '', /\/auth\/signup\?token=fixture$/)
  })

  await mount(t, adminPage(registrationTabsPath, '#members'), routes, async (view) => {
    assert.equal(view.window.location.search, '?tab=members')
    assert.equal(view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent, 'Members')
  })

  await mount(t, adminPage(registrationTabsPath, ''), routes, async (view) => {
    await act(async () => {
      view.window.history.replaceState(null, '', '#members')
      view.window.dispatchEvent(new view.window.Event('hashchange'))
    })
    assert.equal(view.window.location.search, '?tab=members')
  })
})

test('Settings: Administration is one mobile directory row or one desktop disclosure through live breakpoint changes', async (t) => {
  for (const who of [adminProfile, memberProfile]) {
    await mount(t, settingsPage, settingsRoutes(who), async (view) => {
      const shell = view.container.querySelector('.settings')
      const profileReads = view.requests.filter((url) => url === '/api/profile').length
      for (const width of [320, 390, 759, 760, 1440, 390, 760, 320]) {
        await view.resize(width)
        const mobile = width < 760
        assert.equal(view.container.querySelectorAll('.settings-admin-toggle').length, who.is_admin && !mobile ? 1 : 0, `${width}px disclosure`)
        assert.equal(view.container.querySelectorAll(category('administration')).length, who.is_admin && mobile ? 1 : 0, `${width}px directory row`)
        assert.equal(view.container.querySelectorAll('#settings-admin-navigation').length, who.is_admin && !mobile ? 1 : 0)
        assert.equal(view.container.querySelectorAll('.settings-nav > nav > ul > li').length, who.is_admin ? 4 : 3)
        assert.equal(view.container.querySelector('.settings'), shell, 'resize retains the workspace')
        if (who.is_admin && mobile) {
          assert.ok(view.has(`${category('administration')} .settings-row-desc`))
          assert.ok(view.has(`${category('administration')} .settings-row-chevron`))
        }
      }
      assert.equal(view.requests.filter((url) => url === '/api/profile').length, profileReads)
      if (who.is_admin) {
        await follow(view, category('administration'))
        assert.equal(view.window.location.pathname, '/my-profile/settings/admin')
        assert.equal(view.container.querySelectorAll('.settings-rows > li').length, adminHrefs.length)
        await follow(view, 'a.settings-back')
        assert.equal(view.window.location.pathname, '/my-profile/settings')
      }
    })
  }
})

test('Settings: Administration is listed and rendered for administrators only, also by direct URL', async (t) => {
  const direct = async () => {
    window.history.replaceState(null, '', '/my-profile/settings/admin')
    return settingsPage()
  }
  await mount(t, direct, settingsRoutes(memberProfile), async (view) => {
    assert.ok(!categoryLinks(view).includes('administration'))
    assert.equal(view.window.location.pathname, '/my-profile/settings', 'a member is returned to the directory')
    assert.deepEqual(adminLinks(view), [])
    assert.doesNotMatch(view.text(), /Registration settings|Secret [Bb]adges|Integrations & Jobs|Data Management/)
  })
  await mount(t, direct, settingsRoutes(adminProfile), async (view) => {
    assert.ok(categoryLinks(view).includes('administration'))
    assert.equal(view.window.location.pathname, '/my-profile/settings/admin')
    assert.ok(adminHrefs.every((href) => adminLinks(view).includes(href)))
  })
  // Nothing administrative appears while the role is unknown.
  await mount(t, direct, { '/api/profile': failure }, async (view) => {
    assert.deepEqual(adminLinks(view), [])
    assert.match(alertText(view), /Your profile could not be loaded/)
  })
})

test('Settings: unsaved Account edits survive switching categories and are confirmed before leaving', async (t) => {
  globalThis.routeStatesPushed = []
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    const doc = view.window.document
    const bio = () => view.container.querySelector('#settings-bio')
    const marked = () => /Unsaved/.test(view.container.querySelector(category('account')).textContent)
    const leaving = () => /Discard unsaved changes/.test(doc.body.textContent)
    const press = async (label) => {
      const button = [...doc.querySelectorAll('button')].find((entry) => entry.textContent.trim() === label)
      await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    await follow(view, category('account'))
    assert.ok(!marked())
    await view.click('Edit bio')
    await type(view, bio(), 'A draft that is not saved.')
    assert.ok(marked())
    await follow(view, category('privacy'))
    await follow(view, category('account'))
    assert.equal(bio().value, 'A draft that is not saved.')
    assert.ok(!leaving(), 'switching categories never asks')

    await follow(view, 'a[href="/members/fixture"]')
    assert.ok(leaving())
    await press('Keep editing')
    assert.ok(!leaving())
    assert.equal(bio().value, 'A draft that is not saved.')
    assert.deepEqual(globalThis.routeStatesPushed.filter((path) => !path.startsWith('/my-profile/settings')), [])

    await follow(view, 'a[href="/members/fixture"]')
    await press('Discard changes')
    assert.deepEqual(globalThis.routeStatesPushed.filter((path) => !path.startsWith('/my-profile/settings')), ['/members/fixture'])

    await type(view, bio(), 'Synthetic bio.')
    assert.ok(!marked(), 'typing back the saved value is not a change')
  })
  delete globalThis.routeStatesPushed
})

test('Account: drafts are protected before administration and sign-out; bio failure keeps input and successful retry clears the marker', async (t) => {
  let fail = true
  const writes = []
  const routes = { ...settingsRoutes(adminProfile), '/api/profile/bio': (init) => {
    writes.push(JSON.parse(init.body))
    return fail ? json({ error: 'Save refused' }, 500) : json({ bio: 'My saved bio.' })
  } }
  await mount(t, settingsPage, routes, async (view) => {
    await follow(view, category('account'))
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'My saved bio.')
    await follow(view, 'a[href="/members/fixture"]')
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /Discard unsaved changes/)
    const keepEditing = async () => {
      const button = [...view.window.document.querySelectorAll('[role="dialog"] button')].find((entry) => entry.textContent.trim() === 'Keep editing')
      await act(async () => button.click())
      await view.settle()
    }
    await keepEditing()
    await view.click('Sign out')
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /Discard changes and sign out/)
    await keepEditing()
    assert.equal(view.container.querySelector('#settings-bio').value, 'My saved bio.')
    await view.click('Save bio')
    assert.match(alertText(view), /Save refused/)
    assert.equal(view.container.querySelector('#settings-bio').value, 'My saved bio.')
    assert.match(view.container.querySelector(category('account')).textContent, /Unsaved/)
    fail = false
    await view.click('Save bio')
    assert.match(view.text(), /Bio saved/)
    assert.doesNotMatch(view.container.querySelector(category('account')).textContent, /Unsaved/)
    assert.deepEqual(writes, [{ bio: 'My saved bio.' }, { bio: 'My saved bio.' }])
  })
})

test('Account: read-only rows show saved values or an empty bio, without editor controls or availability requests', async (t) => {
  for (const bio of ['Synthetic bio.', null]) {
    await mount(t, settingsPage, settingsRoutes({ ...memberProfile, bio }), async (view) => {
      assert.match(view.text(), /@fixture/)
      assert.ok(view.text().includes(bio ?? 'No bio added.'))
      assert.ok(!view.has('.settings-editor input, .settings-editor textarea, #settings-bio-count'))
      assert.ok(!view.requests.includes('/api/profile/username'))
      assert.ok(!view.has('button[aria-label="Save username"], button[aria-label="Save bio"]'))
      assert.match(view.text(), /Community profile.*Session/s)
      assert.doesNotMatch(view.text(), /Your sign-in on this device/)
    })
  }
})

test('Account: Edit focuses and prepopulates each control; Cancel discards only that draft, returns focus and never writes', async (t) => {
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    await view.click('Edit username')
    const username = view.container.querySelector('.settings-editor input')
    assert.equal(username.value, 'fixture')
    assert.equal(view.window.document.activeElement, username)
    await type(view, username, 'username_draft')
    await view.click('Edit bio')
    const bio = view.container.querySelector('#settings-bio')
    assert.equal(bio.value, memberProfile.bio)
    assert.equal(view.window.document.activeElement, bio)
    await type(view, bio, 'Bio draft')
    await view.click('Cancel username editing')
    assert.equal(view.container.querySelector('#settings-bio').value, 'Bio draft')
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Edit username')
    await view.click('Edit username')
    assert.equal(view.container.querySelector('.settings-editor input').value, 'fixture')
    await view.click('Cancel bio editing')
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Edit bio')
    assert.ok(view.has('.settings-editor input'), 'the other editor remains open')
    await view.click('Edit bio')
    assert.equal(view.container.querySelector('#settings-bio').value, memberProfile.bio)
    assert.ok(!view.requests.includes('/api/profile/bio'), 'opening and cancelling do not save')
  })
})

test('Account: username validation and availability gate saving; failures retain both drafts and saving one returns only that row to read-only', async (t) => {
  let fail = true
  const writes = []
  await mount(t, settingsPage, {
    ...settingsRoutes(memberProfile),
    '/api/profile/username': (init, url) => {
      if (init?.method !== 'POST') return json({ status: url.searchParams.get('u') === 'taken_name' ? 'taken' : 'available', message: 'Availability checked.' })
      writes.push(JSON.parse(init.body))
      return fail ? json({ error: 'Username save failed' }, 500) : json({ username: 'new_fixture' })
    },
  }, async (view) => {
    await view.click('Edit username')
    const input = () => view.container.querySelector('.settings-editor input')
    const save = () => view.container.querySelector('button[aria-label="Save username"]')
    await type(view, input(), 'ab')
    assert.ok(save().disabled, 'too short')
    await type(view, input(), 'taken_name')
    await act(async () => new Promise((resolve) => setTimeout(resolve, 420)))
    assert.ok(save().disabled, 'taken')
    await type(view, input(), 'new_fixture')
    await act(async () => new Promise((resolve) => setTimeout(resolve, 420)))
    assert.ok(!save().disabled, 'available')
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Keep this other draft')
    await view.click('Save username')
    assert.match(alertText(view), /Username save failed/)
    assert.equal(input().value, 'new_fixture')
    assert.equal(view.container.querySelector('#settings-bio').value, 'Keep this other draft')
    fail = false
    await view.click('Save username')
    assert.ok(!input(), 'only the saved editor closes')
    assert.match(view.text(), /@new_fixture/)
    assert.ok(view.has('a[href="/members/new_fixture"]'))
    assert.equal(view.container.querySelector('#settings-bio').value, 'Keep this other draft')
    assert.match(view.container.querySelector(category('account')).textContent, /Unsaved/)
    assert.deepEqual(writes, [{ username: 'new_fixture' }, { username: 'new_fixture' }])
  })
})

test('Account: the bio limit blocks saving; an in-flight save cannot submit twice or cancel, then returns to the saved row', async (t) => {
  let release
  let writes = 0
  await mount(t, settingsPage, { ...settingsRoutes(memberProfile), '/api/profile/bio': () => {
    writes++
    return new Promise((resolve) => { release = () => resolve(json({ bio: 'Saved once' })) })
  } }, async (view) => {
    await view.click('Edit bio')
    const bio = view.container.querySelector('#settings-bio')
    await type(view, bio, 'x'.repeat(281))
    assert.equal(bio.getAttribute('aria-invalid'), 'true')
    assert.ok(view.container.querySelector('button[aria-label="Save bio"]').disabled)
    assert.match(view.container.querySelector('#settings-bio-count').textContent, /281 \/ 280/)
    await type(view, bio, 'Saved once')
    const form = bio.closest('form')
    await act(async () => {
      for (let i = 0; i < 2; i++) form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true }))
    })
    assert.equal(writes, 1)
    assert.ok(view.container.querySelector('button[aria-label="Cancel bio editing"]').disabled)
    await act(async () => release())
    await view.settle()
    assert.ok(!view.has('#settings-bio'))
    assert.match(view.text(), /Saved once/)
    assert.doesNotMatch(view.container.querySelector(category('account')).textContent, /Unsaved/)
  })
})

test('Account: global sign-out decisions are confirmed explicitly and pending requests are cancelled on unmount', async (t) => {
  const { requestUnsavedExitDecision } = await import(new URL('lib/confirm-unsaved-exit.ts', root).href)
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    assert.equal(requestUnsavedExitDecision(), null, 'clean Settings does not block sign-out')
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Dirty draft')
    let decision
    await act(async () => { decision = requestUnsavedExitDecision() })
    const press = async (label) => {
      const button = [...view.window.document.querySelectorAll('[role="dialog"] button')].find((entry) => entry.textContent.trim() === label)
      await act(async () => button.click())
      await view.settle()
    }
    await press('Keep editing')
    assert.equal(await decision, false)
    assert.equal(view.container.querySelector('#settings-bio').value, 'Dirty draft')
    await act(async () => { decision = requestUnsavedExitDecision() })
    await press('Discard changes')
    assert.equal(await decision, true)
  })
  let outstanding
  await mount(t, settingsPage, settingsRoutes(memberProfile), async (view) => {
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Dirty draft')
    await act(async () => { outstanding = requestUnsavedExitDecision() })
  })
  assert.equal(await outstanding, false, 'unmount never authorizes a pending sign-out')
})


test('Settings routes: canonical paths round-trip and legacy registration and invitation links reach the right tab', async () => {
  const { settingsHref, settingsSectionFromPath, settingsRedirectHref, registrationTabFromSearch, registrationTabHref } = await import(new URL('lib/settings-sections.ts', root).href)
  const mapping = [[null, '/my-profile/settings'], ['account', '/my-profile/settings/account'], ['appearance', '/my-profile/settings/appearance'], ['privacy', '/my-profile/settings/privacy'], ['administration', '/my-profile/settings/admin'], ['registration', '/my-profile/settings/admin/registration'], ['secret-badges', '/my-profile/settings/admin/badges'], ['bulk-import', '/my-profile/settings/admin/bulk-importer'], ['artist-management', '/my-profile/settings/admin/artists'], ['release-management', '/my-profile/settings/admin/releases'], ['group-management', '/my-profile/settings/admin/groups'], ['audit-log', '/my-profile/settings/admin/audit'], ['show-management', '/my-profile/settings/admin/shows'], ['venue-management', '/my-profile/settings/admin/venues'], ['integrations', '/my-profile/settings/admin/integrations'], ['data-management', '/my-profile/settings/admin/data']]
  for (const [id, path] of mapping) {
    assert.equal(settingsHref(id), path)
    assert.equal(settingsSectionFromPath(path), id)
  }
  assert.equal(settingsSectionFromPath('/my-profile/settings/not-a-section'), undefined)
  assert.equal(settingsRedirectHref('registration', { section: 'administration', page: '2', filter: ['a', 'b'] }), '/my-profile/settings/admin/registration?page=2&filter=a&filter=b')
  assert.equal(registrationTabFromSearch({ page: '2' }), 'members')
  assert.equal(registrationTabFromSearch({ tab: 'unsupported', page: '2' }), 'overview')
  assert.equal(registrationTabHref('members', new URLSearchParams('tab=members&page=2'), 1), '/my-profile/settings/admin/registration?tab=members')
  assert.equal(registrationTabHref('overview', new URLSearchParams('tab=members&page=2&filter=a&filter=b')), '/my-profile/settings/admin/registration?filter=a&filter=b')
  const Base = (await import(new URL('app/my-profile/settings/page.tsx', root).href)).default
  assert.equal(await Base({ searchParams: Promise.resolve({}) }), null)
  for (const [section, target] of [['account', 'account'], ['community-profile', 'account'], ['appearance', 'appearance'], ['privacy', 'privacy'], ['administration', 'admin'], ['registration', 'admin/registration'], ['invitations', 'admin/registration'], ['secret-badges', 'admin/badges']]) {
    const tab = section === 'invitations' ? '&tab=invitations' : ''
    await assert.rejects(() => Base({ searchParams: Promise.resolve({ section, page: '2', filter: ['a', 'b'] }) }), { message: 'redirect:/my-profile/settings/' + target + '?page=2&filter=a&filter=b' + tab })
  }
  for (const [file, target, tab = ''] of [
    ['app/my-profile/settings/registration/page.tsx', 'registration'],
    ['app/my-profile/invitations/admin/page.tsx', 'registration', '&tab=invitations'],
    ['app/my-profile/settings/admin/invitations/page.tsx', 'registration', '&tab=invitations'],
    ['app/my-profile/badges/admin/page.tsx', 'badges'],
  ]) {
    const Page = (await import(new URL(file, root).href)).default
    await assert.rejects(() => Page({ searchParams: Promise.resolve({ page: '2', filter: ['a', 'b'] }) }), { message: 'redirect:/my-profile/settings/admin/' + target + '?page=2&filter=a&filter=b' + tab })
  }
})

test('Settings workspace: normal and administrative path changes retain the shell, Account draft and one profile request', async (t) => {
  await mount(t, settingsPage, settingsRoutes(adminProfile), async (view) => {
    await follow(view, category('account'))
    await view.click('Edit bio')
    await type(view, view.container.querySelector('#settings-bio'), 'Retain through canonical paths')
    const shell = view.container.querySelector('.settings')
    await view.click('Administration')
    for (const id of ['privacy', 'registration', 'secret-badges', 'bulk-import', 'artist-management', 'group-management', 'audit-log', 'appearance', 'account']) {
      await follow(view, category(id))
      assert.equal(view.container.querySelector('.settings'), shell)
      assert.equal(view.container.querySelector('#settings-bio').value, 'Retain through canonical paths')
      assert.ok(!view.window.document.querySelector('[role="dialog"]'), 'a mounted draft needs no discard prompt')
    }
    assert.equal(view.requests.filter((path) => path === '/api/profile').length, 1)
  }, {}, 1440)
})

test('Audit log: an entry opens to its values, older pages append, and one record can be followed', async (t) => {
  const venueChange = (id, label) => ({
    id, occurred_at: `2027-03-0${id}T15:00:00+00:00`, actor_kind: 'member', actor_id: 'p', actor_name: 'Alex Rivera', actor_username: 'alex', actor_is_admin: false, summary: null,
    changes: [{ entity_type: 'venue', entity_id: `venue-${id}`, entity_label: label, entity_detail: null, operation: 'updated', replaced: null,
      changes: { address: { from: '1 Old Street', to: '<img src=x onerror=alert(1)> https://example.com/new' } } }],
  })
  const asked = []
  const log = (_init, url) => {
    asked.push(url.search)
    return json(url.searchParams.has('before_id') ? { events: [venueChange(1, 'First Hall')], more: false }
      : { events: [venueChange(3, 'Lantern Room')], more: true, actors: [{ id: 'p', name: 'Alex Rivera', username: 'alex' }] })
  }
  await mount(t, adminPage('components/audit/AuditLog.tsx'), { '/api/profile': json(adminProfile), '/api/audit/admin': log }, async (view) => {
    const toggle = view.container.querySelector('.audit-summary')
    assert.match(toggle.textContent, /Updated venue “Lantern Room”.*Alex Rivera \(@alex\) · Address/)
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.doesNotMatch(view.text(), /1 Old Street/, 'values stay closed until asked for')
    await act(async () => toggle.click())
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    assert.match(view.text(), /1 Old Street/)
    const detail = view.window.document.getElementById(toggle.getAttribute('aria-controls'))
    assert.equal(detail.querySelector('img, a'), null, 'logged text is never markup or a link')

    await view.click('Load older changes')
    await view.settle()
    assert.equal(view.container.querySelectorAll('.audit-event').length, 2)
    assert.match(asked.at(-1), /before_at=2027-03-03T15%3A00%3A00%2B00%3A00&before_id=3/)
    assert.doesNotMatch(view.text(), /Load older changes/)

    await view.click('All changes to this venue')
    await view.settle()
    assert.equal(asked.at(-1), '?entity=venue-3')
    assert.match(view.text(), /Showing changes to Lantern Room/)
    await view.click('Show all')
    await view.settle()
    assert.equal(asked.at(-1), '')
  }, {}, 1440)
})

// --- Phase 8A.1: global search -------------------------------------------------------------------------------

const searchShell = async () => {
  const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
  const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
  return {
    default: () => createElement(AppNavigation, { member: null },
      createElement('main', { id: 'main-content', tabIndex: -1 }, 'Page content'),
      globalThis.searchOtherDialog
        ? createElement(Dialog, { open: true }, createElement(DialogContent, null, createElement(DialogTitle, null, 'Edit show')))
        : null),
  }
}
const result = (name, href) => ({ id: href, name, context: 'Context', imageUrl: null, href })
const searchAnswer = (...names) => json({ groups: [{ type: 'shows', label: 'Shows', more: false, results: names.map((name, index) => result(name, `/shows/${name}-${index}`)) }] })

async function searchPage(t, handler, run) {
  const asked = []
  const routes = { '/api/search': (init, url) => { asked.push(url.searchParams.get('q')); return handler(url.searchParams.get('q'), asked.length) } }
  await mount(t, searchShell, routes, async (view) => {
    const doc = view.window.document
    const wait = (ms = 350) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
    const dialog = () => doc.querySelector('[role="dialog"]')
    const input = () => dialog().querySelector('input[type="search"]')
    const type = async (value, ms) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input(), value)
        input().dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
      await wait(ms)
    }
    const key = async (target, name, extra = {}) => {
      const event = new view.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })
      await act(async () => { target.dispatchEvent(event) })
      await view.settle()
      return event
    }
    const links = () => [...(dialog()?.querySelectorAll('a[data-search-result]') ?? [])]
    const text = () => dialog()?.textContent.replace(/\s+/g, ' ') ?? ''
    await run({ view, doc, wait, dialog, input, type, key, links, text, asked })
  })
}

test('Search: Ctrl+K and Command+K open it, typing is debounced, and results are grouped links', async (t) => {
  await searchPage(t, () => searchAnswer('Alpha', 'Beta'), async ({ view, doc, dialog, input, type, key, links, text, asked }) => {
    assert.ok(dialog() === null)
    assert.ok((await key(view.window, 'k', { ctrlKey: true })).defaultPrevented)
    assert.ok(doc.activeElement === input(), `the field has focus, not ${doc.activeElement?.outerHTML.slice(0, 200)}`)
    await type('a')
    assert.deepEqual(asked, [], 'one character asks nothing')
    assert.match(text(), /Type at least 2 characters/)
    await type('al', 50)
    await type('alp')
    assert.deepEqual(asked, ['alp'], 'only the settled query is sent')
    assert.deepEqual(links().map((link) => link.getAttribute('href')), ['/shows/Alpha-0', '/shows/Beta-1'])
    assert.equal(dialog().querySelector('h3').textContent, 'Shows')
    assert.match(dialog().querySelector('[role="status"]').textContent, /2 results/)

    await key(input(), 'ArrowDown')
    assert.ok(doc.activeElement === links()[0], 'first result')
    await key(links()[0], 'ArrowDown')
    assert.ok(doc.activeElement === links()[1], 'second result')
    await key(links()[1], 'ArrowUp')
    await key(links()[0], 'ArrowUp')
    assert.ok(doc.activeElement === input(), 'back in the field')

    await key(input(), 'Escape')
    assert.equal(input().value, '', 'the first Escape empties the field')
    await key(input(), 'Escape')
    assert.ok(dialog() === null, 'the second closes')
    await key(view.window, 'k', { metaKey: true })
    assert.ok(dialog())
    assert.equal(input().value, '', 'a new search starts empty')
  })
})

test('Search: a slow answer to an older query never replaces a newer one', async (t) => {
  let late
  const handler = (query) => query === 'old' ? new Promise((resolve) => { late = () => resolve(searchAnswer('Stale')) }) : searchAnswer('Fresh')
  await searchPage(t, handler, async ({ view, wait, type, key, links }) => {
    await key(view.window, 'k', { ctrlKey: true })
    await type('old')
    await type('newer')
    await act(async () => { late() })
    await wait()
    assert.deepEqual(links().map((link) => link.getAttribute('href')), ['/shows/Fresh-0'])
  })
})

test('Search: no matches and a failed request are stated, and Try again asks again', async (t) => {
  const handler = (query, count) => query === 'none' ? json({ groups: [] }) : count === 2 ? json({ error: 'Search failed' }, 500) : searchAnswer('Found')
  await searchPage(t, handler, async ({ view, wait, dialog, type, key, links, text, asked }) => {
    await key(view.window, 'k', { ctrlKey: true })
    await type('none')
    assert.match(text(), /No matches/)
    await type('broken')
    assert.match(text(), /Search didn’t work/)
    const retry = [...dialog().querySelectorAll('button')].find((button) => button.textContent === 'Try again')
    await act(async () => { retry.click() })
    await wait()
    assert.deepEqual(asked, ['none', 'broken', 'broken'])
    assert.equal(links().length, 1)
  })
})

test('Search: Enter follows the first result and arriving there closes the search; the global header button opens it', async (t) => {
  await searchPage(t, () => searchAnswer('Alpha'), async ({ view, doc, dialog, input, type, key, links }) => {
    const button = doc.querySelector('header[data-slot="app-navigation"] button[aria-label="Search everything"]')
    await act(async () => { button.click() })
    await view.settle()
    await type('alpha')
    let followed
    links()[0].addEventListener('click', (event) => { followed = links()[0].getAttribute('href'); event.preventDefault() })
    await key(input(), 'Enter')
    assert.equal(followed, '/shows/Alpha-0')
    await act(async () => { view.window.history.pushState(null, '', followed) })
    await view.settle()
    assert.ok(dialog() === null)
  })
})

test('Search: the shortcut stays out of the way while another dialog is open', async (t) => {
  globalThis.searchOtherDialog = true
  try {
    await searchPage(t, () => searchAnswer('Alpha'), async ({ view, doc, key }) => {
      const event = await key(view.window, 'k', { ctrlKey: true })
      assert.equal(event.defaultPrevented, false)
      assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1)
    })
  } finally {
    delete globalThis.searchOtherDialog
  }
})

test('Search: the global header owns the entry point across shell pages without per-page duplication (MAINT-13A)', () => {
  const source = (file) => readFileSync(new URL(file, root), 'utf8')
  assert.match(source('components/AppNavigation.tsx'), /<GlobalSearchButton responsiveLabel \/>/)
  for (const file of ['app/shows/page.tsx', 'components/ReleasesFeed.tsx', 'components/ProfileShell.tsx', 'components/ui/page-title-bar.tsx', 'components/home/HomeDashboard.tsx']) {
    assert.doesNotMatch(source(file), /GlobalSearch/, file)
  }
})

// ---- MAINT-13B: ShowHistory grouping/limit, action promotion, Member profile and My Shows -------------------------

// MAINT-15 part B (decision D2) replaces the six-show preview of MAINT-13B §5.4: every past show is listed.
test('MAINT-15: groupPastShows lists every show newest first; rendering in batches never changes the year counts', async () => {
  const { HISTORY_BATCH, groupPastShows } = await import(new URL('components/detail/ShowHistory.tsx', root).href)
  assert.equal(HISTORY_BATCH, 50)
  const shows = [
    { id: '1', date_time: '2025-11-10T01:00:00Z' },
    { id: '2', date_time: '2026-01-01T04:00:00Z' }, // Dec 31, 2025 Eastern
    ...Array.from({ length: 7 }, (_, i) => ({ id: `2026-${i}`, date_time: `2026-0${i + 2}-15T01:00:00Z` })),
  ]
  const all = groupPastShows(shows)
  assert.deepEqual([all.totalCount, all.remaining], [9, 0])
  assert.deepEqual(all.groups.map((g) => [g.year, g.shows.length, g.totalCount]), [[2026, 7, 7], [2025, 2, 2]])
  assert.equal(all.groups[0].shows[0].id, '2026-6', 'newest show first')
  const batch = groupPastShows(shows, 6)
  assert.deepEqual(batch.groups.map((g) => [g.year, g.shows.length, g.totalCount]), [[2026, 6, 7]], 'a year counts every listed show, rendered or not')
  assert.equal(batch.remaining, 3)
})

test('MAINT-15: entity history lists more than 500 past shows, renders them progressively, and filters to my own through the address', async (t) => {
  const { ShowHistory } = await import(new URL('components/detail/ShowHistory.tsx', root).href)
  // 520 past shows over three Eastern years; I went to every fourth.
  const shows = Array.from({ length: 520 }, (_, i) => ({
    id: `s${i}`, date_time: new Date(Date.UTC(2024, 0, 1, 23) + i * 2 * 86_400_000).toISOString(), mine: i % 4 === 0,
  }))
  const personal = { label: 'I went', matches: (show) => show.mine, emptyText: 'You have not marked Went on any past show here.' }
  const History = () => createElement(ShowHistory, {
    shows, personal, renderShow: (show) => createElement('article', { key: show.id, className: 'history-row' }, show.id),
  })
  await mount(t, async () => ({ default: History }), {}, async (view) => {
    const rows = () => view.container.querySelectorAll('.history-row').length
    const yearCounts = () => [...view.container.querySelectorAll('.detail-year > h3')].map((h) => h.textContent.replace(/\s+/g, ' ').trim())
    assert.match(view.text(), /Past shows520 shows/, 'the total is every past show, beyond the old 500 cap')
    assert.equal(rows(), 50, 'the first batch renders at once')
    assert.match(view.text(), /Show 50 more \(470 left\)/)
    const years = new Map()
    for (const show of shows) {
      const year = new Date(show.date_time).getUTCFullYear()
      years.set(year, (years.get(year) ?? 0) + 1)
    }
    assert.equal(yearCounts()[0], `2026 ${years.get(2026)} shows`, 'a year heading counts the whole year, not only rendered rows')
    await view.click('Show 50 more (470 left)')
    assert.equal(rows(), 100)
    for (let i = 0; i < 9; i++) {
      const button = [...view.container.querySelectorAll('button')].find((b) => /^Show \d+ more/.test(b.textContent.trim()))
      await view.click(button.textContent.trim())
    }
    assert.equal(rows(), 520, 'every past show is reachable')
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => /more/.test(b.textContent)), 'no button once everything is listed')
    assert.deepEqual(yearCounts(), [...years].sort(([a], [b]) => b - a).map(([year, count]) => `${year} ${count} shows`))

    // The personal filter: in the address (so Back keeps it), never saved; counts follow what is listed.
    const radio = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === 'mine')
    await act(async () => { radio.click() })
    await view.settle()
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), 'mine')
    assert.equal(view.window.localStorage.length, 0)
    assert.match(view.text(), /130 of 520 shows/)
    assert.equal(rows(), 50, 'a new filter starts from the first batch')
    const all = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === 'all')
    await act(async () => { all.click() })
    await view.settle()
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), null)
    assert.match(view.text(), /520 shows/)
  })

  // An empty personal result says so.
  const none = () => createElement(ShowHistory, { shows: shows.slice(1, 4), personal, renderShow: (show) => createElement('article', { key: show.id }, show.id) })
  globalThis.routeStatesSearch = '?history=mine'
  try {
    await mount(t, async () => ({ default: none }), {}, async (view) => {
      assert.match(view.text(), /0 of 3 shows/)
      assert.match(view.text(), /You have not marked Went on any past show here\./)
    })
  } finally {
    delete globalThis.routeStatesSearch
  }
})

// MAINT-15 final corrections: Seen by me is decided on the server (Going on a past show and Artists Seen includes the
// artist), so the artist page reads it again after either changes instead of waiting for a reload.
test('MAINT-15: Seen by me follows a Went change and an Artists Seen save without a reload; a failed refresh keeps the page', async (t) => {
  const ARTIST = '20000000-0000-4000-8000-000000000a01'
  const SHOW = '10000000-0000-4000-8000-000000000b01'
  const server = { going: false, sawArtist: true, artistFails: false, artistReads: 0 }
  const show = () => ({
    ...listShow(SHOW, 'History Night', '10', { date_time: '2025-03-10T01:00:00Z' }),
    show_artists: [{ artist: 'Aurora Lane', position: 'Headliner', artist_id: ARTIST }],
    myStatus: server.going ? 'going' : null,
    ...(server.going && server.sawArtist ? { seenByMe: true } : {}),
  })
  const payload = () => ({
    artist: { id: ARTIST, artist_name: 'Aurora Lane', disambiguation: null, image_url: null, spotify_url: null, is_active: false },
    stats: {
      community: { pastShows: 1, upcomingShows: 0, membersAttended: 0, attendances: 0 },
      personal: { attended: 0, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 },
    },
    billing: { Headliner: 1, Support: 0, Local: 0, Unspecified: 0 },
    shows: [show()],
    releases: [],
  })
  const sheet = () => ({
    eligible: true, custom: !server.sawArtist, lineupRevision: 1, stateVersion: 1,
    artists: [{ key: 'k1', name: 'Aurora Lane', note: null, billing: 'Headliner', entryIds: ['e1'], selected: server.sawArtist, isNew: false }],
  })
  const routes = {
    [`/api/artists/${ARTIST}`]: () => { server.artistReads += 1; return server.artistFails ? failure() : json(payload()) },
    '/api/rsvp': () => { server.going = true; return json({ ok: true }) },
    '/api/rsvp/remove': () => { server.going = false; return json({ ok: true }) },
    [`/api/rsvps/${SHOW}`]: () => json({ going: [], maybe: [], not_going: [] }),
    [`/api/shows/${SHOW}/attendance`]: (init) => {
      if (init?.method === 'PUT') server.sawArtist = JSON.parse(init.body).entryIds.includes('e1')
      return json(init?.method === 'PUT' ? { stateVersion: 2 } : sheet())
    },
    [`/api/shows/${SHOW}/attendance/preview`]: () => json({ badges: [] }),
  }
  // Imported once the page's document exists, like every page here (Radix picks its layout effect when first loaded).
  const loadPage = async () => {
    const { ArtistDetail } = await import(new URL('components/ArtistDetail.tsx', root).href)
    return { default: () => createElement(ArtistDetail, { artistId: ARTIST }) }
  }
  await mount(t, loadPage, routes, async (view) => {
    const body = view.window.document.body
    const press = async (label) => {
      const button = [...body.querySelectorAll('button')].filter((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label).at(-1)
      assert.ok(button, `no "${label}" button`)
      await act(async () => { button.click() })
      await view.settle()
    }
    const filter = async (value) => {
      const radio = [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === value)
      await act(async () => { radio.click() })
      await view.settle()
    }
    assert.equal(server.artistReads, 1)
    await filter('mine')
    assert.match(view.text(), /0 of 1 show(?!s)/, 'not seen before Went')
    await filter('all')

    // Went on the past show: the server now counts it (Artists Seen defaults to every billed artist).
    await press('I went')
    assert.equal(server.going, true)
    assert.equal(server.artistReads, 2, 'the page reads its flags again after the RSVP')
    await filter('mine')
    assert.match(view.text(), /1 of 1 show(?!s)/, 'Seen by me lists the show without a reload')

    // Artists Seen without this artist: the show leaves Seen by me once saved.
    await press('Expand History Night')
    await press('Artists Seen')
    await press('Clear all')
    await press('Save')
    assert.equal(server.sawArtist, false)
    assert.equal(server.artistReads, 3, 'the page reads its flags again after Artists Seen is saved')
    assert.match(view.text(), /0 of 1 show(?!s)/, 'deselecting the artist removes the show from Seen by me')
    assert.match(view.text(), /No past show here where you saw this artist/)

    // A failed refresh keeps the page as it was, with no error state; the RSVP still clears the flag at once.
    server.sawArtist = true
    await filter('all')
    server.artistFails = true
    await press('I went') // currently Went: removes the RSVP
    assert.equal(server.going, false)
    assert.equal(server.artistReads, 4)
    assert.match(view.text(), /Past shows/, 'the history is still shown')
    assert.doesNotMatch(alertText(view), /Could not load this artist/)
    await filter('mine')
    assert.match(view.text(), /0 of 1 show(?!s)/)
  })
})

// MAINT-15 hosted finding (DEC-271): the history filter could not be toggled on the hosted artist and venue pages. It
// wrote the address with the router's own history state, which Next takes for its own write and ignores.
test('MAINT-15: the artist, venue and event group history filters toggle both ways, follow the address and keep upcoming shows', async (t) => {
  const nextRouter = readFileSync(new URL('node_modules/next/dist/client/components/app-router.js', root), 'utf8')
  assert.match(nextRouter, /data\?\.__NA \|\| data\?\._N/, 'the navigation stub above still matches Next: update both together')

  const history = (id, title, day, extra) => listShow(id, title, day, { date_time: `2025-02-${day}T01:00:00Z`, ...extra })
  const pastAndUpcoming = [
    history('10000000-0000-4000-8000-000000000c01', 'Went There', '10', { myStatus: 'going', seenByMe: true }),
    history('10000000-0000-4000-8000-000000000c02', 'Missed It', '11'),
    listShow('10000000-0000-4000-8000-000000000c03', 'Next Year', '12'),
  ]
  const stats = {
    community: { pastShows: 2, upcomingShows: 1, membersAttended: 1, attendances: 1 },
    personal: { attended: 1, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 },
  }
  const ID = '20000000-0000-4000-8000-000000000c10'
  const detail = (file, name, prop) => async () => {
    const component = (await import(new URL(file, root).href))[name]
    return { default: () => createElement(component, { [prop]: ID }) }
  }
  const pages = [
    ['artist', 'Seen by me', detail('components/ArtistDetail.tsx', 'ArtistDetail', 'artistId'), {
      [`/api/artists/${ID}`]: () => json({ artist: { id: ID, artist_name: 'Aurora Lane', disambiguation: null, image_url: null, spotify_url: null, is_active: false }, stats, billing: { Headliner: 3, Support: 0, Local: 0, Unspecified: 0 }, shows: pastAndUpcoming, releases: [] }),
    }],
    ['venue', 'I went', detail('components/VenueDetail.tsx', 'VenueDetail', 'venueId'), {
      [`/api/venues/${ID}`]: () => json({ venue: { id: ID, name: 'Sample Hall', city: 'Boston', address: null, image_url: null }, stats, shows: pastAndUpcoming }),
    }],
    ['event group', 'I went', detail('components/SeriesDetail.tsx', 'SeriesDetail', 'seriesId'), {
      [`/api/series/${ID}`]: () => json({ series: { id: ID, name: 'Sample Run', type: 'other', description: null }, shows: pastAndUpcoming }),
    }],
  ]
  for (const [kind, label, loadPage, routes] of pages) {
    await mount(t, loadPage, routes, async (view) => {
      const radio = (value) => view.container.querySelector(`input[type="radio"][value="${value}"]`)
      const choose = async (value) => {
        await act(async () => { radio(value).click() })
        await view.settle()
      }
      const state = () => ({
        checked: radio('mine').checked ? 'mine' : 'all',
        address: new URL(view.window.location.href).searchParams.get('history'),
        listed: cards(view).sort(),
      })
      const all = { checked: 'all', address: null, listed: ['Missed It', 'Next Year', 'Went There'] }
      const mine = { checked: 'mine', address: 'mine', listed: ['Next Year', 'Went There'] }
      assert.match(view.text(), new RegExp(label), kind)
      assert.deepEqual(state(), all, `${kind}: all shows at first`)
      const entries = view.window.history.length
      await choose('mine')
      assert.deepEqual(state(), mine, `${kind}: filtered, with the upcoming show kept`)
      await choose('all')
      assert.deepEqual(state(), all, `${kind}: back to all`)
      await choose('mine')
      assert.deepEqual(state(), mine, `${kind}: and again`)
      assert.equal(view.window.history.length, entries, `${kind}: the filter adds no history entries`)
      assert.equal(view.window.history.state.__NA, true, `${kind}: the entry is still the router's, so Back can restore it`)

      // Back from a page opened over this one, then Forward again: the filter follows the address both times.
      await act(async () => { view.window.history.pushState(null, '', '/shows/elsewhere') })
      await view.settle()
      assert.equal(state().checked, 'all', `${kind}: the other address carries no filter`)
      await act(async () => { view.window.history.back(); await new Promise((resolve) => setTimeout(resolve, 30)) })
      await view.settle()
      assert.deepEqual(state(), mine, `${kind}: Back restores the filter`)
      await act(async () => { view.window.history.forward(); await new Promise((resolve) => setTimeout(resolve, 30)) })
      await view.settle()
      assert.equal(state().checked, 'all', `${kind}: Forward leaves it again`)
    })
  }
})

// MAINT-15 (DEC-272): the lightweight artist view reuses the artist page's parts, has no show figures, and tracks only
// when asked.
test('MAINT-15: the Spotify artist view shows identity and releases without statistics, tracks only on request, and degrades', async (t) => {
  const SPOTIFY = 'G'.repeat(22)
  const server = { details: true, posts: [], trackFails: true }
  const payload = () => json({
    artist: { spotifyId: SPOTIFY, name: 'Guest Without Profile', imageUrl: null, genres: server.details ? ['dream sample'] : [] },
    detailsUnavailable: !server.details,
    releases: [{ id: 'r1', name: 'Joint Single', release_type: 'single', release_date: '2026-11-20', artists: [], credits: [
      { name: 'Host Act', artistId: '20000000-0000-4000-8000-000000000d01', slug: 'host-act', spotifyId: 'A'.repeat(22) },
      { name: 'Guest Without Profile', artistId: null, slug: null, spotifyId: SPOTIFY },
    ] }],
    releasesUnavailable: false,
  })
  const routes = {
    [`/api/artists/spotify/${SPOTIFY}`]: payload,
    '/api/artists': (init) => {
      server.posts.push([init.method, JSON.parse(init.body)])
      return server.trackFails ? json({ error: 'Could not add artist' }, 500) : json({ id: '20000000-0000-4000-8000-000000000d02', slug: 'guest-without-profile', artist_name: 'Guest Without Profile' })
    },
  }
  const loadPage = async () => {
    const { SpotifyArtistDetail } = await import(new URL('components/SpotifyArtistDetail.tsx', root).href)
    return { default: () => createElement(SpotifyArtistDetail, { spotifyId: SPOTIFY }) }
  }
  const spotifyLink = (view) => view.container.querySelector(`a[href="https://open.spotify.com/artist/${SPOTIFY}"]`)
  globalThis.routeStatesReplaced = []
  await mount(t, loadPage, routes, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'Guest Without Profile')
    assert.match(view.text(), /Artist · dream sample/)
    assert.match(spotifyLink(view).textContent, /Open in Spotify/)
    assert.ok(!view.has('.detail-figures') && !view.has('input[type="radio"]'), 'no attendance figures or history filter')
    assert.equal(view.container.querySelector('a[href="/artists/host-act"]').textContent, 'Host Act')
    assert.ok(!view.has(`a[href="/artists/spotify/${SPOTIFY}"]`), 'no link to itself')
    assert.deepEqual(server.posts, [], 'opening the view tracks nothing')

    await view.click('Track artist')
    assert.match(alertText(view), /Could not add artist/)
    assert.deepEqual(globalThis.routeStatesReplaced, [])
    server.trackFails = false
    await view.click('Track artist')
    assert.deepEqual(server.posts.at(-1), ['POST', { spotifyId: SPOTIFY }])
    assert.deepEqual(globalThis.routeStatesReplaced, ['/artists/guest-without-profile'])
  })

  server.details = false
  await mount(t, loadPage, routes, async (view) => {
    assert.match(view.text(), /Spotify artwork and details are unavailable right now\./)
    assert.ok(spotifyLink(view))
    assert.ok(![...view.container.querySelectorAll('button')].some((b) => b.textContent.includes('Track artist')))
  })

  globalThis.routeStatesReplaced = []
  await mount(t, loadPage, { [`/api/artists/spotify/${SPOTIFY}`]: json({ record: { id: '20000000-0000-4000-8000-000000000d02', slug: 'now-has-a-profile' } }) }, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, ['/artists/now-has-a-profile'])
  })
})

test('MAINT-13B: splitEntityActions promotes the first non-destructive menu action only when no primary action exists', async () => {
  const { splitEntityActions } = await import(new URL('components/detail/EntityActions.tsx', root).href)
  const edit = { label: 'Edit artist', danger: false }
  const del = { label: 'Delete artist', danger: true }
  assert.deepEqual(splitEntityActions(true, [edit, del]), { promoted: null, menuItems: [edit, del] })
  assert.deepEqual(splitEntityActions(false, [edit, del]), { promoted: edit, menuItems: [del] })
  assert.deepEqual(splitEntityActions(false, [edit]), { promoted: edit, menuItems: [] })
  assert.deepEqual(splitEntityActions(false, [del]), { promoted: null, menuItems: [del] })
  assert.deepEqual(splitEntityActions(false, [false, null, edit]), { promoted: edit, menuItems: [] })
})

test('MAINT-13B: MemberProfileView shows visible badge count, omits 0 on unavailable read, limits history to 12 and updates period figures', async (t) => {
  const { MemberProfileView } = await import(new URL('components/MemberProfileView.tsx', root).href)
  const mkBadges = (n) => Array.from({ length: n }, (_, i) => ({
    id: `b${i}`, artworkKey: 'shows_1', name: `Badge ${i + 1}`, description: `Desc ${i + 1}`,
    years: i === 0 ? [2026] : [], secret: false, recordedAt: '2026-06-01T00:00:00Z',
  }))
  const mkHistory = (n) => Array.from({ length: n }, (_, i) => ({
    id: `h${i}`, title: `Show ${i + 1}`, date_time: `2026-${String(12 - (i % 12)).padStart(2, '0')}-10T01:00:00Z`,
    venue: 'Venue', city: 'Boston', venue_id: null, year: i < 10 ? 2026 : 2025,
  }))
  const data = {
    profile: { id: 'u1', displayName: 'Rowan', avatarUrl: null, username: 'rowan', bio: 'Front row.' },
    stats: {
      years: [2026, 2025],
      allTime: { shows: 14, uniqueArtists: 9, uniqueVenues: 4 },
      byYear: {
        2026: { shows: 10, uniqueArtists: 7, uniqueVenues: 3 },
        2025: { shows: 4, uniqueArtists: 3, uniqueVenues: 2 },
      },
    },
    upcoming: [],
    history: mkHistory(14),
    badges: mkBadges(5),
    unavailable: [],
  }
  await mount(t, async () => ({ default: () => createElement(MemberProfileView, { data, isOwner: false }) }), {}, async (view) => {
    assert.match(view.text(), /5 earned/)
    assert.ok([...view.container.querySelectorAll('button')].some((b) => b.textContent.trim() === 'View all badges (5)'))
    assert.equal(view.container.querySelectorAll('.detail-rows > li').length, 12, 'preview shows 12 history rows')
    await view.click('Show all 14')
    assert.equal(view.container.querySelectorAll('.detail-rows > li').length, 14)
    await view.click('2025')
    assert.match(view.text(), /Attended in 2025/)
    assert.match(view.text(), /History · 2025/)
  })
  const failedBadges = { ...data, badges: [], unavailable: ['badges'] }
  await mount(t, async () => ({ default: () => createElement(MemberProfileView, { data: failedBadges, isOwner: false }) }), {}, async (view) => {
    assert.doesNotMatch(view.text(), /0 earned/, 'never show 0 for an unavailable badge read')
    assert.match(view.text(), /Badges could not be loaded right now\./)
  })
})

test('MAINT-13B: My Shows links to community profile, labels private spending, and shows month-only Past headings', async (t) => {
  const memberProfile = { ...profile, username: 'fixture_user' }
  const costShow = (id, title, date_time) => ({
    id, title, date_time, venue: 'Fixture Hall', city: 'Boston',
    show_artists: [], costs: [], total_cents: 0, my_status: 'going', rsvps: { going: [], maybe: [], not_going: [] },
  })
  await mount(t, page('app/my-profile/page.tsx'), {
    '/api/profile': json(memberProfile),
    '/api/costs/summary': json({
      year: 2026, total_spend: 50, total_shows_with_costs: 1, total_attended_shows: 1,
      attended_shows_with_costs: 1, attended_spend: 50, average_per_show: 50,
      spend_by_category: [], most_expensive_show: null, cheapest_show: null, cost_per_artist: null,
    }),
    '/api/costs/shows': json({
      upcoming: [costShow('10000000-0000-4000-8000-0000000000c1', 'Next Night', '2099-04-10T01:00:00Z')],
      past: [
        costShow('10000000-0000-4000-8000-0000000000c2', 'March Two', '2026-03-20T01:00:00Z'),
        costShow('10000000-0000-4000-8000-0000000000c3', 'March One', '2026-03-05T01:00:00Z'),
        costShow('10000000-0000-4000-8000-0000000000c4', 'January One', '2026-01-15T01:00:00Z'),
      ],
    }),
  }, async (view) => {
    const link = view.container.querySelector('a[href="/members/fixture_user"]')
    assert.ok(link && /See your community profile/.test(link.textContent))
    assert.match(view.text(), /Only you can see your spending\./)
    const sectionCounts = [...view.container.querySelectorAll('.detail-section-head .detail-count')].map((n) => n.textContent.trim())
    assert.deepEqual(sectionCounts, ['1', '3'], 'overall Upcoming and Past counts retained')
    const monthHeadings = [...view.container.querySelectorAll('h3.detail-ledger-month')].map((n) => n.textContent.trim())
    assert.deepEqual(monthHeadings, ['March', 'January'], 'month headings show only month names in API order')
  })
})

// ---- MAINT-13C: dialog sizes, discard prompt, merch pickers & drafts, calendar agenda, Music Artists tab ----

test('MAINT-13C: a route error has a page heading, keeps technical details private, and can retry', async (t) => {
  const { default: ErrorPage } = await import(new URL('app/error.tsx', root).href)
  let retries = 0
  const Host = () => createElement(ErrorPage, { error: new Error('internal fixture details'), retry: () => retries++ })
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'This page could not be shown')
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Something went wrong while loading it/)
    assert.doesNotMatch(view.text(), /internal fixture details/)
    await view.click('Try again')
    assert.equal(retries, 1)
  })
})

test('MAINT-13C: DialogContent sets data-size only when sized and leaves unsized dialogs unchanged', async (t) => {
  const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
  for (const size of ['confirm', 'form', 'complex', 'picker', undefined]) {
    await mount(t, async () => ({
      default: () => createElement(Dialog, { open: true },
        createElement(DialogContent, size ? { size } : {}, createElement(DialogTitle, null, 'Sample'))),
    }), {}, async (view) => {
      const content = view.window.document.querySelector('[data-slot="dialog-content"]')
      assert.ok(content)
      assert.equal(content.getAttribute('data-size'), size ?? null)
      assert.equal(content.hasAttribute('data-short'), false)
    })
  }
})

test('MAINT-13C: Edit venue discard prompt asks only when changed and closes immediately when unchanged', async (t) => {
  const { VenueEditDialog } = await import(new URL('components/EntityDialogs.tsx', root).href)
  const { useState } = await import('react')
  const venue = { id: '50000000-0000-4000-8000-000000000010', name: 'Sample Hall', city: 'Boston', address: '1 Main St', image_url: null }
  const Host = () => {
    const [open, setOpen] = useState(false)
    return createElement('div', null,
      createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Open venue editor'),
      createElement(VenueEditDialog, { open, onOpenChange: setOpen, value: venue, onSaved() {} }))
  }
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    const doc = view.window.document
    const click = async (label) => {
      const btn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(btn, `missing button ${label}`)
      await act(async () => btn.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
      await view.settle()
    }
    await click('Open venue editor')
    assert.ok(doc.querySelector('[data-slot="dialog-content"][data-size="form"]'))
    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0, 'unchanged venue closes at once')

    await click('Open venue editor')
    const nameInput = doc.querySelector('[role="dialog"] input')
    await type(view, nameInput, 'Renamed Hall')
    await click('Cancel')
    assert.match(doc.body.textContent, /Your changes to this venue have not been saved\./)
    await click('Keep editing')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1)
    assert.equal(doc.querySelector('[role="dialog"] input').value, 'Renamed Hall')

    // Changing back to original value is not a change.
    await type(view, doc.querySelector('[role="dialog"] input'), 'Sample Hall')
    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0, 'reverted value closes without prompting')

    await click('Open venue editor')
    await type(view, doc.querySelector('[role="dialog"] input'), 'Temp Name')
    await click('Cancel')
    await click('Discard')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
  })
})

test('MAINT-13C: Add Merch supports labelled pickers, draft retention, explicit discard, and failed and successful saves', async (t) => {
  const { AddMerchModal } = await import(new URL('components/AddMerchModal.tsx', root).href)
  const { useState } = await import('react')
  const pastShow = { id: '10000000-0000-4000-8000-000000000099', title: 'Draft Show', date_time: '2026-10-10T23:00:00Z', venue: 'The Hall', myStatus: 'going', show_artists: [] }
  const Host = () => {
    const [context, setContext] = useState(null)
    return createElement('div', null,
      createElement('button', { type: 'button', onClick: () => setContext('merch') }, 'Open add merch'),
      createElement('button', { type: 'button', onClick: () => setContext('show') }, 'Open from show'),
      createElement(AddMerchModal, {
        open: context !== null,
        onOpenChange: (next) => { if (!next) setContext(null) },
        onItemAdded() {},
        prefillShowId: context === 'show' ? pastShow.id : undefined,
        prefillShowTitle: context === 'show' ? pastShow.title : undefined,
        prefillArtist: context === 'show' ? 'Prefilled Artist' : undefined,
      }))
  }
  const posts = []
  let finishSave
  let failSave = true
  await mount(t, async () => ({ default: Host }), {
    '/api/shows/past': json({ shows: [pastShow] }),
    '/api/artists/search': json({ artists: [{ id: 'sp-1', name: 'Synth Act', images: [], followers: { total: 500 }, genres: ['synth'] }] }),
    '/api/artists': json({ id: '40000000-0000-4000-8000-000000000077', artist_name: 'Synth Act' }),
    '/api/merch': (init) => {
      posts.push(JSON.parse(init.body))
      if (failSave) return new Promise(resolve => { finishSave = () => resolve(json({ error: 'Could not add item' }, 500)) })
      return json({ id: 'm1' }, 201)
    },
  }, async (view) => {
    const doc = view.window.document
    const click = async (label) => {
      const btn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
      assert.ok(btn, `missing button ${label}`)
      await act(async () => btn.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
      await view.settle()
    }
    const inputByLabel = (label) => {
      const lbl = [...doc.querySelectorAll('label')].find((l) => l.textContent.replace('*', '').trim() === label)
      assert.ok(lbl, `missing label ${label}`)
      return doc.getElementById(lbl.htmlFor)
    }

    await click('Open add merch')
    const artistInput = inputByLabel('Artist')
    const showInput = inputByLabel('Purchased at show')
    assert.ok(artistInput && showInput, 'Artist and Purchased at show have real associated labels')

    // Keyboard show picker: ArrowDown opens, Escape closes list without closing dialog, Enter selects.
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    await view.settle()
    assert.ok(doc.querySelector('[role="listbox"]'), 'ArrowDown opens show list')
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    await view.settle()
    assert.ok(!doc.querySelector('[role="listbox"]'), 'Escape closes show list')
    assert.ok(doc.querySelector('[role="dialog"]'), 'dialog remains open when closing show list')

    // Select artist and show, enter item name, close without saving -> draft preserved.
    await type(view, artistInput, 'Synth')
    await click('Search for artist')
    await click('Select Synth Act')
    await act(async () => { showInput.dispatchEvent(new view.window.KeyboardEvent('focus', { bubbles: true })) })
    await act(async () => { showInput.focus(); showInput.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    await view.settle()
    const showOption = doc.querySelector('button[data-show-option]')
    assert.ok(showOption)
    await act(async () => { showOption.click() })
    await view.settle()
    await type(view, inputByLabel('Item name'), 'Draft Tour Hoodie')

    await click('Cancel')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
    await click('Open from show')
    assert.equal(inputByLabel('Item name').value, '', 'show context begins with its own draft')
    await type(view, inputByLabel('Item name'), 'A different draft')
    await click('Cancel')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, 'Draft Tour Hoodie', 'unfinished draft preserved across reopen')
    assert.match(doc.body.textContent, /Synth Act/)
    assert.match(doc.body.textContent, /Draft Show/)

    const form = doc.querySelector('[role="dialog"] form')
    const submit = () => act(async () => form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })))
    await submit()
    assert.equal(doc.querySelector('button[data-slot="dialog-close"]').disabled, true)
    assert.equal([...doc.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel').disabled, true)
    await act(async () => doc.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    assert.ok(doc.querySelector('[role="dialog"]'), 'Escape cannot dismiss an in-flight save')
    assert.equal(posts.length, 1)
    assert.equal(posts[0].name, 'Draft Tour Hoodie')
    await act(async () => finishSave())
    await view.settle()
    assert.equal(inputByLabel('Item name').value, 'Draft Tour Hoodie')
    assert.match(doc.querySelector('[data-slot="dialog-footer"] [role="alert"]').textContent, /Could not add item/)
    assert.match(doc.body.textContent, /Synth Act/)
    assert.match(doc.body.textContent, /Draft Show/)
    failSave = false
    await submit()
    await view.settle()
    assert.deepEqual(posts[1], posts[0], 'retry submits the same draft')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, '', 'submitted draft cleared')
    await type(view, inputByLabel('Item name'), 'Discard me')
    await click('Discard draft')
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 0)
    assert.equal(posts.length, 2, 'discard does not submit')
    await click('Open add merch')
    assert.equal(inputByLabel('Item name').value, '', 'discarded draft cleared')
    await click('Cancel')
    await click('Open from show')
    assert.equal(inputByLabel('Item name').value, 'A different draft', 'the other context retained its draft')
  })
})

test('MAINT-13C: Calendar agenda shows whole month, empty month, day selection with focus return, and loading state', async (t) => {
  const { ShowCalendar } = await import(new URL('components/ShowCalendar.tsx', root).href)
  const { useState } = await import('react')
  const showA = listShow('10000000-0000-4000-8000-000000000g01', 'Alpha Night', '10', { date_time: '2099-03-10T01:00:00Z' })
  const showB = listShow('10000000-0000-4000-8000-000000000g02', 'Beta Night', '10', { date_time: '2099-03-10T02:00:00Z' })
  const Host = ({ initialMonth = '2099-03', initialDay = null }) => {
    const [month, setMonth] = useState(initialMonth)
    const [day, setDay] = useState(initialDay)
    return createElement(ShowCalendar, { month, day, onMonthChange: (m) => { setMonth(m); setDay(null) }, onDayChange: setDay })
  }
  await mount(t, async () => ({ default: () => createElement(Host) }), {
    '/api/shows/month': (_init, url) => {
      const m = url.searchParams.get('month')
      if (m === '2099-04') return json({ month: m, shows: [] })
      if (m === '2099-05') return pending()
      return json({ month: m, shows: [showA, showB] })
    },
  }, async (view) => {
    const panel = () => view.container.querySelector('#cal-panel')
    assert.match(panel().textContent, /March 2099.*2 shows/)
    assert.match(panel().textContent, /Alpha Night.*Beta Night/)

    const dayBtn = view.container.querySelector('button.cal-day[data-day="2099-03-09"]')
    assert.ok(dayBtn)
    const descId = dayBtn.getAttribute('aria-describedby')
    assert.ok(descId && view.container.querySelector(`#${descId}`).textContent.includes('Alpha Night'))
    assert.ok(view.container.querySelector(`#${descId}`).textContent.includes('Beta Night'))

    await act(async () => dayBtn.click())
    await view.settle()
    assert.match(panel().textContent, /Monday, March 9/)
    await view.click('Whole month')
    assert.equal(view.window.document.activeElement, view.container.querySelector('button.cal-day[data-day="2099-03-09"]'), 'Whole month returns focus to the day button')

    await view.click('Next month')
    assert.match(panel().textContent, /No shows in April 2099\./)

    await view.click('Next month')
    assert.match(panel().textContent, /Loading shows…/, 'loading month shows loading state in agenda')
  })
})

test('MAINT-13C: Music Artists tab reads count, confirms Stop tracking, moves focus cleanly, and keeps Releases alert-free when /api/artists fails', async (t) => {
  const { ReleasesFeed } = await import(new URL('components/ReleasesFeed.tsx', root).href)
  const artistsData = [
    { id: 'a1', spotify_id: 's1', artist_name: 'First Act', image_url: null, genres: ['bass'], popularity: 40, followers_count: 1000, spotify_url: null, is_active: true, created_at: '2026-01-01T00:00:00Z' },
    { id: 'a2', spotify_id: 's2', artist_name: 'Second Act', image_url: null, genres: ['house'], popularity: 55, followers_count: 2500, spotify_url: null, is_active: true, created_at: '2026-01-01T00:00:00Z' },
  ]
  const deletes = []
  await mount(t, async () => ({ default: ReleasesFeed }), {
    '/api/releases': json({ releases: [], pagination: { hasNext: false } }),
    '/api/artists': json(artistsData),
    '/api/artists/a1/tracking': (init) => { if (init?.method === 'DELETE') deletes.push('a1'); return json({ ok: true }) },
  }, async (view) => {
    const doc = view.window.document
    await selectTab(view, 'Artists (2)')
    assert.match(view.text(), /First Act.*1,000 followers.*Popularity: 40/)
    await view.click('Stop tracking First Act')
    assert.match(doc.querySelector('[role="dialog"]').textContent, /Stop tracking this artist\?.*First Act/)
    await act(async () => [...doc.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Stop tracking').click())
    await view.settle()
    assert.deepEqual(deletes, ['a1'])
    assert.ok(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent.includes('Artists (1)'))
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'Stop tracking Second Act', 'focus moves to next row Stop button')
  })

  // Failure on /api/artists stays inside Artists view and puts no alert on Releases.
  await mount(t, async () => ({ default: ReleasesFeed }), {
    '/api/releases': json({ releases: [], pagination: { hasNext: false } }),
    '/api/artists': failure,
  }, async (view) => {
    assert.equal(selectedTab(view), 'Releases')
    assert.ok([...view.container.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent.trim() === 'Artists'))
    assert.ok(!view.has('[role="alert"]'), 'no alert on Releases view when /api/artists fails')
    await selectTab(view, 'Artists')
    assert.match(alertText(view), /Could not load artists/)
  })
})

// MAINT-15 (DEC-275): festival groups keep their day-by-day layout and take the same "I went" filter.
test('MAINT-15: a festival filters its past shows to the ones I went to, day by day, in order, keeping upcoming ones', async (t) => {
  const ID = '20000000-0000-4000-8000-000000000f10'
  const day = (id, title, date, extra) => listShow(id, title, '10', { date_time: date, ...extra })
  const festivalShows = [
    day('10000000-0000-4000-8000-000000000f01', 'Friday Set', '2025-02-08T01:00:00Z'),
    day('10000000-0000-4000-8000-000000000f02', 'Saturday Early', '2025-02-08T22:00:00Z', { myStatus: 'going' }),
    day('10000000-0000-4000-8000-000000000f03', 'Saturday Late', '2025-02-09T02:00:00Z', { myStatus: 'maybe' }),
    day('10000000-0000-4000-8000-000000000f04', 'Sunday Set', '2025-02-10T01:00:00Z', { myStatus: 'going' }),
    listShow('10000000-0000-4000-8000-000000000f05', 'Next Edition', '12'),
  ]
  const load = async () => {
    const { SeriesDetail } = await import(new URL('components/SeriesDetail.tsx', root).href)
    return { default: () => createElement(SeriesDetail, { seriesId: ID }) }
  }
  const festival = (shows) => ({ [`/api/series/${ID}`]: () => json({ series: { id: ID, name: 'Sample Fest', type: 'festival', description: null }, shows }) })
  const days = (view) => [...view.container.querySelectorAll('section[aria-labelledby^="series-day-"]')]
    .map((section) => [section.getAttribute('aria-labelledby').slice('series-day-'.length), [...section.querySelectorAll('article.show-row .show-title')].map((title) => title.textContent.replace('Past', '').trim())])
  const radio = (view, value) => view.container.querySelector(`input[type="radio"][value="${value}"]`)
  const choose = async (view, value) => {
    await act(async () => { radio(view, value).click() })
    await view.settle()
  }

  await mount(t, load, festival(festivalShows), async (view) => {
    const all = days(view)
    assert.deepEqual(all.slice(0, 3), [['2025-02-07', ['Friday Set']], ['2025-02-08', ['Saturday Early', 'Saturday Late']], ['2025-02-09', ['Sunday Set']]])
    assert.deepEqual(all[3][1], ['Next Edition'])
    assert.match(view.text(), /4 past shows/)
    await choose(view, 'mine')
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), 'mine')
    assert.deepEqual(days(view), [['2025-02-08', ['Saturday Early']], ['2025-02-09', ['Sunday Set']], all[3]], 'each show counts on its own; the day with none is hidden')
    assert.match(view.text(), /2 of 4 past shows/)
    await choose(view, 'all')
    assert.deepEqual(days(view), all)
    assert.equal(new URL(view.window.location.href).searchParams.get('history'), null)
  })

  // Nothing attended: the days with past shows go, the upcoming day stays, and the page says why.
  await mount(t, load, festival([festivalShows[0], festivalShows[4]]), async (view) => {
    await choose(view, 'mine')
    assert.deepEqual(days(view).map(([, titles]) => titles), [['Next Edition']])
    assert.match(view.text(), /You have not marked Went on any past show here\./)
  })

  // A festival that has not started has nothing to filter.
  await mount(t, load, festival([festivalShows[4]]), async (view) => {
    assert.equal(radio(view, 'mine'), null)
  })
})

// MAINT-15 (DEC-275): signed-in members are sent Home from sign-in, so recovery pages offer Home, not "sign in".
test('MAINT-15: the password recovery pages name where their way back leads', async (t) => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  t.after(() => { delete globalThis.routeStatesUser })
  const render = async (path, props) => renderToStaticMarkup(await (await import(new URL(path, root).href)).default(props ?? {}))
  const recovery = () => ({ searchParams: Promise.resolve({ purpose: 'recovery' }) })
  const pages = [['app/auth/forgot-password/page.tsx'], ['app/auth/reset-password/page.tsx'], ['app/auth/verify-email/page.tsx', recovery]]
  for (const [path, props] of pages) {
    globalThis.routeStatesUser = { id: 'fixture-member' }
    const member = await render(path, props?.())
    assert.match(member, /<a[^>]*href="\/"[^>]*>.*?Back to Home<\/a>/, path)
    assert.doesNotMatch(member, /Back to sign in/, path)
    globalThis.routeStatesUser = null
    const guest = await render(path, props?.())
    assert.match(guest, /<a[^>]*href="\/auth\/login"[^>]*>.*?Back to sign in<\/a>/, path)
    assert.doesNotMatch(guest, /Back to Home/, path)
  }
})
