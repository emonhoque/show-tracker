import { box, circle, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, line, page, shape, specks, W, type Look, type R } from './look'

/** Sky from above to the horizon, sun, three ranges from far to near, the ground in front. */
const COLORS = [['#f8e6c0', '#f3b877', '#ee8f3c', '#e39a63', '#c65a37', '#8f3423', '#4d1a14'], ['#f8d9c6', '#e69b92', '#fbe0a0', '#c97a8a', '#8f4668', '#5a2a52', '#2f1433'], ['#d5e9de', '#f5e3b9', '#f0a53a', '#e2b077', '#c4613c', '#7f3a2c', '#17393b']] as const

/** A table mountain with its layers of rock. */
function mesa(x: Pen, r: R, left: number, right: number, top: number, base: number, color: string, shadow: string) {
  const w = right - left, steps = 7, edge: [number, number][] = [[left - w * 0.22, base], [left - w * 0.06, base - (base - top) * 0.42]]
  for (let i = 0; i <= steps; i++) edge.push([left + (w * i) / steps, top + (i % 2 ? 0 : (r() - 0.3) * 16)])
  edge.push([right + w * 0.05, base - (base - top) * 0.46], [right + w * 0.24, base])
  shape(x, color, edge)
  x.save()
  x.beginPath()
  for (const [px, py] of edge) x.lineTo(px, py)
  x.clip()
  for (let i = 1; i < 6; i++) box(x, `${shadow}${i % 2 ? '3c' : '20'}`, left - w, top + ((base - top) * i) / 6 + r() * 6, w * 3, 5 + r() * 9)
  shape(x, `${shadow}44`, [[right - w * 0.24, top - 20], [right + w * 0.4, top - 20], [right + w * 0.4, base], [right - w * 0.1, base]])
  x.restore()
}
function cactus(x: Pen, cx: number, base: number, h: number, color: string) {
  x.save()
  x.lineCap = x.lineJoin = 'round'
  line(x, color, h * 0.17, [[cx, base], [cx, base - h]])
  for (const [side, at, up] of [[-1, 0.42, 0.34], [1, 0.56, 0.28]] as const) line(x, color, h * 0.12, [[cx, base - h * at], [cx + side * h * 0.25, base - h * at], [cx + side * h * 0.25, base - h * (at + up)]])
  x.restore()
}

export const look: Look = {
  head: 'warm', body: 'clean', between: '✹', aside: { font: 'book', italic: true, larger: 1.1 }, title: [100, 96, 880, 196], most: 168, bill: [90, 394, 900, 616], mark: [540, 1304, 38], tight: { title: [90, 52, 900, 132], most: 112, bill: [64, 226, 952, 900] }, sizes: [0.82, 1, 1],
  letters: [['#4d1a14', '#8f2a16', '#4d1a14', '#8a3414'], ['#3a1540', '#6d1f4e', '#3a1540', '#7c1f3d'], ['#17393b', '#983716', '#17393b', '#8c3a12']], markInk: ['#f8cf94', '#f6c3a4', '#f5d58f'],
  ground(x, color, r, tight) {
    const [high, low, sun, far, middle, near, front] = COLORS[color], cy = tight ? 118 : 194, size = tight ? 128 : 196
    page(x, [0, high], [0.72, low], [1, low])
    // The sun with its heat around it.
    for (let i = 7; i > 0; i--) { x.fillStyle = `${sun}${(26 - i * 2).toString(16).padStart(2, '0')}`; circle(x, 540, cy, size + i * 62); x.fill() }
    x.fillStyle = mix(sun, high, 0.28)
    circle(x, 540, cy, size)
    x.fill()
    // With many names the land lies lower.
    x.save()
    if (tight) x.translate(0, 104)
    mesa(x, r, 90, 330, 1058, 1190, far, middle); mesa(x, r, 600, 730, 1072, 1190, far, middle)
    mesa(x, r, 830, 1130, 1034, 1230, middle, near); mesa(x, r, -90, 100, 1084, 1230, middle, near)
    // Dunes, each with the light on one side of its crest.
    for (const [y, tone, lift, phase] of [[1150, mix(middle, near, 0.35), 44, 0.4], [1204, near, 38, 2.1], [1262, front, 28, 4]] as const) {
      x.fillStyle = shade(x, [0, y - lift], [0, y + 130], [[0, mix(tone, sun, 0.2)], [0.5, tone], [1, tone]])
      x.beginPath()
      x.moveTo(0, H)
      for (let px = 0; px <= W; px += 12) x.lineTo(px, y + Math.sin(px / 190 + phase) * lift + Math.sin(px / 83 + phase * 2) * lift * 0.22)
      x.lineTo(W, H)
      x.fill()
    }
    cactus(x, 196, 1262, 132, front); cactus(x, 258, 1268, 72, front); cactus(x, 884, 1290, 104, front)
    x.restore()
    specks(x, r, 2600, `${front}2e`, 4)
    lay(x, 'kraft', 0.5)
  },
}
