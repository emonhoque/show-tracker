/*
 * The poster accent of a companion page (Concert Day Mode, Festival Mode). Nobody designs it: the page reads the two most
 * vivid, distinct hues of the show's poster and fits each to the member's own theme, so a poster can only ever change the
 * accent, never make text unreadable. Pure and deterministic: the same pixels and the same card colour always give the same
 * colours, in the browser, in tests and anywhere else.
 *
 *   text  an accent that reads as text on the card        (at least 4.5:1)
 *   fill  a solid accent for blocks, meters and buttons    (at least 3:1 against the card)
 *   ink   the colour of text set on the fill               (at least 4.5:1 against the fill)
 *
 * A poster with no colour (black and white, grey) gives null, and the page keeps the theme's own accent.
 */

export type RGB = readonly [number, number, number]

export interface PosterHues {
  primary: RGB | null
  secondary: RGB | null
}

export interface AccentRole {
  text: string
  fill: string
  ink: string
}

export interface CompanionAccent {
  primary: AccentRole
  secondary: AccentRole
}

const BINS = 24
/** Below these a pixel is grey, near-black or near-white and carries no hue worth taking. */
const MIN_SATURATION = 0.38
const MIN_LIGHTNESS = 0.2
const MAX_LIGHTNESS = 0.88
/** The strongest hue must cover this share of the poster, so stray pixels are ignored. */
const NOISE_FLOOR = 0.006
const BLACK: RGB = [11, 11, 13]
const WHITE: RGB = [255, 255, 255]

export function toHsl([red, green, blue]: RGB): [number, number, number] {
  const r = red / 255
  const g = green / 255
  const b = blue / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  const range = max - min
  if (!range) return [0, 0, lightness]
  const saturation = range / (1 - Math.abs(2 * lightness - 1))
  const raw = max === r ? ((g - b) / range) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return [(raw * 60 + 360) % 360, saturation, lightness]
}

export function fromHsl(hue: number, saturation: number, lightness: number): RGB {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1))
  const offset = lightness - chroma / 2
  const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x]
    : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x]
  return [Math.round((r + offset) * 255), Math.round((g + offset) * 255), Math.round((b + offset) * 255)]
}

