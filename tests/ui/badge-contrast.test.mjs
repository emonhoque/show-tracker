// G-25 (Phase 9, WP-07/WP-08): every Badge variant that sits on a page surface keeps 4.5:1 text contrast in all five themes,
// both appearances and every page surface, including the selected surface a picker row highlights.
//
// Coverage, stated exactly: 5 themes x 2 appearances x 4 surfaces x 7 variants (neutral, outline, primary, success,
// warning, danger, info) = 280 combinations. The `overlay` variant is the one exception: it is a translucent chip laid over
// artwork, so its background is not a theme token and cannot be derived here.
//
// Nothing about a variant is restated in this file. The text colour, its foreground mix share, the background token and the
// tint opacity are all parsed from components/ui/badge.tsx, and each token is followed through app/globals.css to the
// palette entry the theme registry supplies. A change to any badge colour class, mix percentage, tint percentage or
// token alias therefore changes what is checked, and a class this parser does not understand fails the test rather
// than being skipped. A new variant that is not listed below fails too.
//
// Browser cross-check: this arithmetic is the sRGB model of what the browser paints (`color-mix(in srgb, ...)` for text,
// alpha compositing of `bg-x/N` over the surface). The private Phase 9 verification re-measured the same 280 combinations
// from Chromium's own computed colours and pixels; that measurement needs a browser, so it is not part of this suite.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { themeRegistry, resolvePalette } = await import('../../lib/theme-registry.ts')
const badgeSource = readFileSync(new URL('../../components/ui/badge.tsx', import.meta.url), 'utf8')
const globalsCss = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8')

const covered = ['neutral', 'outline', 'primary', 'success', 'warning', 'danger', 'info']
const excluded = ['overlay']
const surfaces = ['background', 'surface', 'raised', 'selected']
const appearances = ['light', 'dark']

const rgb = (hex) => { assert.match(hex, /^#[0-9a-f]{6}$/i, `palette value ${hex}`); return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) }
const linear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share)) // `share` of a, the rest of b

/** Variant name -> class string, read from the `variant: { ... }` block of badge.tsx. */
function variantClasses(source) {
  const block = source.match(/variant:\s*\{([\s\S]*?)\n\s{6}\},/)
  assert.ok(block, 'badge.tsx has a variant block')
  const out = {}
  for (const match of block[1].matchAll(/^\s*(\w+):\s*"([^"]*)"/gm)) out[match[1]] = match[2]
  return out
}

