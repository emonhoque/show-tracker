// Recap artwork palettes by period (B-119, correcting DEC-258 and DEC-259 as clarified by DEC-401). All time follows
// the member's theme exactly as MAINT-14 approved it; an annual Recap has a year-specific identity that neither the
// theme nor light and dark appearance changes. Covers the palette selection, the three styles' drawing, and the export
// dialog's preview, thumbnails, download and share across theme, appearance and period changes. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  '@/components/PressLink': `import { createElement } from ${reactUrl}
    export default function Link({ href, children }) { return createElement('a', { href: String(href) }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  'next/navigation': `export function usePathname() { return '/profile/recap' }`,
  // The member's theme and appearance, switched by the dialog test.
  '@/components/ThemeProvider': `export function useTheme() { return globalThis.recapPaletteTest.theme }`,
  // The dialog's drawing is replaced so the colours it passes can be read; the real renderer is loaded by URL below.
  '@/lib/artwork/recap/create': `
    export const EMPTY_ASSETS = { flyers: [], failed: 0, stopped: false }
    export const loadRecapAssets = (...args) => globalThis.recapPaletteTest.assets(...args)
    export const createRecapImage = (...args) => globalThis.recapPaletteTest.create(...args)
    export const drawRecapThumbnail = async (target, style, input, format, assets, colors) => {
      globalThis.recapPaletteTest.thumbnails.push({ style, year: input.year, colors })
    }`,
}
const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '/index.ts']) if (existsSync(fileURLToPath(url + extension))) return url + extension
  return url
}
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier, context)
  },
  load: (url, context, next) => (inRepo(url) && /[.]tsx?$/.test(url) ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

const load = (path) => import(new URL(path, root).href)
const { buildRecap, buildLifetimeRecap } = await load('lib/recap-stats.ts')
const { blobHostForStore, TRUSTED_BLOB_STORE_IDS } = await load('lib/blob-store.ts')
const { ARTWORK_FORMATS } = await load('lib/artwork/formats.ts')
const { themeRegistry, defaultThemeId } = await load('lib/theme-registry.ts')
const { RECAP_COLORS, ANNUAL_RECAP_COLORS, ANNUAL_CYCLE_START, annualRecapColors, recapColorsFor, recapPaletteKey } = await load('lib/artwork/recap/colors.ts')
const { recapArtworkInput } = await load('lib/artwork/recap/input.ts')
const { renderRecap } = await load('lib/artwork/recap/render.ts')

const THEMES = Object.keys(themeRegistry)
const STYLES = ['wall', 'numbers', 'lineup']

// ---- Colour helpers -------------------------------------------------------------------------------------------------

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const luminance = (hex) => {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}
const hue = (hex) => {
  const [r, g, b] = channels(hex)
  const max = Math.max(r, g, b)
  const range = max - Math.min(r, g, b)
  if (!range) return NaN
  const h = max === r ? ((g - b) / range) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return (h * 60 + 360) % 360
}
const hueDistance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
/** The colours that carry a year's identity in each style: Poster Wall's accent, the Numbers masthead, the Lineup ground. */
const signature = (colors) => [colors.wall.accent, colors.numbers.accent, colors.lineup.ground]

// ---- Synthetic Recaps -----------------------------------------------------------------------------------------------

const ME = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const NOW = new Date('2026-12-06T18:00:00Z')
const poster = (n) => `https://${blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])}/posters/synthetic-${n}.jpg`
const id = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const members = new Map([[ME, { display_name: 'Avery' }], [OTHER, { display_name: 'PRIVATE-FRIEND' }]])

function shows(count, yearOf) {
  return Array.from({ length: count }, (_, i) => ({
    id: id('2', i), title: `PRIVATE-TITLE ${i}`, venue: `Hall ${i % 3}`, city: 'Boston', venue_id: null, show_artists: [],
    date_time: new Date(Date.UTC(yearOf(i), i % 12, 1 + (i % 27), 23)).toISOString(), poster_url: poster(i),
    rsvps: [{ user_id: ME, name: null, status: 'going' }, { user_id: OTHER, name: null, status: 'going' }],
  }))
}
const lineupFor = (list) => list.flatMap((show, i) => ['Vela', `Act ${i % 7}`].map((billed_name, slot) => ({
  show_id: show.id, slot, billed_name, billing: 'Headliner', artist_id: null,
})))
function annual(when, count = 18) {
  const list = shows(count, () => when)
  return buildRecap({ year: when, viewerId: ME, now: NOW, shows: list, lineup: lineupFor(list), artists: new Map(), venues: new Map(), members })
}
function lifetime() {
  const list = shows(30, (i) => 2023 + (i % 4))
  return buildLifetimeRecap({ viewerId: ME, now: NOW, shows: list, lineup: lineupFor(list), artists: new Map(), venues: new Map(), members })
}
const inputFor = (recap) => recapArtworkInput(recap, { displayName: 'Avery', includeName: true, now: NOW })
const SHAPES = [[1080, 1350], [1200, 1800], [1920, 1080], [1400, 1400]]
const flyersOf = (input) => input.flyers.slice(0, 12).map((flyer, i) => ({ image: { index: i }, width: SHAPES[i % 4][0], height: SHAPES[i % 4][1], shows: flyer.shows, year: flyer.year }))
function draw(input, style, formatId, colors) {
  const surface = recorder()
  renderRecap(surface.pen, style, input, formatId, { flyers: flyersOf(input) }, colors)
  return surface.log
}
const withoutColor = (log) => log.map((entry) => (entry[0] === 'image' ? entry : entry.slice(0, -1)))

// ---- All time: the MAINT-14 theme palettes, unchanged ---------------------------------------------------------------

// The 15 palettes the owner approved (DEC-259), as specified in MAINT-14-IMPLEMENTATION.md §9.3.
const APPROVED_THEME_PALETTES = {
  monochrome: ['0f0f0f f2f0ea 0f0f0f', 'newsprint f2f0ea 383838 050505 55534f cfccc4', 'silver 101010 cfccc4 ffffff 989690 101010'],
  blacklight: ['000000 22d3ee 001a20', 'uv-black 06070a eafcff 22d3ee 9fb0b8 0a566c', 'ultraviolet 16052e 22d3ee ffffff f0abfc 04161c'],
  lemonade: ['14260a e4f15c 14260a', 'lemon-cream fbf7d6 1a240f 346503 53583c c4ee55', 'zest f4e867 274d02 14200a 6a4300 fbf7d6'],
  crimson: ['19191a ff5c60 1a0002', 'press-red faf7f5 19191a a6000b 5e5757 fd8c7f', 'full-red 8b0007 ffcdc4 ffffff ffb3a7 5c0004'],
  prism: ['14123a a5b4fc 171445', 'indigo-day eef1f7 0f1222 4f46e5 424760 f9a8d4', 'indigo-glass 3b2fb4 bae6fd ffffff fbcfe8 2a1f80'],
}
const hex = (values) => values.split(' ').map((value) => `#${value}`)

test('All time: each of the five themes keeps its approved palette, and only the theme selects it', () => {
  assert.deepEqual(Object.keys(RECAP_COLORS).sort(), [...THEMES].sort())
  assert.deepEqual(Object.keys(APPROVED_THEME_PALETTES).sort(), [...THEMES].sort())
  for (const theme of THEMES) {
    const [wall, numbers, lineup] = APPROVED_THEME_PALETTES[theme]
    const [ground, accent, onAccent] = hex(wall)
    const [numbersId, ...numbersValues] = numbers.split(' ')
    const [paper, ink, numbersAccent, muted, onBand] = hex(numbersValues.join(' '))
    const [lineupId, ...lineupValues] = lineup.split(' ')
    const [lineupGround, hi, lo, alt, on] = hex(lineupValues.join(' '))
    assert.deepEqual(RECAP_COLORS[theme], {
      wall: { ground, accent, onAccent },
      numbers: { id: numbersId, paper, ink, accent: numbersAccent, muted, onBand },
      lineup: { id: lineupId, ground: lineupGround, hi, lo, alt, on },
    }, `${theme} is the approved palette`)
    // The selector returns the theme's own palette object for All time, and nothing else decides it.
    assert.equal(recapColorsFor('all', theme), RECAP_COLORS[theme])
    assert.equal(recapPaletteKey('all', theme), `theme:${theme}`)
  }
  assert.equal(new Set(THEMES.map((theme) => recapPaletteKey('all', theme))).size, THEMES.length)
  // Appearance is not an input at all: the selector takes the period and the theme only.
  assert.equal(recapColorsFor.length, 2)
  assert.equal(recapPaletteKey.length, 2)

  // Drawing All time with the selector is exactly drawing it with the theme palette, as before this change.
  const input = inputFor(lifetime())
  assert.equal(input.year, 'all')
  for (const theme of THEMES) {
    for (const style of STYLES) {
      for (const format of ARTWORK_FORMATS) {
        assert.deepEqual(draw(input, style, format.id, recapColorsFor('all', theme)), draw(input, style, format.id, RECAP_COLORS[theme]), `${theme} ${style} ${format.id}`)
      }
    }
  }
  // Without a member's theme, All time draws in the default theme's palette (the previous default).
  for (const style of STYLES) assert.deepEqual(draw(input, style, 'portrait'), draw(input, style, 'portrait', RECAP_COLORS[defaultThemeId]))
})

// ---- Annual: year-specific identities -------------------------------------------------------------------------------

test('Annual: the palette is the year\'s own, whatever the theme or appearance', () => {
  for (let year = 2015; year <= 2040; year++) {
    const own = annualRecapColors(year)
    for (const theme of THEMES) {
      assert.equal(recapColorsFor(year, theme), own, `${year} under ${theme}`)
      assert.equal(recapPaletteKey(year, theme), `year:${year}`)
    }
  }
  // Every theme draws the same annual artwork, colours included, in all three styles and sizes.
  const input = inputFor(annual(2025))
  for (const style of STYLES) {
    for (const format of ARTWORK_FORMATS) {
      const reference = draw(input, style, format.id, recapColorsFor(2025, defaultThemeId))
      for (const theme of THEMES) assert.deepEqual(draw(input, style, format.id, recapColorsFor(2025, theme)), reference, `${theme} ${style} ${format.id}`)
      // A caller that passes no colours (as before the member's theme is known) gets the same year's colours.
      assert.deepEqual(draw(input, style, format.id), reference, `default ${style} ${format.id}`)
    }
  }
  // An annual palette is never one of the theme palettes.
  const themePalettes = new Set(Object.values(RECAP_COLORS))
  for (const palette of ANNUAL_RECAP_COLORS) assert.ok(!themePalettes.has(palette))
})

test('Annual: identities are distinct, recognisable across the three styles, readable, and follow the owner\'s direction', () => {
  assert.equal(ANNUAL_RECAP_COLORS.length, 8)
  assert.equal(new Set(ANNUAL_RECAP_COLORS.map((palette) => palette.id)).size, 8)
  for (const [i, role] of ['wall accent', 'numbers accent', 'lineup ground'].entries()) {
    assert.equal(new Set(ANNUAL_RECAP_COLORS.map((palette) => signature(palette)[i])).size, 8, `${role} differs for every identity`)
  }
  for (const palette of ANNUAL_RECAP_COLORS) {
    // The same hue leads every style, so a year reads as one identity on any of its three pictures.
    const hues = signature(palette).map(hue)
    for (const a of hues) for (const b of hues) assert.ok(hueDistance(a, b) <= 20, `${palette.id} keeps one hue across styles (${hues.map(Math.round)})`)
    // The same text pairings as the theme palettes (tests/recap/recap-artwork.test.mjs), with a 5:1 floor.
    const { wall, numbers, lineup } = palette
    const pairs = [
      ['wall white on ground', '#ffffff', wall.ground], ['wall accent on ground', wall.accent, wall.ground], ['wall onAccent on accent', wall.onAccent, wall.accent],
      ['numbers ink on paper', numbers.ink, numbers.paper], ['numbers accent on paper', numbers.accent, numbers.paper],
      ['numbers muted on paper', numbers.muted, numbers.paper], ['numbers paper on accent', numbers.paper, numbers.accent],
      ['numbers paper on ink', numbers.paper, numbers.ink], ['numbers onBand on ink', numbers.onBand, numbers.ink],
      ['lineup lo on ground', lineup.lo, lineup.ground], ['lineup hi on ground', lineup.hi, lineup.ground],
      ['lineup alt on ground', lineup.alt, lineup.ground], ['lineup on on hi', lineup.on, lineup.hi],
    ]
    for (const [label, a, b] of pairs) assert.ok(contrast(a, b) >= 5, `${palette.id} ${label}: ${contrast(a, b).toFixed(2)}:1`)
    // Poster Wall sets white type straight on its ground, which is therefore dark for every year.
    assert.ok(luminance(wall.ground) < 0.1, `${palette.id} wall ground is dark`)
  }
  // Neighbouring years never look alike: different identities, with their signature hues well apart.
  for (let year = 1990; year <= 2060; year++) {
    const [a, b] = [annualRecapColors(year), annualRecapColors(year + 1)]
    assert.notEqual(a.id, b.id, `${year} and ${year + 1}`)
    signature(a).forEach((color, i) => assert.ok(hueDistance(hue(color), hue(signature(b)[i])) >= 40, `${year}/${year + 1} role ${i}`))
  }
  // The owner's direction: 2026 is red and 2025 yellow.
  assert.equal(annualRecapColors(2026).id, 'signal-red')
  for (const color of signature(annualRecapColors(2026))) assert.ok(hueDistance(hue(color), 0) <= 15, `2026 red: ${color}`)
  assert.equal(annualRecapColors(2025).id, 'marigold')
  for (const color of signature(annualRecapColors(2025))) assert.ok(hue(color) >= 40 && hue(color) <= 60, `2025 yellow: ${color}`)
})

test('Annual: assignment is stable and deterministic for past, current and future years', () => {
  // The fixed mapping. A new calendar year adds a year; it never moves one.
  const expected = { 2019: 'cobalt', 2020: 'tangerine', 2021: 'lagoon', 2022: 'fuchsia', 2023: 'emerald', 2024: 'violet', 2025: 'marigold', 2026: 'signal-red' }
  assert.equal(ANNUAL_CYCLE_START, 2019)
  for (const [year, identity] of Object.entries(expected)) assert.equal(annualRecapColors(Number(year)).id, identity, year)
  // Future years continue the cycle; years before the start run it backwards.
  for (let year = 1900; year <= 2200; year++) {
    const palette = annualRecapColors(year)
    assert.ok(palette && ANNUAL_RECAP_COLORS.includes(palette), `${year} resolves`)
    assert.equal(palette, annualRecapColors(year + 8), `${year} repeats after eight years`)
    assert.equal(annualRecapColors(year), palette, `${year} is deterministic`)
  }
  assert.equal(annualRecapColors(2027).id, 'cobalt')
  assert.equal(annualRecapColors(2018).id, 'signal-red')
  assert.equal(annualRecapColors(1900).id, 'tangerine')
  // The renderer prints the year it is given in that year's colours, including a future year.
  const input = { ...inputFor(annual(2026)), year: 2027 }
  for (const style of STYLES) assert.deepEqual(draw(input, style, 'square'), draw(input, style, 'square', annualRecapColors(2027)))
})

test('Annual: all three styles paint the year\'s colours on the unchanged layouts', () => {
  for (const year of [2023, 2024, 2025, 2026]) {
    const input = inputFor(annual(year))
    const colors = recapColorsFor(year, 'crimson')
    for (const format of ARTWORK_FORMATS) {
      const logs = Object.fromEntries(STYLES.map((style) => [style, draw(input, style, format.id, colors)]))
      // The first fill is each style's ground.
      assert.deepEqual(logs.wall[0].slice(-1), [colors.wall.ground])
      assert.deepEqual(logs.numbers[0].slice(-1), [colors.numbers.paper])
      assert.deepEqual(logs.lineup[0].slice(-1), [colors.lineup.ground])
      const used = (style) => new Set(logs[style].map((entry) => entry.at(-1)))
      assert.ok(used('wall').has(colors.wall.accent) && used('wall').has(colors.wall.onAccent), `${year} wall ${format.id}`)
      for (const role of ['ink', 'accent', 'muted', 'onBand']) assert.ok(used('numbers').has(colors.numbers[role]), `${year} numbers ${role} ${format.id}`)
      for (const role of ['hi', 'lo', 'alt', 'on']) assert.ok(used('lineup').has(colors.lineup[role]), `${year} lineup ${role} ${format.id}`)
      // Positions, sizes and text are exactly those drawn with a theme palette: only colours differ.
      for (const style of STYLES) assert.deepEqual(withoutColor(logs[style]), withoutColor(draw(input, style, format.id, RECAP_COLORS.monochrome)), `${year} ${style} ${format.id} layout`)
    }
  }
})

// ---- The export dialog ----------------------------------------------------------------------------------------------

test('dialog: preview, thumbnails, download and share use the period\'s palette across theme, appearance and period changes', async (t) => {
  const { dom, window, restore } = installDom({ extraGlobals: { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } } })
  const nav = { userAgent: 'Desktop' }
  for (const [key, value] of Object.entries({
    navigator: nav, CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLInputElement: window.HTMLInputElement,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })) Object.defineProperty(globalThis, key, { value, configurable: true })

  const pending = []
  const state = {
    theme: { preferences: { theme_id: 'crimson', appearance_mode: 'light' }, theme: 'light' },
    thumbnails: [],
    assets: async (list) => ({ flyers: list.map(() => ({})), failed: 0, stopped: false }),
    create: (style, input, format, assets, colors) => new Promise((resolve, reject) => {
      const blob = new Blob([`${input.year}|${style}|${format}|${colors.wall.ground}|${colors.numbers.paper}|${colors.lineup.ground}`])
      pending.push({ style, format, year: input.year, colors, blob, resolve: () => resolve(blob), reject })
    }),
  }
  globalThis.recapPaletteTest = state
  const downloaded = []
  t.mock.method(URL, 'createObjectURL', (blob) => { downloaded.push(blob); return `blob:${Math.random()}` })
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const saved = []
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { saved.push({ name: this.download, blob: downloaded.at(-1) }) })
  const realSetTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...rest) => {
    const timer = realSetTimeout(callback, delay, ...rest)
    if (delay >= 30_000) timer.unref?.()
    return timer
  })
  t.mock.method(console, 'error', () => {})
  const { createRoot } = await import('react-dom/client')
  const { RecapArtworkDialog } = await load('components/recap/RecapArtworkDialog.tsx')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.recapPaletteTest
    restore()
  })

  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  const show = async (recap) => { await act(() => reactRoot.render(createElement(RecapArtworkDialog, { open: true, onOpenChange() {}, recap, displayName: 'Avery' }))); await settle() }
  const reopen = async (recap) => { pending.length = 0; await act(() => reactRoot.render(null)); await show(recap) }
  const finish = async () => { await act(async () => pending.at(-1).resolve()); await settle() }
  const button = (label) => [...document.querySelectorAll('button')].find((item) => item.textContent === label)
  const radio = (value) => document.querySelector(`input[type=radio][value="${value}"]`)
  const click = async (element) => { await act(async () => element.click()); await settle() }
  const setTheme = async (theme_id, appearance_mode, recap) => {
    state.theme = { preferences: { theme_id, appearance_mode }, theme: appearance_mode === 'dark' ? 'dark' : 'light' }
    await show(recap)
  }
  /** Every thumbnail drawn since `from` used `colors`, and each style was drawn. */
  const thumbnailsUse = (from, colors, year) => {
    const drawn = state.thumbnails.slice(from)
    assert.deepEqual(drawn.map((item) => item.style).sort(), [...STYLES].sort())
    for (const item of drawn) assert.equal(item.colors, colors, `${item.style} thumbnail colours`)
    for (const item of drawn) assert.equal(item.year, year)
  }

  // Annual 2025 under Crimson, light: the preview and the thumbnails use 2025's colours.
  const y2025 = annual(2025)
  const y2026 = annual(2026)
  const all = lifetime()
  let mark = state.thumbnails.length
  await reopen(y2025)
  assert.equal(pending.at(-1).colors, annualRecapColors(2025))
  await finish()
  thumbnailsUse(mark, annualRecapColors(2025), 2025)
  assert.equal(button('Download').disabled, false)

  // Another theme and dark appearance redraw nothing and keep the finished preview valid: the colours cannot change.
  const calls = pending.length
  mark = state.thumbnails.length
  for (const [theme, appearance] of [['prism', 'dark'], ['lemonade', 'system'], ['blacklight', 'light'], ['monochrome', 'dark']]) {
    await setTheme(theme, appearance, y2025)
    assert.equal(pending.length, calls, `no redraw under ${theme} ${appearance}`)
    assert.equal(button('Download').disabled, false)
  }
  assert.equal(state.thumbnails.length, mark, 'no thumbnail redraw on a theme or appearance change')

  // Download saves the very PNG the preview shows, made with 2025's colours.
  await click(button('Download'))
  assert.equal(saved.at(-1).name, 'recap-2025-poster-wall-portrait.png')
  assert.equal(saved.at(-1).blob, pending.at(-1).blob)
  assert.equal(pending.at(-1).colors, annualRecapColors(2025))

  // Every style of the year uses the same colours.
  for (const style of ['numbers', 'lineup', 'wall']) {
    await click(radio(style))
    assert.equal(pending.at(-1).colors, annualRecapColors(2025), style)
    await finish()
  }

  // The period changes while the dialog is open: 2026 starts afresh in its own colours; a late 2025 picture cannot
  // stand in for it.
  await click(radio('lineup'))
  const late = pending.at(-1)
  mark = state.thumbnails.length
  await show(y2026)
  assert.equal(pending.at(-1).year, 2026)
  assert.equal(pending.at(-1).colors, annualRecapColors(2026))
  assert.equal(radio('wall').checked, true, 'choices start again for the new period')
  await act(async () => late.resolve())
  await settle()
  assert.equal(button('Download').disabled, true, 'the 2025 picture is not offered for 2026')
  await finish()
  thumbnailsUse(mark, annualRecapColors(2026), 2026)
  await click(button('Download'))
  assert.equal(saved.at(-1).name, 'recap-2026-poster-wall-portrait.png')
  assert.equal(saved.at(-1).blob, pending.at(-1).blob)
  assert.notDeepEqual(annualRecapColors(2026), annualRecapColors(2025))

  // All time, in the member's current theme (Monochrome, from the last change above).
  mark = state.thumbnails.length
  await show(all)
  assert.equal(pending.at(-1).year, 'all')
  assert.equal(pending.at(-1).colors, RECAP_COLORS.monochrome)
  await finish()
  thumbnailsUse(mark, RECAP_COLORS.monochrome, 'all')

  // All time follows each of the five themes, and only the theme: appearance alone redraws nothing.
  for (const theme of THEMES.filter((name) => name !== 'monochrome').concat('monochrome')) {
    mark = state.thumbnails.length
    await setTheme(theme, 'light', all)
    assert.equal(pending.at(-1).colors, RECAP_COLORS[theme], theme)
    assert.equal(button('Download').disabled, true, `${theme}: the previous theme's picture is not offered`)
    await finish()
    thumbnailsUse(mark, RECAP_COLORS[theme], 'all')
    const before = pending.length
    await setTheme(theme, 'dark', all)
    assert.equal(pending.length, before, `${theme} dark redraws nothing`)
    assert.equal(button('Download').disabled, false)
  }
  await click(button('Download'))
  assert.equal(saved.at(-1).name, 'recap-all-time-poster-wall-portrait.png')
  assert.equal(saved.at(-1).blob, pending.at(-1).blob)

  // Back to an annual Recap: the year's colours again, not the theme's.
  await show(y2025)
  assert.equal(pending.at(-1).colors, annualRecapColors(2025))
  await finish()

  // Phone: the shared file is the preview's PNG, in the year's colours.
  const shared = []
  Object.assign(nav, { userAgent: 'iPhone', canShare: () => true, share: async ({ files }) => { shared.push(files[0]) } })
  await setTheme('prism', 'dark', y2026)
  await reopen(y2026)
  assert.equal(pending.at(-1).colors, annualRecapColors(2026))
  await finish()
  await click(button('Share'))
  assert.equal(shared.length, 1)
  assert.equal(await shared[0].text(), await pending.at(-1).blob.text())
  assert.match(await shared[0].text(), new RegExp(`^2026\\|wall\\|portrait\\|${annualRecapColors(2026).wall.ground}`))
})
