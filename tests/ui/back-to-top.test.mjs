// Back to Top: hidden at the top and on pages that barely scroll, shown after a meaningful scroll.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { shouldShowBackToTop, BACK_TO_TOP_MIN_SCROLL } = await import('../../lib/back-to-top.ts')
const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const phone = { viewportHeight: 800 }

test('hidden at the top of a long page', () => {
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: 0, pageHeight: 5000 }), false)
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: BACK_TO_TOP_MIN_SCROLL - 1, pageHeight: 5000 }), false)
})

test('shown after a meaningful scroll, hidden again on the way back', () => {
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: 900, pageHeight: 5000 }), true)
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: 0, pageHeight: 5000 }), false)
})

test('never on a page that does not need scrolling', () => {
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: 0, pageHeight: 800 }), false)
  assert.equal(shouldShowBackToTop({ ...phone, scrollY: 300, pageHeight: 1000 }), false)
  assert.equal(shouldShowBackToTop({ viewportHeight: 0, scrollY: 900, pageHeight: 5000 }), false)
})

test('a tall screen needs half a screen of scrolling, not only a fixed distance', () => {
  assert.equal(shouldShowBackToTop({ viewportHeight: 1400, scrollY: 500, pageHeight: 6000 }), false)
  assert.equal(shouldShowBackToTop({ viewportHeight: 1400, scrollY: 700, pageHeight: 6000 }), true)
})

test('one control in the shell, clear of the mobile bar, with reduced motion respected; the installed-app button is gone', () => {
  const button = source('components/BackToTop.tsx')
  assert.match(button, /--app-nav-bottom/)
  assert.match(button, /prefers-reduced-motion/)
  assert.match(button, /motion-reduce:animate-none/)
  assert.match(button, /safe-area-inset-right/)
  assert.match(source('components/AppNavigation.tsx'), /<BackToTop \/>/)
  assert.doesNotMatch(source('components/PWAFeatures.tsx'), /Scroll to top/)
})
