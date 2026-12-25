// FC-048 (QA-011): return navigation. A detail page opened from another page of the app returns there with the
// browser's own Back and names it; a page reached from outside the app keeps its default destination; a list page
// knows whether the member came back to it with Back, and its saved state is handed back only then. Synthetic paths.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement, useLayoutEffect } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'next/navigation': 'export const usePathname = () => globalThis.navTest.pathname; export const useRouter = () => ({ back: () => { globalThis.navTest.backs += 1 } })',
  '@/components/PressLink': 'export default function Link({ href, children, ...rest }) { return globalThis.navTest.h("a", { href, ...rest }, children) }',
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(
    specifier.startsWith('@/components/ui/') ? new URL(`${specifier.slice(2)}.tsx`, root).href : specifier, context),
  load: (url, context, next) => (url.startsWith(new URL('components/', root).href) && url.endsWith('.tsx')
    ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

test('return navigation: Back goes to the in-app origin and names it; outside the app it keeps its default', async (t) => {
  const { dom, window, restore } = installDom({ url: 'http://localhost/' })
  Object.defineProperty(globalThis, 'sessionStorage', { value: window.sessionStorage, configurable: true })
  globalThis.navTest = { pathname: '/', backs: 0, h: createElement }
  const { NavigationHistory, cameBackHere, currentAppPath, listState, originLabel } = await import(new URL('lib/navigation-history.ts', root).href)
  const { DetailBackLink } = await import(new URL('components/DetailBackLink.tsx', root).href)
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.navTest
    restore()
  })
  const seen = []
  const Probe = () => { seen.push(cameBackHere()); return null }
  const render = (withLink) => act(() => reactRoot.render(createElement('div', null,
    withLink ? createElement(DetailBackLink) : createElement(Probe), createElement(NavigationHistory))))
  const push = async (path, withLink = false) => {
    window.history.pushState({}, '', path)
    globalThis.navTest.pathname = path
    await render(withLink)
  }
  const pop = async (path, withLink = false) => {
    window.history.pushState({}, '', path)
    window.dispatchEvent(new window.PopStateEvent('popstate'))
    globalThis.navTest.pathname = path
    await render(withLink)
  }
  const link = () => window.document.querySelector('a')

  await render(false)
  // Home -> a show: Back says Home and uses the browser's Back.
  await push('/shows/night-orchard', true)
  assert.deepEqual([link().textContent, link().getAttribute('href')], ['Home', '/'])
  await act(async () => { link().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })) })
  assert.equal(globalThis.navTest.backs, 1)

  // Coming back with Back is known while the list renders, and is not recorded as a new origin.
  await pop('/', false)
  assert.equal(seen.at(-1), true)
  await push('/profile', false)
  assert.equal(seen.at(-1), false, 'an in-app link is not a return')
  await push('/shows/night-orchard', true)
  assert.equal(link().textContent, 'My Shows', 'the origin follows the latest in-app link to the page')

  // From a member profile, and from one show to another show.
  await push('/member/fixture-member', false)
  await push('/shows/other-show', true)
  assert.equal(link().textContent, 'Community profile')
  await push('/artists/fixture-artist', true)
  assert.equal(link().textContent, 'Show')

  // A page reached only by Back or Forward (or a link opened from outside the app) has no recorded origin: the
  // default destination, a plain link.
  await pop('/shows/never-opened-in-app', true)
  assert.deepEqual([link().textContent, link().getAttribute('href')], ['Shows', '/shows'])
  await act(async () => { link().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })) })
  assert.equal(globalThis.navTest.backs, 1, 'no browser Back without an in-app origin')

  // Saved list state is handed back only on a return, and only once.
  listState.save('shows', { tab: 'past', scrollY: 640 })
  assert.equal(listState.take('shows', false), null, 'a fresh visit starts afresh and drops the saved state')
  listState.save('shows', { tab: 'past', scrollY: 640 })
  assert.deepEqual(listState.take('shows', true), { tab: 'past', scrollY: 640 })
  assert.equal(listState.take('shows', true), null)

  assert.deepEqual(['/my-profile', '/my-profile?tab=past', '/my-profile/recap', '/members/sample', '/members/id/x', '/my-profiles', '/membership', '/shows/my-profile'].map(currentAppPath),
    ['/profile', '/profile?tab=past', '/profile/recap', '/member/sample', '/member/id/x', '/my-profiles', '/membership', '/shows/my-profile'])
  // Origins this tab saved before QA-019 renamed the profile pages: named and linked at their new address.
  window.sessionStorage.setItem('show-tracker-return-origins', JSON.stringify({ '/shows/legacy-a': '/my-profile?tab=past', '/members/legacy-friend': '/shows/legacy-a', '/shows/legacy-b': '/members/legacy-friend' }))
  await pop('/shows/legacy-a', true)
  assert.deepEqual([link().textContent, link().getAttribute('href')], ['My Shows', '/profile?tab=past'])
  await pop('/shows/legacy-b', true)
  assert.deepEqual([link().textContent, link().getAttribute('href')], ['Community profile', '/member/legacy-friend'])
  await pop('/member/legacy-friend', true)
  assert.deepEqual([link().textContent, link().getAttribute('href')], ['Show', '/shows/legacy-a'], 'a page saved under its old address keeps its origin')

  assert.deepEqual(['/', '/shows', '/shows/x', '/profile', '/profile/recap', '/profile/goals', '/profile/goals/bucket-list', '/profile/invitations/admin', '/member/x', '/venues/x', '/series/x', '/series/x/festival', '/shows/x/day', '/shows/history', '/notifications', '/companion', '/explore/x', '/music', '/somewhere', '/my-profile', '/my-profile/recap', '/members/x'].map(originLabel),
    ['Home', 'Shows', 'Show', 'My Shows', 'Recap', 'Goals', 'Bucket list', 'Profile', 'Community profile', 'Venue', 'Group', 'Festival Mode', 'Concert Day', 'Past shows', 'Notifications', 'Today', 'Explore', 'Music', 'Back', 'My Shows', 'Recap', 'Community profile'])
})