/** The palette key a CSS custom property resolves to, following `var(--a)` aliases in globals.css. */
function paletteKey(property, seen = new Set()) {
  assert.ok(!seen.has(property), `alias loop at ${property}`)
  seen.add(property)
  if (property.startsWith('--palette-')) return property.slice('--palette-'.length)
  const values = [...globalsCss.matchAll(new RegExp(`${property}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim())
  assert.ok(values.length > 0, `${property} is declared in globals.css`)
  const keys = new Set(values.map((value) => {
    const alias = value.match(/^var\((--[\w-]+)\)$/)
    assert.ok(alias, `${property} must be a plain alias of another token, found "${value}"`)
    return paletteKey(alias[1], new Set(seen))
  }))
  assert.equal(keys.size, 1, `${property} resolves to one palette entry everywhere`)
  return [...keys][0]
}

const hasColorToken = (name) => new RegExp(`--color-${name}:`).test(globalsCss)

/** Parse one variant's classes into the colours that matter for contrast. */
function readVariant(name, classes) {
  const parsed = { text: null, background: null, alpha: 1 }
  for (const cls of classes.split(/\s+/).filter(Boolean)) {
    let match
    if ((match = cls.match(/^text-\[color:color-mix\(in_srgb,var\((--[\w-]+)\)_(\d+)%,var\((--[\w-]+)\)\)\]$/))) {
      parsed.text = { from: match[1], share: Number(match[2]) / 100, into: match[3] }
    } else if ((match = cls.match(/^bg-([\w-]+)\/(\d+)$/)) && hasColorToken(match[1])) {
      parsed.background = `--color-${match[1]}`
      parsed.alpha = Number(match[2]) / 100
    } else if ((match = cls.match(/^bg-([\w-]+)$/)) && hasColorToken(match[1])) {
      parsed.background = `--color-${match[1]}`
    } else if ((match = cls.match(/^text-([\w-]+)$/)) && hasColorToken(match[1])) {
      parsed.text = { token: `--color-${match[1]}` }
    } else if (/^(bg|text)-/.test(cls)) {
      assert.fail(`${name}: class "${cls}" colours the badge but is not one this test understands; teach it to the parser`)
    }
  }
  assert.ok(parsed.text, `${name} sets a text colour`)
  return parsed
}

/** Every failing combination for a set of variant class strings. */
function failuresFor(classesByVariant) {
  const failures = []
  let checked = 0
  for (const id of Object.keys(themeRegistry)) {
    for (const appearance of appearances) {
      const palette = resolvePalette(id, appearance)
      const colour = (property) => rgb(palette[paletteKey(property)])
      for (const surface of surfaces) {
        for (const name of covered) {
          const variant = readVariant(name, classesByVariant[name])
          const text = variant.text.token
            ? colour(variant.text.token)
            : mix(colour(variant.text.from), colour(variant.text.into), variant.text.share)
          const under = rgb(palette[surface])
          const background = variant.background ? mix(colour(variant.background), under, variant.alpha) : under
          const ratio = contrast(text, background)
          checked += 1
          if (ratio < 4.5) failures.push(`${id}/${appearance} ${name} on ${surface}: ${ratio.toFixed(2)}`)
        }
      }
    }
  }
  return { checked, failures }
}

const current = variantClasses(badgeSource)

test('badge.tsx declares exactly the variants this test covers or knowingly excludes', () => {
  assert.deepEqual(Object.keys(current).sort(), [...covered, ...excluded].sort(),
    'a new or removed Badge variant needs a deliberate decision here: add it to `covered` or explain why it is excluded')
})

test('the status tint percentages and foreground mixes are read from badge.tsx, not restated', () => {
  const danger = readVariant('danger', current.danger)
  const info = readVariant('info', current.info)
  const success = readVariant('success', current.success)
  const warning = readVariant('warning', current.warning)
  // The shipped decisions (G-25), asserted from the parsed source so a change is a visible, reviewed edit.
  assert.deepEqual([danger.text.share, danger.alpha, danger.background], [0.6, 0.12, '--color-danger'])
  assert.deepEqual([info.text.share, info.alpha, info.background], [0.6, 0.12, '--color-primary'])
  assert.deepEqual([success.text.share, success.alpha, success.background], [0.85, 0.15, '--color-success'])
  assert.deepEqual([warning.text.share, warning.alpha, warning.background], [0.85, 0.15, '--color-warning'])
  for (const status of [danger, info, success, warning]) {
    assert.equal(status.text.into, '--foreground', 'status text is pulled toward the foreground token')
    assert.equal(status.text.from, status.background, 'a status badge tints and colours text from the same token')
  }
})

test('every covered variant holds 4.5:1 in every theme, appearance and surface (280 combinations)', () => {
  const { checked, failures } = failuresFor(current)
  assert.equal(checked, Object.keys(themeRegistry).length * appearances.length * surfaces.length * covered.length)
  assert.equal(checked, 280, 'the registry still has five themes')
  assert.deepEqual(failures, [])
})

test('negative control: the pre-G-25 danger and info styling fails the same assertion', () => {
  // The two classes baseline 9ac14c5 shipped (plain status colour as text); everything else is the current source.
  const baseline = { ...current, danger: 'bg-danger/12 text-danger', info: 'bg-primary/12 text-primary' }
  const { checked, failures } = failuresFor(baseline)
  assert.equal(checked, 280)
  assert.ok(failures.length >= 6, `the old styling must fail; found ${failures.length}`)
  assert.ok(failures.some((line) => / danger on /.test(line)), 'danger regresses')
  assert.ok(failures.some((line) => / info on /.test(line)), 'info regresses')
})
