// How pages move on a phone: the bottom bar's indicator glides, and a page that opens moves in from the side it belongs to
// (lib/page-motion.ts). The rules are tested as they are; how the movement is played is a source-level contract, checked in a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { pageMotion } = await import('../../lib/page-motion.ts')

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('the bottom bar has one gliding indicator, hidden from assistive technology and still under reduced motion', () => {
  const nav = read('components/AppNavigation.tsx')
  const indicator = nav.match(/<span aria-hidden="true" data-nav-indicator[\s\S]*?<\/span>\s*<\/span>/)?.[0] ?? ''
  assert.ok(indicator, 'the indicator is rendered inside the mobile bar')
  assert.match(indicator, /translateX\(\$\{Math\.max\(current, 0\) \* 100\}%\)/, 'it moves by the active tab\'s index')
  assert.match(indicator, /motion-reduce:transition-none/)
  assert.match(nav, /showIndicator = current >= 0 && !barItems\[current\]\.companion/, 'the companion circle marks itself, so the indicator fades out there')
})

const TABS = { '/': 0, '/shows': 1, '/music': 2, '/profile': 3 }
const tabOf = (path) => { const key = Object.keys(TABS).find((root) => path === root || (root !== '/' && path.startsWith(`${root}/`))); return key ? { key, index: TABS[key] } : null }
const move = (start, from, to, sidebar = false) => {
  const motion = pageMotion({ start, from, to, fromTab: tabOf(from), toTab: tabOf(to), sidebar })
  return motion && `${motion.kind} from the ${motion.direction === 1 ? 'right' : 'left'}`
}

test('deeper comes from the right, back from the left, and a tab from the side it sits on', () => {
  for (const [start, from, to, expected] of [
    ['push', '/shows', '/shows/one', 'page from the right'],
    ['push', '/', '/shows/one', 'page from the right'],
    ['push', '/shows/one', '/venues/hall', 'page from the right'],
    ['push', '/venues/hall', '/artists/one', 'page from the right'],
    ['push', '/', '/shows', 'page from the right'],
    ['push', '/profile', '/profile/settings', 'page from the right'],
    ['back', '/shows/one', '/', 'page from the left'],
    ['back', '/artists/one', '/shows/one', 'page from the left'],
    // A link up is a way back too: the default of a back arrow, "Back to shows", a page after its unsaved changes were dropped.
    ['push', '/venues/hall', '/shows', 'page from the left'],
    ['push', '/profile/goals/bucket-list', '/profile/goals', 'page from the left'],
    ['push', '/profile/settings/account', '/profile/settings', 'page from the left'],
    ['tab', '/', '/profile', 'tab from the right'],
    ['tab', '/profile', '/shows', 'tab from the left'],
    // The tab of the page that was opened from it leads up to it.
    ['tab', '/shows/one', '/shows', 'page from the left'],
    ['tab', '/venues/hall', '/', 'page from the left'],
  ]) assert.equal(move(start, from, to), expected, `${start} ${from} to ${to}`)
})

test('what the browser moves by itself, a redirect, Administration and Settings beside its list are still', () => {
  assert.equal(move(null, '/shows/one', '/shows'), null, 'the swipe on an iPhone and the browser\'s Back play no second movement')
  assert.equal(move('push', '/shows', '/shows'), null, 'a tab inside the page')
  assert.equal(move('push', '/profile/settings', '/profile/settings/admin/shows'), null)
  assert.equal(move('back', '/profile/settings/admin/shows', '/profile/settings'), null)
  assert.equal(move('push', '/profile/badges', '/profile/badges/admin'), null)
  assert.equal(move('push', '/profile/settings/account', '/profile/settings/privacy', true), null)
  assert.equal(move('push', '/profile/settings/account', '/shows', true), 'page from the left', 'leaving Settings is an ordinary page')
})

test('the movement is played on the page alone, on phones, without reduced motion, and the page is never remounted or waited for', () => {
  const hook = read('components/usePageMotion.ts')
  assert.match(hook, /page: \{ distance: 24, duration: MOTION\.base \}/, 'the approved 24 px and 200 ms')
  assert.match(hook, /querySelector<HTMLElement>\('main'\)/, 'the bars and the messages stand outside the page and do not move')
  assert.match(hook, /max-width: 1023\.98px/, 'only below the bottom bar\'s breakpoint')
  assert.match(hook, /prefersReducedMotion\(\)/)
  assert.match(hook, /page\.animate\(/, 'a Web Animation on the existing element, not a remount')
  assert.match(hook, /frame\.style\.overflowX = 'clip'/, 'the frame clips the travelling page so it grows no scrollbar')
  assert.doesNotMatch(hook, /setTimeout|await|setState|useState/, 'nothing waits for the movement')
  assert.match(read('components/AppNavigation.tsx'), /<div ref=\{content\} className="min-w-0 flex-1[^"]*">.*\{children\}.*<\/div>/)
})

test('the line under the header waits 0.4 seconds, is hidden from assistive technology, and only stands still with reduced motion', () => {
  assert.match(read('components/AppNavigation.tsx'), /\{waiting && <span aria-hidden="true" data-nav-progress \/>\}/)
  const css = read('app/globals.css')
  assert.match(css, /\[data-nav-progress\] \{[^}]*opacity: 0;[^}]*animation: nav-progress 8s [^;]* 400ms forwards;/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \[data-nav-progress\] \{ animation: nav-progress-still 1ms 400ms forwards; \} \}/)
  assert.doesNotMatch(css.match(/@keyframes nav-progress \{.*/)[0], /width|left/, 'only transform and opacity')
})
