// G-25 (Phase 9, WP-07/WP-08): every Badge variant keeps 4.5:1 text contrast in all five themes, both appearances and on
// every page surface, including the selected surface a picker row highlights. The mixes below mirror
// components/ui/badge.tsx; the test also reads that file so the two cannot drift apart silently.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { themeRegistry, resolvePalette } = await import('../../lib/theme-registry.ts')
const source = readFileSync(new URL('../../components/ui/badge.tsx', import.meta.url), 'utf8')

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const linear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share)) // `share` of a, the rest of b

// Text share of the status colour (the rest is foreground) and tint opacity, per variant (components/ui/badge.tsx).
const variants = {
  success: { text: 0.85, tint: 0.15, colour: 'success' },
  warning: { text: 0.85, tint: 0.15, colour: 'warning' },
  danger: { text: 0.6, tint: 0.12, colour: 'danger' },
  info: { text: 0.6, tint: 0.12, colour: 'primary' },
}

test('the mixes in this test are the ones badge.tsx declares', () => {
  for (const [name, { text, colour }] of Object.entries(variants)) {
    const declared = source.match(new RegExp(`${name}: "[^"]*color-mix\\(in_srgb,var\\(--color-${colour}\\)_(\\d+)%`))
    assert.ok(declared, `${name} text is a colour-mix toward the foreground`)
    assert.equal(Number(declared[1]) / 100, text, `${name} text share`)
  }
})

test('success, warning, danger and info badges hold 4.5:1 in every theme, appearance and surface', () => {
  const failures = []
  for (const id of Object.keys(themeRegistry)) {
    for (const appearance of ['light', 'dark']) {
      const palette = resolvePalette(id, appearance)
      const foreground = rgb(palette.foreground)
      for (const surface of ['background', 'surface', 'raised', 'selected']) {
        for (const [name, { text, tint, colour }] of Object.entries(variants)) {
          const status = rgb(palette[colour])
          const ratio = contrast(mix(status, foreground, text), mix(status, rgb(palette[surface]), tint))
          if (ratio < 4.5) failures.push(`${id}/${appearance} ${name} on ${surface}: ${ratio.toFixed(2)}`)
        }
      }
    }
  }
  assert.deepEqual(failures, [])
})
