import type { Palette } from '../document'
import { canvasOf, clamp, cover, penOf, type Picture } from './canvas'

// Colours of a card. All of them are #rrggbb, some with an opacity behind.

type Rgb = [number, number, number]
export const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1, 7), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
const hexOf = (color: readonly number[]) => `#${color.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('')}`

export function mix(from: string, to: string, share: number): string {
  const p = rgb(from), q = rgb(to)
  return hexOf(p.map((v, i) => v + (q[i] - v) * share))
}

const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
/** Relative luminance, as WCAG defines it. */
export function lum(hex: string): number {
  const [r, g, b] = rgb(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}
export function contrast(one: string, other: string): number {
  const a = lum(one), b = lum(other)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
export const isDark = (hex: string) => lum(hex) < 0.22

/** The ink that is easier to read on a colour, white first. */
export const inkOn = (color: string, dark = '#141210', least = 3) => (contrast('#ffffff', color) > least ? '#ffffff' : dark)

/** The palette of a picture: its commonest tone, what is readable on it, and the tone that stands out most. */
export function paletteOf(picture: Picture): Palette {
  const w = 48, h = 60, x = penOf(canvasOf(w, h), true)
  cover(x, picture, 0, 0, w, h)
  const pixels = x.getImageData(0, 0, w, h).data
  const bins = new Map<string, [number, number, number, number]>()
  for (let i = 0; i < pixels.length; i += 4) {
    const key = `${pixels[i] >> 4},${pixels[i + 1] >> 4},${pixels[i + 2] >> 4}`, bin = bins.get(key) ?? [0, 0, 0, 0]
    bin[0] += pixels[i]; bin[1] += pixels[i + 1]; bin[2] += pixels[i + 2]; bin[3]++
    bins.set(key, bin)
  }
  const tones = [...bins.values()]
    .map(([r, g, b, n]) => ({ hex: hexOf([r / n, g / n, b / n]), n, strength: (Math.max(r, g, b) - Math.min(r, g, b)) / n }))
    .sort((p, q) => q.n - p.n).slice(0, 24)
  const paper = tones[0].hex
  const ink = [...tones.map(({ hex }) => hex), '#141210', '#f7f2e8'].sort((p, q) => contrast(q, paper) - contrast(p, paper))[0]
  let accent = tones.filter(({ hex }) => hex !== paper).sort((p, q) => q.strength * Math.sqrt(q.n) - p.strength * Math.sqrt(p.n))[0]?.hex ?? ink
  for (let i = 0; i < 12 && contrast(accent, paper) < 2.4; i++) accent = mix(accent, isDark(paper) ? '#ffffff' : '#000000', 0.12)
  return [paper, contrast(ink, paper) < 5 ? (isDark(paper) ? '#f7f2e8' : '#141210') : ink, accent, mix(paper, ink, 0.16)]
}
