// FT-0211 generated artwork and FT-0273 launch animation: the pure rules only (the visuals are checked on a device and in the evidence folder).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const art = await import('../../lib/artwork/generated-show-art.ts')
const splash = await import('../../lib/launch-splash/launch-splash.ts')

test('the placeholder gets one of eight named gradients, the same each time, and keeps its text short', () => {
  const a = art.generatedShowArt({ id: 'show-1', title: 'A Very Long Festival Title That Must Wrap Across Lines', venue: 'Somewhere', city: 'Boston' })
  assert.deepEqual(a, art.generatedShowArt({ id: 'show-1', title: 'A Very Long Festival Title That Must Wrap Across Lines', venue: 'Somewhere', city: 'Boston' }))
  assert.ok(a.titleLines.length <= 3)
  assert.ok(a.titleLines.every((line) => line.length <= art.ART_TITLE_CHARS + 1))
  assert.equal(art.ART_GRADIENTS.length, 8)
  assert.ok(art.ART_GRADIENTS.includes(a.gradient))
  const names = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((id) => art.generatedShowArt({ id, title: 'T' }).gradient.name))
  assert.ok(names.size > 3, 'shows spread over the gradients')
})

test('the screen reader label says there is no poster', () => {
  assert.match(art.generatedArtLabel('Show'), /No poster available/)
  assert.match(art.generatedArtLabel('  '), /No poster available/)
})

test('the launch animation settles to a flight, or fades when it cannot fly', () => {
  assert.equal(splash.settleLaunchSplash({ state: 'armed', measured: true, coverUp: false }), 'flying')
  assert.equal(splash.settleLaunchSplash({ state: 'armed', measured: false, coverUp: false }), 'fading')
  assert.equal(splash.settleLaunchSplash({ state: 'armed', measured: true, coverUp: true }), 'fading')
  assert.equal(splash.settleLaunchSplash({ state: null, measured: true, coverUp: false }), null)
  // The flight starts where the native image draws the mark and ends on the logo's centre, scaled to the logo.
  const f = splash.planFlight({ x: 200, y: 400 }, { left: 20, top: 10, width: 30, height: 30 }, 120)
  assert.deepEqual(f, { dx: -165, dy: -375, scale: 0.25 })
  assert.match(splash.LAUNCH_SPLASH_GATE_SCRIPT, /--launch-sy/, 'the start is set before the first paint')
  // iPhone 15 Pro, installed, default status bar (59 pt): the viewport is 393 x 793, the screen 393 x 852; the image centres the mark at y 426 of the screen, 367 of the viewport.
  const phone = { innerWidth: 393, innerHeight: 793, screenWidth: 393, screenHeight: 852, iosStandalone: true }
  assert.deepEqual(splash.nativeMarkCentre(phone), { x: 196.5, y: 367 })
  assert.deepEqual(splash.nativeMarkCentre({ ...phone, innerHeight: 852 }), { x: 196.5, y: 426 }, 'a viewport that fills the screen centres on the screen')
  assert.deepEqual(splash.nativeMarkCentre({ ...phone, iosStandalone: false }), { x: 196.5, y: 396.5 }, 'anything but an installed iOS app uses the viewport centre')
  assert.deepEqual(splash.nativeMarkCentre({ ...phone, innerHeight: 400 }), { x: 196.5, y: 200 }, 'an implausible answer falls back to the viewport centre')
})