test('return navigation: the origin belongs to the history entry, redirects add none, and the chosen page is known at once', async (t) => {
  const { dom, window, restore } = installDom({ url: 'http://localhost/' })
  Object.defineProperty(globalThis, 'sessionStorage', { value: window.sessionStorage, configurable: true })
  const scrolls = []
  window.scrollTo = (to) => { scrolls.push(to.top) }
  let top = 0
  Object.defineProperty(window, 'scrollY', { get: () => top, configurable: true })
  window.history.replaceState({ __NA: true }, '', '/')
  globalThis.navTest = { pathname: '/', backs: 0, h: createElement }
  const { NavigationHistory, navigationStart, usePendingPathname } = await import(new URL('lib/navigation-history.ts?entries', root).href)
  const { NAVIGATE_EVENT } = await import(new URL('lib/navigation-event.ts', root).href)
  const { useReturnOrigin } = await import(new URL('lib/navigation-history.ts?entries', root).href)
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => { await act(() => reactRoot.unmount()); delete globalThis.navTest; restore() })
  let origin, pending
  const origins = []
  const Probe = () => { origin = useReturnOrigin(); pending = usePendingPathname(); origins.push(origin); return null }
  const render = () => act(() => reactRoot.render(createElement('div', null, createElement(Probe), createElement(NavigationHistory))))
  const start = (url, type) => act(async () => { window.dispatchEvent(new window.CustomEvent(NAVIGATE_EVENT, { detail: { url, type } })) })
  // As the router does: the page renders with its new path, and the entry is written while that render is committed.
  const arrive = async (path, type = 'push') => {
    globalThis.navTest.pathname = path.split('?')[0]
    window.history[`${type}State`]({ __NA: true }, '', path)
    await render()
  }
  const go = async (path) => { await start(path, 'push'); await arrive(path) }
  const back = async () => {
    await act(() => new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); window.history.back() }))
    globalThis.navTest.pathname = window.location.pathname
    await render()
  }

  await render()
  await go('/shows')
  await go('/shows/a')
  await go('/artists/one')
  await go('/shows/a')
  assert.equal(origin, '/artists/one')
  await back()
  assert.equal(origin, '/shows/a')
  await back()
  assert.equal(origin, '/shows', 'the first visit to the show was opened from Shows, whatever happened later')

  // A page opened by its id moves to its readable address: the way back is still the page the member was on.
  await go('/notifications')
  await start('/shows/00000000-0000-4000-8000-000000000001', 'push')
  await arrive('/shows/00000000-0000-4000-8000-000000000001')
  await start('/shows/b', 'replace')
  await arrive('/shows/b', 'replace')
  assert.equal(origin, '/notifications')
  // The same when the redirect comes before the page did.
  await back()
  await start('/shows/00000000-0000-4000-8000-000000000001', 'push')
  await start('/shows/b', 'replace')
  await arrive('/shows/b')
  assert.equal(origin, '/notifications')

  // The router writes an entry again without the mark (a refresh): the origin is put back before the next page is opened.
  window.history.replaceState({ __NA: true }, '', '/shows/b')
  await go('/venues/x')
  await back()
  assert.equal(window.history.state.__showTrackerOrigin, '/notifications')

  // The chosen page is known until it arrives; a tap on the page on screen and a Back take it away again.
  assert.equal(pending, null)
  await start('/music', 'push')
  assert.equal(pending, '/music')
  await start('/shows/b', 'push')
  assert.equal(pending, null)
  await start('/music', 'push')
  await arrive('/music')
  assert.equal(pending, null)

  // How a navigation began decides which way its page moves in: an ordinary link or a script, a tab, the app's own back arrow (which
  // goes back through the history like any other Back), the browser's own Back (no movement), and a redirect.
  const pressLink = async (html) => {
    const holder = window.document.body.appendChild(window.document.createElement('div'))
    holder.innerHTML = html
    holder.addEventListener('click', (event) => event.preventDefault())
    await act(async () => { holder.querySelector('a').click() })
    holder.remove()
  }
  await pressLink('<a href="/shows/a">A show</a>')
  await go('/shows/a')
  assert.equal(navigationStart(), 'push')
  await pressLink('<a href="/music" data-nav-back="">Music</a>')
  await back()
  assert.equal(navigationStart(), 'back')
  await go('/shows/a')
  await back()
  assert.equal(navigationStart(), null)
  await pressLink('<nav data-slot="app-navigation"><a href="/shows">Shows</a></nav>')
  await go('/shows')
  assert.equal(navigationStart(), 'tab')
  await start('/shows/c', 'replace')
  await arrive('/shows/c', 'replace')
  assert.equal(navigationStart(), null, 'a redirect of a page already open')
  await start('/shows/00000000-0000-4000-8000-000000000001', 'push')
  await start('/shows/d', 'replace')
  assert.equal(navigationStart(), 'push', 'a redirect on the way still arrives as it was asked for')
  await arrive('/shows/d')

  // A page opens at its top, also when the one before it was scrolled a little; a return is left where it was.
  top = 40
  scrolls.length = 0
  await go('/profile')
  assert.deepEqual(scrolls, [0])
  await back()
  assert.deepEqual(scrolls, [0])
})

