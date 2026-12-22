// The story's colours (DEC-795, correcting RP-1): the story plays in the colours of its period's downloadable artwork. A year keeps its
// own whatever the member's theme, and All time follows the theme. Every value comes from the approved artwork palettes, and white,
// muted and accent text read on the light at its full strength. The player and the page are covered in recap.test.mjs and
// tests/ui/route-recap.test.mjs.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = new URL('../../', import.meta.url)
const withExtension = (url) => ['.ts', '.tsx'].map((extension) => url + extension).find((file) => existsSync(fileURLToPath(file))) ?? url
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier, context)
  },
})

const { storyColors } = await import(new URL('components/recap/stories/storyColors.ts', root).href)
const { ANNUAL_CYCLE_START, ANNUAL_RECAP_COLORS, recapColorsFor } = await import(new URL('lib/artwork/recap/colors.ts', root).href)
const { themeRegistry } = await import(new URL('lib/theme-registry.ts', root).href)
const css = readFileSync(new URL('components/recap/stories/story.css', root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

const THEMES = Object.keys(themeRegistry)
const YEARS = ANNUAL_RECAP_COLORS.map((_, index) => ANNUAL_CYCLE_START + index)
const colorsOf = (period, theme = 'monochrome') => {
  const { '--story-ink': ink, '--story-hue': hue, '--story-light': light, '--story-accent': accent } = storyColors(period, theme)
  return { ink, hue, light, accent }
}
/** Every palette a member can meet: the eight years and the five themes of All time. */
const EVERY = [...YEARS.map((year) => [year, 'monochrome']), ...THEMES.map((theme) => ['all', theme])]
  .map(([period, theme]) => ({ name: period === 'all' ? `All time, ${theme}` : String(period), artwork: recapColorsFor(period, theme), ...colorsOf(period, theme) }))

// ---- Colour helpers -------------------------------------------------------------------------------------------------

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (rgb) => rgb.map((value) => value / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}
const whiteOver = (rgb, alpha) => rgb.map((value) => 255 * alpha + value * (1 - alpha))
const hueOf = (hex) => {
  const [r, g, b] = channels(hex)
  const max = Math.max(r, g, b)
  const range = max - Math.min(r, g, b)
  const h = max === r ? ((g - b) / range) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return (h * 60 + 360) % 360
}
const hueDistance = (a, b) => Math.min(Math.abs(hueOf(a) - hueOf(b)), 360 - Math.abs(hueOf(a) - hueOf(b)))

// ---- Which colours ---------------------------------------------------------------------------------------------------

test('a year: the ground and signature colour of its Poster Wall and the two colours of its Lineup poster, in every theme', () => {
  for (const year of YEARS) {
    const { wall, lineup } = recapColorsFor(year, 'monochrome')
    const colors = colorsOf(year)
    assert.deepEqual([colors.ink, colors.hue], [wall.ground, wall.accent], `${year}`)
    assert.deepEqual([colors.light, colors.accent].sort(), [lineup.ground, lineup.alt].sort(), `${year}`)
    for (const theme of THEMES) assert.deepEqual(colorsOf(year, theme), colors, `${year} does not follow ${theme}`)
    assert.deepEqual(colorsOf(year + YEARS.length), colors, 'the identities repeat with the artwork')
  }
  // As the owner directed for the artwork: 2025 is yellow and 2026 red.
  assert.deepEqual(colorsOf(2025), { ink: '#1d1500', hue: '#fecf00', light: '#874300', accent: '#ffd11e' })
  assert.deepEqual(colorsOf(2026), { ink: '#270d0a', hue: '#ff5c53', light: '#94000c', accent: '#ffa89e' })
})

test('neighbouring years are told apart at a glance, by their light and by their accent', () => {
  for (const [index, year] of YEARS.entries()) {
    const next = YEARS[(index + 1) % YEARS.length]
    for (const part of ['light', 'accent']) {
      const apart = hueDistance(colorsOf(year)[part], colorsOf(next)[part])
      assert.ok(apart >= 30, `${year} and ${next}: ${part} is ${apart.toFixed(0)} degrees apart`)
    }
  }
  assert.equal(new Set(YEARS.map((year) => colorsOf(year).light)).size, YEARS.length)
})

test('All time follows the theme, in the colours of that theme\'s artwork', () => {
  for (const { name, artwork, ink, hue, light, accent } of EVERY.slice(YEARS.length)) {
    assert.deepEqual([ink, hue], [artwork.wall.ground, artwork.wall.accent], name)
    const approved = Object.values(artwork).flatMap((style) => Object.values(style))
    for (const color of [light, accent]) assert.ok(approved.includes(color), `${name}: ${color} is a colour of its artwork`)
  }
  assert.equal(new Set(THEMES.map((theme) => colorsOf('all', theme).light)).size, THEMES.length)
})

test('the light keeps the hue of the artwork it stands for', () => {
  for (const { name, hue, light, accent } of EVERY.filter((palette) => !palette.name.includes('monochrome'))) {
    assert.ok(hueDistance(light, hue) <= 30, `${name}: light ${light} beside ${hue}`)
    assert.ok(hueDistance(accent, hue) <= 30, `${name}: accent ${accent} beside ${hue}`)
  }
})

// ---- Readable ---------------------------------------------------------------------------------------------------------

test('white, muted and accent text read at 4.5:1 or better where the light is strongest and where there is none', () => {
  const muted = Number(css.match(/--story-muted: rgb\(255 255 255 \/ (0\.\d+)\);/)[1])
  // The chart sets the months not reached yet in fainter letters, away from the light.
  const future = muted * Number(css.match(/\[data-future\] \.story-bar-label \{\s*opacity: (0\.\d+);/)[1])
  for (const { name, ink, light, accent } of EVERY) {
    for (const [where, color] of [['on the light', light], ['on the ink', ink]]) {
      const ground = channels(color)
      const readings = { white: whiteOver(ground, 1), muted: whiteOver(ground, muted), accent: channels(accent) }
      for (const [text, value] of Object.entries(readings)) {
        const ratio = contrast(value, ground)
        assert.ok(ratio >= 4.5, `${name}: ${text} text ${where} is ${ratio.toFixed(2)}:1`)
      }
    }
    assert.ok(contrast(channels(ink), channels(accent)) >= 4.5, `${name}: the ink on an accent chip`)
    assert.ok(contrast(whiteOver(channels(ink), future), channels(ink)) >= 4.5, `${name}: a month not reached yet`)
  }
})

test('the stylesheet takes its colours from the player alone, and never lights a slide beyond that light', () => {
  const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]))
  assert.deepEqual([...used].filter((name) => !name.startsWith('--story-') && name !== '--i'), [], 'nothing from the application theme')
  for (const name of ['--story-ink', '--story-hue', '--story-light', '--story-accent']) {
    assert.ok(used.has(name), `${name} is used`)
    assert.doesNotMatch(css, new RegExp(`${name}:`), `${name} is the player's to set`)
  }
  const glows = [...css.matchAll(/--story-glow(?:-soft)?: ([^;]+);/g)].map((match) => match[1])
  assert.equal(glows.length, 4)
  for (const glow of glows) assert.match(glow, /^(?:var\(--story-light\)|color-mix\(in oklab, var\(--story-light\) \d\d%, transparent\))$/)
})
