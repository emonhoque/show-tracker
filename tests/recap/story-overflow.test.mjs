// DR-445: the last story slide's figures card was cut off on phones. `.story-card` has `overflow: hidden`, which gives a flex
// child a minimum height of 0, so it shrank inside the scrolling stage instead of making the stage scroll. These checks keep
// the two rules that fix it; the layout itself was measured in a browser at four phone sizes (WS-I record).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../../components/recap/stories/story.css', import.meta.url), 'utf8')
const rule = (selector) => {
  const start = css.indexOf(`\n${selector} {`)
  assert.notEqual(start, -1, `${selector} rule exists`)
  return css.slice(start, css.indexOf('}', start))
}

test('the figures card does not shrink, so the stage scrolls instead of cutting its rows', () => {
  assert.match(rule('.story-card'), /flex-shrink:\s*0;/)
})

test('a slide taller than the stage starts at its top (safe centring), with a plain fallback first', () => {
  const slide = rule('.story-slide')
  assert.match(slide, /justify-content:\s*center;[\s\S]*justify-content:\s*safe center;/)
})

test('the stage still scrolls on its own', () => {
  assert.match(rule('.story-stage-inner'), /overflow-y:\s*auto;/)
})
