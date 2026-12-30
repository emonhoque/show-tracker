import { box, circle, inside, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { glow, line, page, setWords, W, type Look } from './look'

/** Air from light to deep, the dark of the metal, its reflection, and the capsules. */
const COLORS = [['#f3f9ff', '#a9cdf2', '#5b93dd', '#0c1f4d', '#8fc4ff', '#1f5fd0'], ['#fff4fc', '#f0b8e6', '#b38af0', '#33104f', '#ffb3ea', '#9b2fc4'], ['#fbfff0', '#d2ee9a', '#7fcf8a', '#103a2a', '#c8ff7a', '#1a7a4a']] as const

function bubble(x: Pen, cx: number, cy: number, size: number, tone: string) {
  inside(x, () => circle(x, cx, cy, size), () => {
    const body = x.createRadialGradient(cx - size * 0.3, cy - size * 0.4, size * 0.05, cx, cy, size)
    for (const [at, color] of [[0, '#ffffffee'], [0.35, `${mix(tone, '#ffffff', 0.55)}aa`], [0.78, `${tone}aa`], [0.93, `${mix(tone, '#ffffff', 0.7)}dd`], [1, `${tone}ee`]] as const) body.addColorStop(at, color)
    box(x, body, cx - size, cy - size, size * 2, size * 2)
    x.fillStyle = '#ffffffb8'
    x.beginPath()
    x.ellipse(cx - size * 0.1, cy - size * 0.52, size * 0.52, size * 0.27, -0.14, 0, 7)
    x.fill()
  })
}
const capsule = (x: Pen, left: number, top: number, w: number, h: number, round = h / 2) => { x.beginPath(); x.roundRect(left, top, w, h, round) }
/** Bright metal under an open sky: light, a dark horizon, and the ground shining back. */
const metal = (x: Pen, top: number, bottom: number, color: number) => { const [, , mid, dark, shine] = COLORS[color]; return shade(x, [0, top], [0, bottom], [[0, mix(dark, mid, 0.3)], [0.4, mid], [0.53, mix(shine, mid, 0.35)], [0.56, dark], [1, mix(dark, mid, 0.6)]]) }

export const look: Look = {
  head: 'techno', body: 'clean', between: '+', aside: { font: 'mono' }, title: [90, 92, 900, 200], most: 130, bill: [122, 448, 836, 758], mark: [540, 1294, 36], tight: { title: [90, 44, 900, 132], most: 96, bill: [92, 262, 896, 962] }, sizes: [0.72, 0.96, 1],
  letters: [['#0c1f4d', '#0c1f4d', '#142a5c', '#1a4fb4'], ['#33104f', '#33104f', '#40185f', '#8a1fae'], ['#103a2a', '#103a2a', '#174534', '#0f6b3d']],
  ground(x, color, r, tight) {
    const [light, air, deep, dark, shine] = COLORS[color], top = tight ? 218 : 396, high = 1238 - top, at = tight ? 52 : 74, wide = W - at * 2
    page(x, [0, light], [0.28, air], [0.62, light], [1, deep])
    glow(x, 200, 120, 560, '#ffffff', 0.9); glow(x, 980, 1180, 640, shine, 0.6)
    // Lines of speed and orbits of nothing in particular.
    for (let i = 0; i < 30; i++) line(x, `${dark}${i % 5 ? '10' : '24'}`, 1.6, [[0, 316 + i * 6], [W, 316 + i * 6]])
    x.save()
    x.translate(540, tight ? 108 : 196)
    if (tight) x.scale(1, 0.62)
    x.rotate(-0.13)
    for (const [w, h, width, tone] of [[566, 136, 13, '#ffffffcc'], [566, 136, 3, `${deep}cc`], [612, 158, 3, `${deep}77`]] as const) { x.strokeStyle = tone; x.lineWidth = width; x.beginPath(); x.ellipse(0, 0, w, h, 0, 0, 7); x.stroke() }
    x.restore()
    for (const [cx, cy, size] of [[70, 1230, 150], [1010, 84, 96], [968, 1290, 104], [226, 1310, 52], [866, 1214, 34], ...(tight ? [[38, 214, 24], [1048, 206, 18]] as const : [[64, 402, 44], [120, 344, 17], [1034, 372, 32]] as const)] as const) bubble(x, cx, cy, size, deep)
    for (let i = 0; i < 8; i++) bubble(x, r() * W, 1230 + r() * 110, 6 + r() * 13, deep)
    // The window the bill stands in.
    x.save()
    x.shadowColor = `${dark}44`
    x.shadowBlur = 34 * Math.hypot(x.getTransform().a, x.getTransform().b)
    capsule(x, at, top, wide, high, 46)
    x.fillStyle = '#ffffffc4'
    x.fill()
    x.restore()
    inside(x, () => capsule(x, at, top, wide, high, 46), () => { box(x, shade(x, [0, top], [0, top + 74], [[0, '#ffffff'], [1, '#ffffff00']]), at, top, wide, 80); box(x, shade(x, [0, 1100], [0, 1238], [[0, `${shine}00`], [1, `${shine}77`]]), at, 1100, wide, 138) })
    x.strokeStyle = '#ffffff'; x.lineWidth = 5; capsule(x, at, top, wide, high, 46); x.stroke()
    x.strokeStyle = `${deep}99`; x.lineWidth = 2; capsule(x, at + 8, top + 8, wide - 16, high - 16, 40); x.stroke()
    // Stars of single pixels.
    x.fillStyle = '#ffffff'
    for (const [cx, cy, s] of [[880, 58, 7], [150, 262, 6], [946, tight ? 180 : 300, 5], [40, 1070, 5]] as const) for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [0, 3], [0, -3], [3, 0], [-3, 0]]) x.fillRect(cx + dx * s, cy + dy * s, s, s)
  },
  day: {
    font: 'techno', room: 0.42, ink: ['#ffffff', '#ffffff', '#ffffff'],
    paint(x, [left, y, w], size, color) {
      const tone = COLORS[color][5], h = size * 1.5, top = y - size * 0.375 - h / 2, at = left - size * 0.7, wide = w + size * 1.4
      capsule(x, at, top, wide, h); x.fillStyle = shade(x, [0, top], [0, top + h], [[0, mix(tone, '#ffffff', 0.16)], [0.5, tone], [1, mix(tone, '#ffffff', 0.12)]]); x.fill()
      capsule(x, at + 5, top + 3, wide - 10, h * 0.36); x.fillStyle = '#ffffff38'; x.fill()
    },
  },
  paintTitle(x, words, color, title, max) {
    const set = setWords(x, words, 'techno', title, { max }), k = Math.min(1, set.size / 80)
    set.stroke('#ffffffdd', 15 * k); set.stroke(COLORS[color][3], 5 * k)
    set.fill((line) => metal(x, line.top, line.bottom, color))
  },
  strike(x, put, { top, bottom, size, color }) {
    const [, , mid, dark] = COLORS[color], steel = shade(x, [0, top], [0, bottom], [[0, mix(dark, mid, 0.35)], [0.5, mix(dark, mid, 0.85)], [0.56, dark], [1, mix(dark, mid, 0.25)]])
    put('#ffffff', 0, size * 0.03)
    for (const by of [-0.014, 0, 0.014]) put(steel, size * by)
  },
}
