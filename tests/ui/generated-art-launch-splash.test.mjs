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
  // The box sits at the logo's centre; the flight starts at the viewport's centre and ends at no offset, scaled to the logo.
  const f = splash.planFlight({ width: 400, height: 800 }, { left: 20, top: 10, width: 30, height: 30 }, 120)
  assert.deepEqual(f, { x: 35, y: 25, dx: 165, dy: 375, scale: 0.25 })
  assert.match(splash.LAUNCH_SPLASH_MEASURE_SCRIPT, /--launch-x/, 'the box is placed at the logo, not offset from the screen centre')
})
