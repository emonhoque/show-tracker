// The selected segment (V2.2.7, FT-0405): one mark, in the selected segment, that slides from the segment selected before. jsdom has no
// layout, so each segment is given a place here; how it looks is checked in a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React, { act } from 'react'
import '../helpers/app/load-app-typescript.mjs'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

registerHooks({
  resolve: (name, context, next) => name.startsWith('@/components/') ? next(new URL(`../../${name.slice(2)}.tsx`, import.meta.url).href, context) : next(name, context),
  load: (url, context, next) => url.endsWith('.tsx') ? transpileTsx(url, { es2022: true }) : next(url, context),
})

const PLACES = { One: [0, 50], Two: [50, 130], Three: [130, 230] }

/** Renders a group of three in one of the two parts; `select` changes the selection as the page would. */
async function group(part, { calm = false } = {}) {
  const slides = []
  const { window, restore } = installDom()
  window.matchMedia = () => ({ matches: calm })
  const placeOf = (element) => PLACES[Object.keys(PLACES).find((name) => element.textContent.includes(name))] ?? [0, 230]
  window.Element.prototype.getBoundingClientRect = function () {
    const [left, right] = this.dataset?.slot === 'segment-mark' ? slides.at(-1)?.at ?? placeOf(this.parentElement) : this.querySelectorAll('[data-state]').length ? [0, 230] : placeOf(this)
    return { left, right, width: right - left }
  }
  window.Element.prototype.animate = function (frames, options) {
    const slide = { frames, options, playState: 'running', cancel() { this.playState = 'idle'; this.at = undefined } }
    slides.push(slide)
    return slide
  }
  const { createRoot } = await import('react-dom/client')
  const { SegmentedControl } = await import('../../components/ui/segmented-control.tsx')
  const { Tabs, TabsList, TabsTrigger } = await import('../../components/ui/tabs.tsx')
  const h = React.createElement
  const names = Object.keys(PLACES)
  const root = createRoot(window.document.getElementById('root'))
  const select = (value) => act(async () => root.render(part === 'tabs'
    ? h(Tabs, { value }, h(TabsList, null, names.map((name) => h(TabsTrigger, { key: name, value: name }, name))))
    : h(SegmentedControl, { label: 'View', value, onValueChange() {}, options: names.map((name) => ({ value: name, label: name })) })))
  const marked = () => [...window.document.querySelectorAll('[data-slot=segment-mark]')].map((mark) => mark.parentElement.textContent)
  return { slides, select, marked, end: async () => { await act(async () => root.unmount()); restore() } }
}

const offset = (slide) => [slide.frames[0].left, slide.frames[0].right].map((value) => Math.round(parseFloat(value) || 0))

for (const part of ['tabs', 'segmented control']) {
  test(`${part}: the mark slides from the last selected segment in either direction, also past one between, and fits its width`, async () => {
    const { slides, select, marked, end } = await group(part)
    try {
      await select('One')
      assert.deepEqual([marked(), slides.length], [['One'], 0], 'the first selection is there at once')
      await select('Three')
      assert.deepEqual(marked(), ['Three'], 'exactly one segment is marked, at once')
      assert.deepEqual(offset(slides[0]), [-130, 180], 'it starts at the place and width of One')
      assert.equal(slides[0].options.duration, 200)
      slides[0].playState = 'finished'
      await select('Two')
      assert.deepEqual([marked(), offset(slides[1])], [['Two'], [80, -100]], 'back, from Three')
    } finally { await end() }
  })

  test(`${part}: a switch during the slide goes on from where the mark is`, async () => {
    const { slides, select, end } = await group(part)
    try {
      await select('One'); await select('Three')
      slides[0].at = [65, 140]
      await select('Two')
      assert.deepEqual(offset(slides[1]), [15, -10])
    } finally { await end() }
  })

  test(`${part}: nothing slides with reduced motion`, async () => {
    const { slides, select, marked, end } = await group(part, { calm: true })
    try {
      await select('One'); await select('Two')
      assert.deepEqual([marked(), slides.length], [['Two'], 0])
    } finally { await end() }
  })
}

test('outlined buttons, segmented groups and switches that are off share the edge of the fields; a disabled switch has a fainter one', () => {
  const read = (path) => readFileSync(new URL(`../../components/ui/${path}`, import.meta.url), 'utf8')
  assert.match(read('button.tsx'), /outline: "border border-input bg-field /)
  assert.match(read('segmented-control.tsx'), /rounded-control border border-input bg-transparent/)
  assert.match(read('form.tsx'), /rounded-full border border-input bg-muted [^"]*disabled:border-border disabled:opacity-50/)
})
