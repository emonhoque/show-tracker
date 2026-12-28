import type { DecoPiece } from '../document'
import { box, circle, inside, lift, shade, type Pen } from './canvas'
import { isDark } from './color'
import { lay } from './paper'
import { tornPath, type Colors } from './type'

// The printed parts of the designs: what lies under or between photos and words. Each is drawn from the upper left corner of its box.

const rect = (x: Pen, w: number, h: number) => { x.beginPath(); x.rect(0, 0, w, h) }

export const DECOS: Readonly<Record<string, (x: Pen, piece: DecoPiece, col: Colors) => void>> = {
  /** Darkens a full photo where words stand on it. */
  shade: (x, { w, h }) => box(x, shade(x, [0, 0], [0, h], ([[0, 0.66], [0.3, 0.12], [0.55, 0.06], [0.78, 0.5], [1, 0.86]] as const).map(([at, a]) => [at, `rgba(8,6,10,${a})`])), 0, 0, w, h),
  block: (x, { w, h, color = 'paper', flat }, col) => {
    box(x, col(color), 0, 0, w, h)
    if (!flat) inside(x, () => rect(x, w, h), () => lay(x, 'cotton', isDark(col(color)) ? 0.5 : 0.7, Math.max(w, 400), Math.max(h, 400)))
  },
  hole: (x, { w, h, color = 'ink' }, col) => { circle(x, w / 2, h / 2, w / 2); x.fillStyle = col(color); x.fill() },
  rule: (x, { w, h, color = 'ink' }, col) => box(x, col(color), 0, 0, w, h),
  tile: (x, { w, h, color = 'ink' }, col) => { x.beginPath(); x.roundRect(0, 0, w, h, 20); x.fillStyle = col(color); x.fill() },
  /** The perforated edge of a postage stamp. */
  postage: (x, { w, h }) => {
    const n = 9, m = 11, sw = w / n, sh = h / m
    lift(x, 6, 3, '#00000040', () => {
      x.fillStyle = '#fbf8f0'
      rect(x, w, h)
      for (let i = 0; i <= n; i++) for (const y of [0, h]) { x.moveTo(i * sw + sw * 0.3, y); x.arc(i * sw, y, sw * 0.3, 0, 6.3, true) }
      for (let i = 1; i < m; i++) for (const q of [0, w]) { x.moveTo(q + sh * 0.3, i * sh); x.arc(q, i * sh, sh * 0.3, 0, 6.3, true) }
      x.fill()
    })
  },
  /** A sheet of paper, folded once. */
  sheet: (x, { w, h }) => {
    lift(x, 30, 14, '#000000a0', () => box(x, '#f6f3ea', 0, 0, w, h))
    inside(x, () => rect(x, w, h), () => {
      lay(x, 'cotton', 0.6, w, h)
      box(x, shade(x, [0, h / 2 - 20], [0, h / 2 + 20], [[0, '#00000000'], [0.48, '#00000024'], [0.52, '#ffffffb0'], [1, '#ffffff00']]), 0, h / 2 - 20, w, 40)
    })
  },
  /** The back of a postcard with the lines of its address. */
  card: (x, { w, h }) => {
    lift(x, 26, 12, '#00000066', () => box(x, '#f7f2e6', 0, 0, w, h))
    inside(x, () => rect(x, w, h), () => lay(x, 'cotton', 0.8, w, Math.max(h, 700)))
    box(x, '#3a342c55', w * 0.555, 48, 2, h - 96)
    for (const y of [354, 428, 502]) box(x, '#3a342c45', w * 0.588, y, 372, 1.6)
  },
  /** A torn strip of newsprint. */
  strip: (x, { w, h }) => {
    lift(x, 9, 4, '#00000050', () => { tornPath(x, w, h, 17, 4); x.fillStyle = '#f6f2e8'; x.fill() })
    inside(x, () => tornPath(x, w, h, 17, 4), () => lay(x, 'news', 0.6, w, h))
  },
}
