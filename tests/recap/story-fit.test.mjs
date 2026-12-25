// The wrap-up slide shows whole on short screens: fitSlide tightens it in steps, only as far as its stage needs, and changes
// nothing where it fits. Its real sizes were measured in a browser (recap-retrospective record); here the layout is a model in
// which every step saves some height, as the stylesheet does.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'

registerHooks({ load: (url, context, next) => (url.endsWith('/stories/fitSlide.ts') ? transpileTsx(url, { es2022: true }) : next(url, context)) })
const { fitSlide } = await import('../../components/recap/stories/fitSlide.ts')
const css = readFileSync(new URL('../../components/recap/stories/story.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n')

globalThis.getComputedStyle = () => ({ paddingTop: '10px', paddingBottom: '10px' })

/** A slide that needs `natural` px at its own size, 200px less at its tightest, and 100px less again when compact. */
function slideOf(natural, room) {
  const state = { tight: 0, compact: false }
  const height = () => natural - 200 * state.tight - (state.compact ? 100 : 0) - 20
  return {
    state,
    parentElement: { clientHeight: room },
    style: { setProperty: (name, value) => { assert.equal(name, '--story-tight'); state.tight = Number(value) } },
    toggleAttribute: (name, on) => { assert.equal(name, 'data-compact'); state.compact = on },
    firstElementChild: { offsetTop: 30 },
    lastElementChild: { offsetTop: 30, get offsetHeight() { return height() } },
  }
}
const fitted = (natural, room) => { const slide = slideOf(natural, room); fitSlide(slide); return slide.state }

test('a slide that fits keeps its own look', () => {
  assert.deepEqual(fitted(600, 700), { tight: 0, compact: false })
  assert.deepEqual(fitted(600, 601), { tight: 0, compact: false })
})

test('a slide that is too tall is tightened no further than its stage needs', () => {
  assert.deepEqual(fitted(600, 561), { tight: 0.2, compact: false })
  assert.deepEqual(fitted(600, 401), { tight: 1, compact: false })
})

test('a still taller one takes the compact arrangement, as large as fits', () => {
  assert.deepEqual(fitted(600, 390), { tight: 0.6, compact: true })
})

test('a slide that cannot fit ends at its tightest, and the stage scrolls', () => {
  assert.deepEqual(fitted(900, 300), { tight: 1, compact: true })
})

test('it opens up again when the stage grows, and leaves a stage without a size alone', () => {
  const slide = slideOf(600, 390)
  fitSlide(slide)
  slide.parentElement.clientHeight = 700
  fitSlide(slide)
  assert.deepEqual(slide.state, { tight: 0, compact: false })
  slide.parentElement.clientHeight = 0
  slide.state.tight = 0.5
  fitSlide(slide)
  assert.equal(slide.state.tight, 0.5)
})

test('the stylesheet hides and cuts nothing to make it fit, and the icon keeps its shape', () => {
  const rules = css.slice(css.indexOf('/* ---- The closing card fits its stage ----'), css.indexOf('/* ---- A phone held sideways ----'))
  assert.ok(rules.length > 500)
  assert.doesNotMatch(rules, /display:\s*none|visibility|overflow|ellipsis|line-clamp|nowrap/)
  assert.match(css, /\n\.story-icon \{\n {2}display: grid;\n {2}flex: none;/)
})