test('return navigation: a re-created page gets back what it remembered and scrolls once its content is there', async (t) => {
  const { dom, window, restore } = installDom({ url: 'http://localhost/' })
  const scrolls = []
  Object.defineProperty(globalThis, 'sessionStorage', { value: window.sessionStorage, configurable: true })
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 1)
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id)
  window.scrollTo = ({ top }) => { scrolls.push(top) }
  let height = 100
  Object.defineProperty(window.document.documentElement, 'scrollHeight', { get: () => height, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 100, configurable: true })
  globalThis.navTest = { pathname: '/', backs: 0, h: createElement }
  const { NavigationHistory, listState, restoreScroll, useReturnedScroll, useReturnMemory } = await import(new URL('lib/navigation-history.ts', root).href)
  const { PageMemoryContext, useRemembered } = await import(new URL('lib/page-memory.ts', root).href)
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.navTest
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
    restore()
  })
  const wait = (ms = 40) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

  let row
  const Row = () => { row = useRemembered('card:one', false); return null }
  const Page = ({ ready }) => {
    const memory = useReturnMemory('artist:fixture')
    useReturnedScroll(memory, ready)
    return createElement(PageMemoryContext, { value: memory }, createElement(Row))
  }
  const render = (page) => act(() => reactRoot.render(createElement('div', null, page, createElement(NavigationHistory))))

  await render(null)
  window.history.pushState({}, '', '/artists/fixture')
  globalThis.navTest.pathname = '/artists/fixture'
  listState.save('artist:fixture', { 'card:one': true, scrollY: 500 })
  // A forward visit starts afresh.
  await render(createElement(Page, { ready: true, key: 'forward' }))
  await wait()
  assert.equal(row[0], false)
  assert.deepEqual(scrolls, [])
  await render(null)

  // Back: the remembered state is there at once; the scroll waits for the content to be ready and tall enough.
  listState.save('artist:fixture', { 'card:one': true, scrollY: 500 })
  window.history.pushState({}, '', '/artists/fixture?back')
  window.dispatchEvent(new window.PopStateEvent('popstate'))
  await render(createElement(Page, { ready: false, key: 'back' }))
  assert.equal(row[0], true)
  await wait()
  assert.deepEqual(scrolls, [], 'nothing moves while the page is loading')
  await render(createElement(Page, { ready: true, key: 'back' }))
  await wait()
  assert.deepEqual(scrolls, [], 'nor while it is too short to reach the position')
  height = 2000
  await wait()
  assert.deepEqual(scrolls, [500])

  // The member's own input cancels a restore that is still waiting.
  restoreScroll(5000)
  window.dispatchEvent(new window.Event('wheel'))
  height = 9000
  await wait()
  assert.deepEqual(scrolls, [500])
})

