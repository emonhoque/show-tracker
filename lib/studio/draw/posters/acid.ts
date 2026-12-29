import { circle } from '@/lib/journal/draw/canvas'
import { rgb } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { bend, field, H, setWords, shape, W, type Look } from './look'

/** Ground, black, the loud second color. */
const COLORS = [['#c8ff1a', '#0c0c0d', '#ff3dbb'], ['#ff62cf', '#12050f', '#d4ff2a'], ['#ff7a1c', '#150705', '#fff02e']] as const

export const look: Look = {
  head: 'melt', body: 'clean', between: '✺', aside: { font: 'mono' }, caps: true, title: [70, 116, 940, 300], bill: [72, 580, 936, 650], mark: [540, 1300, 38], tight: { title: [70, 58, 940, 164], bill: [56, 346, 968, 906] }, sizes: [0.74, 1, 1],
  letters: [['#c8ff1a', '#0c0c0d', '#0c0c0d', '#4c00b0'], ['#ff62cf', '#12050f', '#12050f', '#3b0070'], ['#ff7a1c', '#150705', '#150705', '#4a005c']],
  ground(x, color, r, tight) {
    const [neon, black, pop] = COLORS[color], up = tight ? 226 : 0, a = rgb(neon), b = rgb(black)
    // A checkered floor pulled down a drain; below a running edge it is only the ground.
    field(x, [0, 0, W, H], (px, py) => {
      const edge = 500 - up + Math.sin(px / 88) * 26 + Math.sin(px / 41 + 1.4) * 14 + (px > 520 ? 26 : 0) - py
      if (edge < 0) return a
      const dx = px - 540, dy = (py - 262 + up * 0.55) * 1.24, far = Math.hypot(dx, dy) + 1, turn = Math.atan2(dy, dx) + 340 / (far + 90) + Math.sin(far / 130) * 0.22
      const ring = Math.sin(Math.log(far) * 9.6), ray = Math.sin(turn * 9), over = ring * ray, soft = Math.min(1, Math.max(0, 0.5 + over * Math.min(26, far * 0.09)))
      const near = Math.min(1, edge / 3), v = 1 - (1 - soft) * near
      return [b[0] + (a[0] - b[0]) * v, b[1] + (a[1] - b[1]) * v, b[2] + (a[2] - b[2]) * v]
    })
    // Drops that came off the edge.
    x.fillStyle = black
    for (const [cx, cy, size] of [[150, 549, 11], [905, 553, 8], [1010, 557, 12]] as const) { circle(x, cx, cy - up, size); x.fill() }
    for (const [cx, cy, size, n] of tight ? [[30, 1336, 62, 14], [1056, 1330, 74, 18]] as const : [[52, 1322, 96, 14], [1040, 1306, 118, 18]] as const) {
      const turn = r(), burst = (k: number, long: number, short: number) => Array.from({ length: k * 2 }, (_, i) => { const at = turn + (i * Math.PI) / k, far = i % 2 ? short : long; return [cx + Math.cos(at) * far, cy + Math.sin(at) * far] as const })
      shape(x, black, burst(n, size, size * 0.72))
      shape(x, pop, burst(n, size * 0.86, size * 0.6))
      x.fillStyle = black
      circle(x, cx, cy, size * 0.3)
      x.fill()
    }
    lay(x, 'smooth', 0.3)
  },
  day: { font: 'melt', room: 0.08 },
  paintTitle(x, words, color, title) {
    const [neon, black, pop] = COLORS[color], [left, top, w, h] = title, wave = (u: number) => Math.sin(u * 7.4 + 0.6) * 24
    bend(x, [left - 40, top - 40, w + 80, h + 80], (u) => [top - 40 + wave(u), top + h + 40 + wave(u + 0.1)], (pen) => {
      const set = setWords(pen, words, 'melt', title, { caps: true, max: 210 }), k = Math.min(1, set.size / 90)
      set.stroke(black, 46 * k); set.stroke(black, 46 * k, 9 * k, 13 * k)
      set.stroke(pop, 20 * k); set.fill(neon)
    })
  },
}
