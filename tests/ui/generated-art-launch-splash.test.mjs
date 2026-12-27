// FT-0211 generated artwork and FT-0273 launch animation: the pure rules only (the visuals are checked on a device and in the evidence folder).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const art = await import('../../lib/artwork/generated-show-art.ts')
const splash = await import('../../lib/launch-splash/launch-splash.ts')

test('the placeholder gets one of eight named gradients, the same each time, and keeps its text short', () => {
  const a = art.generatedShowArt({ id: 'show-1', title: 'A Very Long Festival Title That Must Wrap Across Lines', venue: 'Somewhere', city: 'Boston' })
  assert.deepEqual(a, art.generatedShowArt({ id: 'show-1', title: 'A Very Long Festival Title That Must Wrap Across Lines', venue: 'Somewhere', city: 'Boston' }))
  assert.equal(art.ART_GRADIENTS.length, 8)
  assert.ok(art.ART_GRADIENTS.includes(a.gradient))
  const names = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((id) => art.generatedShowArt({ id, title: 'T' }).gradient.name))
  assert.ok(names.size > 3, 'shows spread over the gradients')
})

test('the placeholder title is as large as it fits in four lines, never splits a short word and never leaves the drawing', () => {
  assert.deepEqual(art.artTitle('Koi'), { size: 24, lines: ['Koi'] })
  assert.deepEqual(art.artTitle('Hollow Coast: Slow Tide Tour').lines, ['Hollow', 'Coast:', 'Slow Tide', 'Tour'])
  // A long title keeps the part before its colon; the full title is always beside the picture.
  assert.deepEqual(art.artTitle('The Extraordinary Gentlewomen: An Evening of Songs About Leaving Home').lines.join(' '), 'The Extraordinary Gentlewomen')
  assert.equal(art.artTitle('A title with no colon that runs on and on for far longer than a small picture could ever hold in four lines').lines.at(-1).at(-1), '…')
  for (const title of ['', '  ', ': Afterbloom and a very long remainder that goes on for a while', 'Antidisestablishmentarianismophonicsoundsystem', '東京事変 ライブツアー 二〇二六 最終公演', 'Ø', 'A B C D E F G H I J K L M N O P Q R S T U V W']) {
    const { size, lines } = art.artTitle(title)
    assert.ok(lines.length <= art.ART_TITLE_LINES && size >= 9 && size <= 24, title)
    assert.ok(lines.every((line) => line && art.letterWidth(line) * size <= 104 + size), title)
  }
})

test('the small placeholder is the drawing’s own compact layout: the same gradients, mark and place', async () => {
  const { TALLY_DARK_GROUND, tallyMarkLines } = await import('../../lib/brand/tally.ts')
  const css = readFileSync(new URL('../../components/artwork/generated-show-art.css', import.meta.url), 'utf8')
  // What the large drawing does with the mark in a small box, and where it places it.
  assert.match(css, /\.generated-art-mark \{ transform: translate\(60px, 80px\) scale\(2\.6\) translate\(-20\.6px, -18\.4px\); \}/)
  for (const gradient of art.ART_GRADIENTS) {
    const key = art.artGradientKey(gradient)
    const picture = new RegExp(`\\[data-small='${key}'\\] \\{ background-image: url\\("data:image/svg\\+xml,([^"]+)"\\)`).exec(css)?.[1]
    assert.ok(picture, `${key} has a picture`)
    assert.equal(decodeURIComponent(picture).replaceAll("'", '"'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 160">'
      + `<linearGradient id="g" gradientTransform="rotate(60 .5 .5)"><stop stop-color="${gradient.from}"/><stop offset="1" stop-color="${gradient.to}"/></linearGradient>`
      + '<rect width="120" height="160" fill="url(#g)"/><g transform="translate(60 80)scale(2.6)translate(-20.6 -18.4)translate(7.6 5.4)scale(.26)">'
      + `${tallyMarkLines(TALLY_DARK_GROUND)}</g></svg>`)
  }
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
