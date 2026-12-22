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
