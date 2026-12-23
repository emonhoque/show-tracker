// WS-M (FT-0268): the shared motion tokens, the reduced-motion rule, and that nothing new exceeds the ceiling.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { MOTION, EASE, prefersReducedMotion } = await import('../../lib/motion.ts')
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('three durations, none over the 320 ms ceiling, and three easings', () => {
  assert.deepEqual(MOTION, { fast: 120, base: 200, slow: 320 })
  assert.ok(Math.max(...Object.values(MOTION)) <= 320)
  assert.deepEqual(Object.keys(EASE).sort(), ['emphasized', 'spring', 'standard'])
})

test('the CSS tokens match the script values, and reduced motion makes them instant', () => {
  const css = read('app/globals.css')
  for (const [name, ms] of [['fast', 120], ['base', 200], ['slow', 320]]) assert.match(css, new RegExp(`--motion-${name}: ${ms}ms;`))
  for (const [name, value] of Object.entries(EASE)) assert.ok(css.includes(`--ease-${name}: ${value};`), name)
  assert.match(css, /prefers-reduced-motion: reduce\)[^}]*\{\s*:root \{ --motion-fast: 0\.01ms; --motion-base: 0\.01ms; --motion-slow: 0\.01ms; \}/)
})

test('without a window (server rendering) script is told not to animate', () => {
  assert.equal(prefersReducedMotion(), true)
})

test('the companion tab grows and shrinks only after the first render, never delays eligibility, and respects reduced motion', () => {
  const nav = read('components/AppNavigation.tsx')
  assert.match(nav, /useCompanionTabMotion/)
  assert.match(nav, /if \(!was && canAnimate\)/, 'the first render (no previous entry) is not animated on arrival')
  assert.match(nav, /prefersReducedMotion\(\)/)
  assert.match(nav, /MOTION\.slow/)
  // The indicator follows the real entry, so the active tab is right the moment eligibility changes.
  assert.match(nav, /const current = activeIndex\(chosen, entry\)/)
  assert.match(nav, /const pending = usePendingPathname\(\)\s+const chosen = pending \?\? pathname/, 'a chosen tab is marked at once, before its page arrives')
  assert.match(nav, /aria-current=\{onScreen\.isCurrent/, 'while a screen reader is told the page that is on screen')
})

test('the RSVP buttons move colour in the fast token, and press feedback is for touch screens only', () => {
  const css = read('app/shows/shows.css')
  assert.match(css, /\.show-rsvp-button \{ transition-property: [^}]*transition-duration: var\(--motion-fast\)/)
  assert.match(css, /@media \(pointer: coarse\) \{\s*\.show-rsvp-button:active:not\(:disabled\) \{ transform: scale\(0\.96\); \}/)
})

test('a disclosure animates its body only when opened or closed by its header, and stays displayed only while closing', () => {
  const source = read('components/ui/disclosure.tsx')
  assert.match(source, /animateSection\(panel\.current, 'close'/)
  assert.match(source, /hidden=\{!expanded && !closing\}/)
  const helper = read('lib/motion.ts')
  assert.match(helper, /if \(prefersReducedMotion\(\) \|\| typeof element\.animate !== 'function'\) return false/)
  assert.match(helper, /duration: MOTION\.base/)
})

test('a loaded list eases in whole, by opacity only, and the class is on the lists that load after a skeleton', () => {
  const css = read('app/globals.css')
  assert.match(css, /@keyframes motion-arrive \{ from \{ opacity: 0\.55; \} \}/)
  assert.match(css, /\.motion-arrive \{ animation: motion-arrive var\(--motion-fast\) var\(--ease-standard\); \}/)
  for (const file of ['components/bucket-list/BucketList.tsx', 'components/goals/GoalsSection.tsx', 'components/shows/HistoryBuilder.tsx', 'components/notifications/NotificationCenter.tsx']) {
    assert.match(read(file), /motion-arrive/, file)
  }
  // Never staggered: no per-row delay is written anywhere in the new motion code.
  assert.ok(!/animation-delay|stagger/i.test(read('lib/motion.ts') + css.slice(css.indexOf('Motion tokens'), css.indexOf('Member name linking'))))
})

test('picking a festival day eases the day area in without remounting it', () => {
  const hook = read('components/useArriveOnChange.ts')
  assert.match(hook, /if \(previous\.current === key\) return/, 'never on the first render or an unchanged day')
  assert.match(hook, /prefersReducedMotion\(\)/)
  assert.match(hook, /opacity: 0\.55/)
  const festival = read('components/companion/FestivalMode.tsx')
  assert.match(festival, /useArriveOnChange<HTMLDivElement>\(currentDay\?\.show\.id \?\? null\)/)
  assert.equal((festival.match(/ref=\{dayArea\}/g) ?? []).length, 2)
  assert.ok(!/key=\{currentDay/.test(festival), 'the day area is not keyed, so nothing remounts')
})