const channel = (value: number) => {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

/** WCAG contrast ratio, 1 to 21. */
export function contrastOf(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export const toHex = (rgb: RGB) => `#${rgb.map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0')).join('')}`

/**
 * The two most vivid, distinct hues of a poster. `pixels` is RGBA data of the whole poster, any reasonable size (the page
 * samples it at about 56 pixels wide). A second hue must sit at least three bins (45 degrees) from the first and be at
 * least 28% as strong; otherwise it is null.
 */
export function huesFromPixels(pixels: ArrayLike<number>): PosterHues {
  const bins = Array.from({ length: BINS }, () => ({ weight: 0, r: 0, g: 0, b: 0 }))
  let total = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue
    total++
    const rgb: RGB = [pixels[i], pixels[i + 1], pixels[i + 2]]
    const [hue, saturation, lightness] = toHsl(rgb)
    if (saturation < MIN_SATURATION || lightness < MIN_LIGHTNESS || lightness > MAX_LIGHTNESS) continue
    const weight = saturation * (1 - Math.abs(2 * lightness - 1) * 0.55)
    const bin = bins[Math.floor(hue / (360 / BINS)) % BINS]
    bin.weight += weight
    bin.r += rgb[0] * weight
    bin.g += rgb[1] * weight
    bin.b += rgb[2] * weight
  }
  if (total === 0) return { primary: null, secondary: null }
  // A bin's strength includes half of each neighbour, so a hue split across a boundary still counts as one.
  const strength = (i: number) => bins[i].weight + 0.5 * (bins[(i + BINS - 1) % BINS].weight + bins[(i + 1) % BINS].weight)
  const colourAt = (i: number): RGB | null => {
    let weight = 0
    let r = 0
    let g = 0
    let b = 0
    for (const j of [(i + BINS - 1) % BINS, i, (i + 1) % BINS]) {
      weight += bins[j].weight
      r += bins[j].r
      g += bins[j].g
      b += bins[j].b
    }
    return weight ? [Math.round(r / weight), Math.round(g / weight), Math.round(b / weight)] : null
  }
  const order = Array.from({ length: BINS }, (_, i) => i).sort((a, b) => strength(b) - strength(a) || a - b)
  const first = order[0]
  if (bins[first].weight < total * NOISE_FLOOR) return { primary: null, secondary: null }
  const apart = (i: number, j: number) => Math.min(Math.abs(i - j), BINS - Math.abs(i - j))
  const second = order.find((i) => apart(i, first) >= 3 && strength(i) >= strength(first) * 0.28)
  return { primary: colourAt(first), secondary: second === undefined ? null : colourAt(second) }
}

/** One colour fitted to a card: readable as text, solid as a fill with its own readable ink. */
export function fitRole(source: RGB, card: RGB): AccentRole {
  const [hue, sourceSaturation, lightness] = toHsl(source)
  const dark = luminance(card) < 0.3
  const step = dark ? 0.02 : -0.02
  const clamp = (value: number) => Math.min(0.97, Math.max(0.03, value))
  const saturation = Math.min(sourceSaturation, 0.9)

  let tone = lightness
  let text = fromHsl(hue, saturation, tone)
  for (let i = 0; i < 60 && contrastOf(text, card) < 4.5; i++) { tone = clamp(tone + step); text = fromHsl(hue, saturation, tone) }

  let level = Math.min(0.68, Math.max(0.4, lightness))
  let fill = fromHsl(hue, saturation, level)
  for (let i = 0; i < 60 && contrastOf(fill, card) < 3; i++) { level = clamp(level + step); fill = fromHsl(hue, saturation, level) }

  let ink: RGB = contrastOf(fill, BLACK) >= contrastOf(fill, WHITE) ? BLACK : WHITE
  for (let i = 0; i < 40 && contrastOf(fill, ink) < 4.5; i++) {
    level = clamp(level + (luminance(ink) < 0.5 ? 0.02 : -0.02))
    fill = fromHsl(hue, saturation, level)
  }
  if (contrastOf(fill, ink) < 4.5) ink = contrastOf(fill, BLACK) >= contrastOf(fill, WHITE) ? BLACK : WHITE
  return { text: toHex(text), fill: toHex(fill), ink: toHex(ink) }
}

/**
 * The accent of a page, or null when the poster has no colour (the theme's own accent then applies). A poster with one
 * clear hue gets a second one 40 degrees along, so "now" and "next" stay distinguishable.
 */
export function accentFrom(hues: PosterHues, card: RGB): CompanionAccent | null {
  if (!hues.primary) return null
  const secondarySource: RGB = hues.secondary ?? (() => {
    const [hue, saturation, lightness] = toHsl(hues.primary)
    return fromHsl((hue + 40) % 360, saturation, lightness)
  })()
  return { primary: fitRole(hues.primary, card), secondary: fitRole(secondarySource, card) }
}

/** The CSS custom properties a page sets on its root; unset, the page falls back to the theme (companion.css). */
export function accentVariables(accent: CompanionAccent | null): Record<string, string> {
  if (!accent) return {}
  return {
    '--show': accent.primary.text,
    '--show-fill': accent.primary.fill,
    '--show-ink': accent.primary.ink,
    '--show-2': accent.secondary.text,
    '--show-2-fill': accent.secondary.fill,
    '--show-2-ink': accent.secondary.ink,
  }
}

/** "rgb(30, 30, 30)", "rgba(...)" or "#1e1e1e" as a colour; null for anything else. */
export function parseColor(value: string): RGB | null {
  const text = value.trim().toLowerCase()
  const hex = /^#([0-9a-f]{6})$/.exec(text)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as unknown as RGB
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(text)
  if (rgb) return [Math.round(Number(rgb[1])), Math.round(Number(rgb[2])), Math.round(Number(rgb[3]))]
  return null
}
