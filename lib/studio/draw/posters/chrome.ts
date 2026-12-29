import { noise, rnd, shade, type Pen } from '@/lib/journal/draw/canvas'
import { rgb } from '@/lib/journal/draw/color'
import { field, H, setWords, W, type Look } from './look'

/** What the metal shows from its dark to its light: the black around, shadow, body, the sky, the light. */
const COLORS = [['#060607', '#1b1c20', '#7d828c', '#d9dee6', '#ffffff'], ['#05040d', '#221a55', '#6a5ad8', '#8fe3ff', '#ffe6fb'], ['#0a0604', '#3a1c0c', '#b06a2a', '#ffd38a', '#fff7e2']] as const

/** Metal letters: sky above, a hard dark horizon through the middle, light from the ground. */
function metal(x: Pen, top: number, bottom: number, color: number) {
  const [, dark, body, sky, light] = COLORS[color]
  return shade(x, [0, top - (bottom - top) * 0.06], [0, bottom + (bottom - top) * 0.06], [[0, light], [0.3, sky], [0.47, body], [0.52, dark], [0.56, body], [0.78, light], [1, sky]])
}

export const look: Look = {
  head: 'gothic', body: 'clean', between: '✕', aside: { font: 'display', italic: true, larger: 1.2 }, title: [80, 116, 920, 250], bill: [112, 452, 856, 736], mark: [540, 1236, 36], tight: { title: [96, 60, 888, 140], bill: [106, 246, 868, 950] }, sizes: [1.12, 0.94, 0.98],
  letters: [['#ffffff', '#e8ebf0', '#dfe3ea', '#aab2bf'], ['#ffffff', '#dcd6ff', '#e4e2ff', '#8fe3ff'], ['#ffffff', '#ffe2ae', '#f7e8d2', '#f0b15e']],
  ground(x, color, r, tight) {
    const stops = COLORS[color].map(rgb), a = noise(r, 64), b = noise(rnd(77), 64)
    const tone = (v: number) => { const at = Math.min(3.999, Math.max(0, v * 4)), i = Math.floor(at), u = at - i; return [0, 1, 2].map((k) => stops[i][k] + (stops[i + 1][k] - stops[i][k]) * u) }
    /** The liquid's height: long folds, bent by slower ones. */
    const height = (px: number, py: number) => { const u = px / 190 + 4, v = py / 260 + 4, w = a(u * 0.55, v * 0.55) * 2.6; return b(u + w, v - w * 0.8) + a(u * 0.9 + w * 1.4, v * 1.1 + 7) * 0.7 }
    field(x, [0, 0, W, H], (px, py) => {
      // Full at the edges of the page and gone where the bill stands.
      const dx = Math.abs(px - 540) / (tight ? 566 : 540), dy = py < 760 ? (760 - py) / (tight ? 860 : 760) : (py - 760) / 590, edge = Math.max(dx ** 3.6, dy ** (py < 760 ? 2.6 : 8)) + (a(px / 120 + 2, py / 150 + 2) - 0.5) * 0.34, here = Math.min(1, Math.max(0, (edge - 0.5) * 9))
      if (!here) return stops[0] as [number, number, number]
      const h = height(px, py), nx = (height(px + 2, py) - h) * 62, ny = (height(px, py + 2) - h) * 62, up = ny / Math.hypot(nx, ny, 1), side = nx / Math.hypot(nx, ny, 1)
      // The room mirrored in it, from the floor up: near black, a grey that brightens, the white line of the horizon, dark again, and a sky that fades to light.
      const at = 0.5 + up * 0.36 + side * 0.3, v = at < 0.34 ? 0.12 + at * 0.7 : at < 0.5 ? 0.36 + (at - 0.34) * 3.6 : at < 0.545 ? 1 - (at - 0.5) * 20 : at < 0.8 ? 0.1 + (at - 0.545) * 2.6 : 0.76 + (at - 0.8) * 1.2
      // The rim of the liquid turns away from the eye.
      const rim = here < 1 ? 0.25 + here * 0.75 : 1, [red, green, blue] = tone(Math.min(1, v) * rim), k = Math.min(1, here * 3), [red0, green0, blue0] = stops[0]
      return [red0 + (red - red0) * k, green0 + (green - green0) * k, blue0 + (blue - blue0) * k]
    })
  },
  day: { font: 'gothic', room: 0.02 },
  paintTitle(x, words, color, title) {
    const [black, dark, , , light] = COLORS[color], set = setWords(x, words, 'gothic', title, { max: 300 }), k = Math.min(1, set.size / 130)
    x.save()
    x.shadowColor = '#000000'; x.shadowBlur = 40 * Math.hypot(x.getTransform().a, x.getTransform().b)
    set.stroke(black, 34 * k)
    x.restore()
    set.stroke(light, 9 * k); set.stroke(dark, 4.5 * k)
    set.fill(({ top, bottom }) => metal(x, top, bottom, color))
  },
  strike: (x, put, { top, bottom, size, color }) => { put(COLORS[color][1], 0, size * 0.035); put(shade(x, [0, top], [0, bottom], [[0, COLORS[color][4]], [0.55, COLORS[color][3]], [1, COLORS[color][4]]])) },
}
