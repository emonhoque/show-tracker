// The security printing of the booklet: fields of fine lines with woven medallions, the foil rosette, the paper's fibre and the cover's
// grain. Built from numbers and fixed colours only; nothing a person typed ever enters this markup.

import { TALLY_STROKES } from '@/lib/brand/tally'
import { PRINT_TINTS, type PagePrint, type PrintField } from '@/lib/passport-print'
import { noiseField, random } from '@/components/passport/stamp-art'

const WIDTH = 350, HEIGHT = 496

const line = (steps: number, at: (t: number) => readonly [number, number]) => {
  let d = 'M'
  for (let i = 0; i <= steps; i++) { const [x, y] = at(i / steps); d += `${i ? 'L' : ''}${x.toFixed(1)} ${y.toFixed(1)}` }
  return d
}
const many = (count: number, draw: (i: number) => string) => Array.from({ length: count }, (_, i) => draw(i)).join('')
/** A woven ring between two radii: `copies` of one wave, each shifted in phase. */
const ring = (cx: number, cy: number, r1: number, r2: number, waves: number, copies: number, mix = 0) => many(copies, (j) => line(Math.max(160, waves * 16), (t) => {
  const a = t * Math.PI * 2, p = j / copies * Math.PI * 2
  const r = (r1 + r2) / 2 + (r2 - r1) / 2 * (Math.cos(waves * a + p) * (1 - mix) + mix * Math.cos(3 * waves * a - 2 * p))
  return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]
}) + 'Z')

const FIELDS: Record<PrintField, (part: number) => string> = {
  waves: (part) => many(66, (i) => line(60, (t) => { const x = t * WIDTH, X = x + part * WIDTH; return [x, i * 8 - 12 + 8 * Math.sin(X / 44 + i * 0.33) + 3 * Math.sin(X / 19 - i * 0.21)] })),
  fans: () => many(34, (i) => line(50, (t) => { const a = -t * Math.PI / 2, r = 24 + i * 17; return [Math.cos(a) * r, HEIGHT + Math.sin(a) * r] }))
    + many(34, (i) => line(50, (t) => { const a = Math.PI + t * Math.PI / 2, r = 24 + i * 17; return [WIDTH + Math.cos(a) * r, HEIGHT + Math.sin(a) * r] })),
  columns: () => many(56, (i) => line(70, (t) => { const y = t * HEIGHT; return [i * 6.6 - 8 + 7 * Math.sin(y / 38 + Math.floor(i / 4) * 0.9) * Math.cos(y / 120 + i * 0.05), y] })),
  bells: () => many(74, (i) => line(60, (t) => { const x = t * WIDTH, u = (x - WIDTH / 2) / 78; return [x, i * 9 - 10 + 150 * Math.exp(-u * u) * Math.cos(i * 0.085) * 0.62] })),
  weave: () => [0, 60, 120].map((degrees) => {
    const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180)
    return many(46, (i) => line(56, (t) => { const u = (t - 0.5) * 700, v = (i - 23) * 14 + 4 * Math.sin(u / 21 + i); return [WIDTH / 2 + u * c - v * s, HEIGHT / 2 + u * s + v * c] }))
  }).join(''),
  ripples: () => [[70, 130], [290, 400]].map(([x, y], q) => many(34, (i) => line(90, (t) => { const a = t * Math.PI * 2, r = 9 + i * 13 + 2.4 * Math.sin(a * 9 + i * 0.6 + q); return [x + Math.cos(a) * r, y + Math.sin(a) * r] }) + 'Z')).join(''),
  plain: () => many(50, (i) => line(40, (t) => [t * WIDTH, i * 11 - 10 + 3 * Math.sin(t * 9 + i * 0.5)])),
  none: () => '',
}

