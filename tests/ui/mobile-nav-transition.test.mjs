// The bottom bar's tab switch is animated: one indicator glides to the active tab and the page content slides in from the side the new
// tab sits on. Source-level contract (the motion itself is checked in a browser); reduced motion and the desktop top bar stay still.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('the bottom bar has one gliding indicator, hidden from assistive technology and still under reduced motion', () => {
  const nav = read('components/AppNavigation.tsx')
  const indicator = nav.match(/<span aria-hidden="true" data-nav-indicator[\s\S]*?<\/span>\s*<\/span>/)?.[0] ?? ''
  assert.ok(indicator, 'the indicator is rendered inside the mobile bar')
  assert.match(indicator, /translateX\(\$\{Math\.max\(current, 0\) \* 100\}%\)/, 'it moves by the active tab\'s index')
  assert.match(indicator, /motion-reduce:transition-none/)
  assert.match(nav, /showIndicator = current >= 0 && !barItems\[current\]\.companion/, 'the companion circle marks itself, so the indicator fades out there')
})

test('the content slide plays only for a tab change on a phone without reduced motion, and never remounts the page', () => {
  const hook = read('components/useTabSlide.ts')
  assert.match(hook, /before\.key === key\) return/, 'a move inside one tab does not slide')
  assert.match(hook, /max-width: 1023\.98px/, 'only below the bottom bar\'s breakpoint')
  assert.match(hook, /prefersReducedMotion\(\)/)
  assert.match(hook, /element\.animate\(/, 'a Web Animation on the existing wrapper, not a remount')
  assert.match(hook, /frame\.style\.overflowX = 'clip'/, 'the parent clips the travelling content so the page grows no scrollbar')
  assert.match(read('components/AppNavigation.tsx'), /<div ref=\{content\} className="min-w-0 flex-1[^"]*">.*\{children\}.*<\/div>/)
})
