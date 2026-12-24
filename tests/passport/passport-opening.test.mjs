// The Passport opens before its lettering has come: the server sends the closed cover the engine will draw, and only the stamps, which are
// drawn on a canvas, wait for the fonts. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ load: (url, context, next) => (/\/(PassportCover\.tsx|pictures\.ts)$/.test(url) ? transpileTsx(url, { es2022: true }) : next(url, context)) })
const { window } = new JSDOM('<!doctype html><body></body>')
Object.assign(globalThis, { window, document: window.document, Element: window.Element })
const { PassportCover } = await import('../../components/passport/PassportCover.tsx')
const { buildCover } = await import('../../components/passport/pages.ts')
const { Pictures } = await import('../../components/passport/pictures.ts')

test('the cover the server sends is the cover the booklet draws', () => {
  const name = 'Róisín <b>O’Example</b>'
  const sent = new JSDOM(renderToStaticMarkup(createElement(PassportCover, { name }))).window.document
  const drawn = buildCover({ name, photo: null, since: null, number: '12345678' })
  const parts = (root) => ({
    words: ['.pb-issuer', '.pb-title', '.pb-who'].map((part) => root.querySelector(part).innerHTML),
    box: root.querySelector('svg').getAttribute('viewBox'),
    layers: [...root.querySelectorAll('svg > g')].map((layer) => [layer.getAttribute('class') || '', (layer.getAttribute('transform') ?? '').replace('translate(0 0)', '')]),
    circles: [...root.querySelectorAll('circle')].map((circle) => [circle.getAttribute('r'), circle.getAttribute('stroke-width')]),
    lines: [...root.querySelectorAll('line')].map((line) => ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width', 'stroke-linecap'].map((key) => line.getAttribute(key))),
    rings: root.querySelector('path').getAttribute('d'),
  })
  assert.deepEqual(parts(sent), parts(drawn))
  assert.equal(sent.querySelector('.pb-shape').getAttribute('aria-hidden'), 'true', 'the booklet’s own cover is the one that is read and pressed')
})

test('a stamp is drawn once the lettering is there, never before', async () => {
  const drawn = []
  let arrive
  const lettering = new Promise((resolve) => { arrive = resolve })
  // A canvas that draws nothing: the drawing then ends at once, which is all this asks about.
  window.HTMLCanvasElement.prototype.getContext = () => { drawn.push('asked'); return null }
  const pictures = new Pictures({ sans: 'sans', slab: 'slab' }, lettering, () => {})
  const stamp = { key: 'venue:1', planned: false, name: 'Hall', shows: [{ printed: '2026-01-02' }], spec: {} }
  let ready = false
  const waiting = pictures.ready(stamp).then(() => { ready = true })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual([ready, drawn.length], [false, 0])
  arrive()
  await waiting
  assert.ok(drawn.length > 0)
  pictures.destroy()
})
