// FC-048 (QA-011): return navigation. A detail page opened from another page of the app returns there with the
// browser's own Back and names it; a page reached from outside the app keeps its default destination; a list page
// knows whether the member came back to it with Back, and its saved state is handed back only then. Synthetic paths.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'next/navigation': 'export const usePathname = () => globalThis.navTest.pathname; export const useRouter = () => ({ back: () => { globalThis.navTest.backs += 1 } })',
  'next/link': 'export default function Link({ href, children, ...rest }) { return globalThis.navTest.h("a", { href, ...rest }, children) }',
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
  const { NavigationHistory, cameBackHere, listState, originLabel } = await import(new URL('lib/navigation-history.ts', root).href)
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
  await push('/my-profile', false)
  assert.equal(seen.at(-1), false, 'an in-app link is not a return')
  await push('/shows/night-orchard', true)
  assert.equal(link().textContent, 'My Shows', 'the origin follows the latest in-app link to the page')

  // From a member profile, and from one show to another show.
  await push('/members/fixture-member', false)
  await push('/shows/other-show', true)
  assert.equal(link().textContent, 'Profile')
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

  assert.deepEqual(['/', '/shows', '/shows/x', '/my-profile', '/my-profile/recap', '/members/x', '/venues/x', '/series/x', '/music', '/somewhere'].map(originLabel),
    ['Home', 'Shows', 'Show', 'My Shows', 'Profile', 'Profile', 'Venue', 'Event', 'Music', 'Back'])
})