const MEDALLIONS = [
  () => ring(175, 282, 14, 52, 10, 8) + ring(175, 282, 50, 96, 16, 8, 0.2) + ring(175, 282, 94, 142, 24, 8),
  () => ring(175, 270, 18, 78, 8, 11, 0.3) + ring(175, 270, 76, 134, 16, 8),
  () => ring(175, 280, 10, 90, 5, 12, 0.22) + ring(175, 280, 88, 144, 20, 8),
  () => ring(175, 284, 16, 66, 13, 7) + ring(175, 284, 64, 138, 13, 10, 0.28),
  () => ring(175, 280, 6, 84, 6, 12, 0.34) + ring(175, 280, 82, 140, 12, 10, 0.2),
  () => ring(175, 282, 20, 70, 4, 14, 0.2) + ring(175, 282, 68, 140, 22, 7),
]
const CONTINUED = () => ring(175, 282, 8, 74, 7, 9, 0.25) + ring(175, 282, 72, 140, 18, 9)
const ROSETTE = () => ring(175, 262, 14, 60, 8, 9) + ring(175, 262, 58, 112, 16, 9, 0.2)

export const portraitRings = () => ring(56, 66, 20, 38, 8, 9) + ring(56, 66, 37, 50, 18, 7) + ring(56, 66, 49, 98, 28, 8)
let foil: string | undefined
/** The cover's rosette. Worked out once: it is drawn on the page, on the cover and in every copy of it. */
export const foilRings = () => (foil ??= ring(0, 0, 58, 84, 24, 4) + ring(0, 0, 47, 58, 36, 3))
/** The two plain circles that hold it. */
export const FOIL_CENTRE = { outer: 86.5, inner: 45 } as const

const drawing = (viewBox: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none">${body}</svg>`
const page = (field: string, fieldTint: string, medallion: string, medallionTint: string) => drawing(`0 0 ${WIDTH} ${HEIGHT}`,
  `<g stroke-width=".55" stroke-opacity=".42"><path stroke="${fieldTint}" d="${field}"/><path stroke="${medallionTint}" d="${medallion}"/></g>`)

/** The Show Tracker mark as plain strokes, for the endpaper pattern. */
const tally = (width: number) => TALLY_STROKES.map(({ from, to }) => `<line x1="${from[0]}" y1="${from[1]}" x2="${to[0]}" y2="${to[1]}" stroke-width="${width}" stroke-linecap="round"/>`).join('')

export type FixedPrint = 'holder' | 'blank' | 'back' | 'endpaper'
const FIXED: Record<FixedPrint, () => string> = {
  holder: () => page(FIELDS.waves(0), '#6d85ad', ring(76, 172, 10, 46, 9, 8) + ring(76, 172, 44, 92, 14, 9, 0.18), '#a9695a'),
  blank: () => page(FIELDS.plain(0), '#8a8f86', ROSETTE(), '#8a8f86'),
  back: () => page('', '#8a8f86', ROSETTE(), '#8a8f86'),
  endpaper: () => drawing(`0 0 ${WIDTH} ${HEIGHT}`, `<g stroke="#fff">${many(88, (i) => `<g transform="translate(${(i % 8) * 46 - (Math.floor(i / 8) % 2) * 23} ${Math.floor(i / 8) * 46 - 4}) scale(.34)">${tally(6)}</g>`)}</g>`),
}

/** The two pages of one opening differ; a city with many pages alternates between its first and its second print. */
export const printKey = (print: PagePrint) => `${print.field}-${print.tint}-${print.part % 2 ? 'c' : print.medallion}`
export function printMarkup(print: PagePrint | FixedPrint): string {
  if (typeof print === 'string') return FIXED[print]()
  const tint = PRINT_TINTS[print.tint]
  return page(FIELDS[print.field](print.part % 2), tint.field, print.part % 2 ? CONTINUED() : MEDALLIONS[print.medallion](), tint.medallion)
}

/** A repeating tile of fibre or grain. */
export function grainTile(size: number, strength: number, cell: number, seed: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')
  if (!c) return canvas
  const image = c.createImageData(size, size), r = random(seed), field = noiseField(r, Math.round(size / cell))
  for (let i = 0; i < size * size; i++) {
    const v = field((i % size) / cell, Math.floor(i / size) / cell) * 0.65 + r() * 0.35 - 0.5, k = i * 4
    image.data[k] = image.data[k + 1] = image.data[k + 2] = v > 0 ? 255 : 0
    image.data[k + 3] = Math.abs(v) * 2 * strength * 255
  }
  c.putImageData(image, 0, 0)
  return canvas
}