test('return navigation: the position saved on leaving is the member\'s own, not the top the next page scrolls to', async (t) => {
  const { dom, window, restore } = installDom({ url: 'http://localhost/' })
  Object.defineProperty(globalThis, 'sessionStorage', { value: window.sessionStorage, configurable: true })
  let top = 0
  Object.defineProperty(window, 'scrollY', { get: () => top, configurable: true })
  const scrollTo = (value) => { top = value; window.dispatchEvent(new window.Event('scroll')) }
  Object.assign(globalThis, { requestAnimationFrame: (run) => setTimeout(run, 5), cancelAnimationFrame: clearTimeout })
  const { listState, useSaveOnLeave } = await import(new URL('lib/navigation-history.ts', root).href)
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => { await act(() => reactRoot.unmount()); restore() })
  const snapshot = (scrollY) => ({ scrollY })
  const List = () => { useSaveOnLeave('list:fixture', snapshot); return null }
  // The router scrolls the new page to its top while it commits, and the browser may report that before effects are cleaned up.
  const Next = () => { useLayoutEffect(() => scrollTo(0), []); return null }
  await act(() => reactRoot.render(createElement(List)))
  scrollTo(640)
  await act(() => reactRoot.render(createElement(Next)))
  assert.deepEqual(listState.take('list:fixture', true), { scrollY: 640 })
})

test('return navigation: every page that scrolls remembers its place', async () => {
  const pages = {
    'app/page.tsx > HomeDashboard': 'components/home/HomeDashboard.tsx', calendar: 'app/shows/ShowsPage.tsx', 'my shows': 'app/profile/ProfilePage.tsx',
    badges: 'app/profile/badges/BadgesPage.tsx', recap: 'app/profile/recap/RecapPage.tsx', merch: 'app/profile/merch/MerchPage.tsx', music: 'components/ReleasesFeed.tsx',
    goals: 'components/goals/GoalsSection.tsx', bucket: 'components/bucket-list/BucketList.tsx', history: 'components/shows/HistoryBuilder.tsx',
    notifications: 'components/notifications/NotificationCenter.tsx', settings: 'components/settings/SettingsWorkspace.tsx',
    show: 'components/ShowDetail.tsx', 'artist and venue': 'components/EntityPage.tsx', series: 'components/SeriesDetail.tsx',
    'concert day': 'components/companion/ConcertDay.tsx', 'festival mode': 'components/companion/FestivalMode.tsx',
    integrations: 'components/admin/IntegrationsJobs.tsx', data: 'components/admin/DataManagement.tsx', 'admin shows': 'components/admin/ShowManagementDirectory.tsx',
    'admin venues': 'components/admin/VenueManagement.tsx', 'admin artists': 'components/artists/ArtistManagement.tsx', 'admin groups': 'components/groups/GroupManagement.tsx',
    releases: 'components/releases/ReleaseCatalogTab.tsx', 'audit log': 'components/audit/AuditLog.tsx',
  }
  const { readFile } = await import('node:fs/promises')
  for (const [name, path] of Object.entries(pages)) {
    assert.match(await readFile(new URL(path, root), 'utf8'), /useReturnMemory\(|<ReturnScroll /, `${name} (${path})`)
  }
})
