// The fullscreen poster viewer's zoom maths: pinch, double-tap, wheel, pan limits, and the downloaded file's name.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const z = await import('../../lib/poster-zoom.ts')
const box = { width: 400, height: 800 }
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message}: ${a} vs ${b}`)

test('a double tap zooms in at the tapped spot, and a second one fits again', () => {
  const point = { x: 100, y: -200 }
  const zoomed = z.toggleZoom(z.FIT, point, box)
  assert.equal(zoomed.scale, z.DOUBLE_TAP_SCALE)
  // The spot under the finger stays where it was: screen = pan + scale * original.
  near(zoomed.x + zoomed.scale * point.x, point.x * 1, 'x')
  near(zoomed.y + zoomed.scale * point.y, point.y * 1, 'y')
  assert.deepEqual(z.toggleZoom(zoomed, point, box), z.FIT)
})

test('zoom stays between fit and five times, and a fitted poster never pans', () => {
  assert.equal(z.zoomAround(z.FIT, 99, { x: 0, y: 0 }, box).scale, z.MAX_SCALE)
  assert.deepEqual(z.zoomAround(z.FIT, 0.2, { x: 0, y: 0 }, box), z.FIT)
  assert.deepEqual(z.panView(z.FIT, 50, 50, box), z.FIT)
})

test('a zoomed poster pans only as far as its own edge', () => {
  const view = { scale: 2, x: 0, y: 0 }
  assert.deepEqual(z.panView(view, 9999, -9999, box), { scale: 2, x: 200, y: -400 })
  assert.deepEqual(z.panView(view, 30, 20, box), { scale: 2, x: 30, y: 20 })
})

test('a pinch scales by how far the fingers moved and follows their midpoint', () => {
  const start = z.FIT
  const wider = z.pinchView(start, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 250, box)
  assert.equal(wider.scale, 2.5)
  assert.equal(z.pinchView(start, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 5000, box).scale, z.MAX_SCALE)
  assert.deepEqual(z.pinchView(wider, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 10, box), z.FIT, 'pinching back in reaches the fit and stops')
  assert.deepEqual(z.pinchView(start, { x: 0, y: 0 }, 0, { x: 0, y: 0 }, 50, box), z.FIT, 'no gap to measure from changes nothing')
})

test('the wheel zooms smoothly and a notch the other way undoes it', () => {
  const up = z.wheelZoom(z.FIT, -100, { x: 0, y: 0 }, box)
  assert.ok(up.scale > 1)
  near(z.wheelZoom(up, 100, { x: 0, y: 0 }, box).scale, 1, 'back to fit')
})

test('the downloaded file is named for the show and keeps the image type', () => {
  assert.equal(z.posterFileName('Tiësto: Prismatic Tour!', 'https://x.example/p/abc.png?v=2'), 'tiesto-prismatic-tour-poster.png')
  assert.equal(z.posterFileName('Night', 'https://x.example/p/abc', 'image/webp'), 'night-poster.webp')
  assert.equal(z.posterFileName('???', 'https://x.example/p/abc'), 'show-poster.jpg')
})

test('the viewer is a labelled dialog with keyboard, close and download controls, and the show poster opens it', () => {
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  const viewer = source('components/PosterViewer.tsx')
  for (const label of ['Zoom in', 'Zoom out', 'Fit to screen', 'Download poster']) assert.match(viewer, new RegExp(label))
  assert.match(viewer, /touch-none/)
  assert.match(viewer, /passive: false/)
  assert.match(viewer, /safe-area-inset/)
  assert.match(source('components/ShowPoster.tsx'), /<PosterViewer /)
  assert.match(source('components/CostsComponents.tsx'), /<PosterViewer /)
  assert.match(source('components/ReleaseCard.tsx'), /<PosterViewer [^>]*kind="cover"/)
})
