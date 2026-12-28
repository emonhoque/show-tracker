import type { Blend, CardFacts } from '../document'
import { billOf, dayWords } from '../facts'
import { box, circle, inside, lift, noise, rnd, scaleOf, shade, type Pen } from './canvas'
import { contrast, inkOn, isDark, mix, rgb } from './color'
import { lay } from './paper'
import { drawBandName, drawBlock, drawRun, drawText, tornPath, widthOf } from './type'

// Stickers and marks, painted as things: tape, ink, metal, cloth, light. Each is drawn in a box of its own size and in any colour that fits
// it. A keepsake prints only the show's own facts; there is no code on a ticket that a door could read.

type Paint = (x: Pen, w: number, h: number, color: string, facts: CardFacts) => void
export type MarkGroup = 'Tape and paper' | 'Pen' | 'Keepsakes' | 'Light'
export interface Mark {
  group: MarkGroup
  name: string
  w: number
  h: number
  /** Its first colour; null where it has only its own. */
  color: string | null
  paint: Paint
  blend?: Blend
}
const mark = (group: MarkGroup, name: string, w: number, h: number, color: string | null, paint: Paint, blend?: Blend): Mark => ({ group, name, w, h, color, paint, blend })

// ---- A pen: pressure, a little tremble, dry places

type Point = readonly [number, number]
type Path = (t: number) => Point
function stroke(x: Pen, color: string, width: number, path: Path, seed = 1) {
  const n = 220, r = rnd(seed), g = noise(rnd(seed + 5), 64)
  let p = path(0)
  x.save()
  x.strokeStyle = color
  x.lineCap = 'round'
  for (let i = 1; i <= n; i++) {
    const t = i / n, q = path(t), speed = Math.hypot(q[0] - p[0], q[1] - p[1])
    const press = (0.72 + 0.55 * g(t * 9, 3)) * Math.min(1, t * 14 + 0.35, (1 - t) * 12 + 0.2)
    x.lineWidth = Math.max(0.6, width * press * (1 - Math.min(0.35, speed / 60)))
    x.globalAlpha = 1 - 0.25 * Math.max(0, g(t * 34, 9) - 0.55) * 2
    x.beginPath()
    x.moveTo(p[0] + (r() - 0.5) * 0.5, p[1] + (r() - 0.5) * 0.5)
    x.lineTo(q[0], q[1])
    x.stroke()
    p = q
  }
  x.restore()
}
/** A smooth line through points. */
function through(...points: Point[]): Path {
  const n = points.length - 1
  return (t) => {
    const s = Math.min(n - 1, Math.floor(t * n)), u = t * n - s
    const a = points[Math.max(0, s - 1)], b = points[s], c = points[s + 1], d = points[Math.min(n, s + 2)]
    const at = (i: 0 | 1) => 0.5 * (2 * b[i] + (c[i] - a[i]) * u + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * u * u + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * u * u * u)
    return [at(0), at(1)]
  }
}

// ---- Tape

function tapeShape(x: Pen, w: number, h: number, seed: number, jag = 3) {
  const r = rnd(seed)
  x.beginPath()
  x.moveTo(4, 2)
  x.lineTo(w - 4, 1)
  for (let i = 0; i <= 14; i++) x.lineTo(w - 3 - (i % 2 ? r() * jag * 1.6 : 0), 1 + ((h - 2) * i) / 14)
  x.lineTo(4, h - 1)
  for (let i = 14; i >= 0; i--) x.lineTo(3 + (i % 2 ? r() * jag * 1.6 : 0), 1 + ((h - 2) * i) / 14)
  x.closePath()
}
export function tape(x: Pen, w: number, h: number, color: string, strength: number, seed: number, weave: 'crepe' | 'cloth') {
  x.save()
  lift(x, 4, 1.5, '#00000040', () => { tapeShape(x, w, h, seed); x.fillStyle = color; x.globalAlpha = strength; x.fill() })
  tapeShape(x, w, h, seed)
  x.clip()
  const r = rnd(seed + 3)
  if (weave === 'crepe') for (let i = 0; i < w / 1.6; i++) box(x, r() > 0.5 ? '#ffffff20' : '#5a48201c', i * 1.6 + r(), 0, 0.7 + r(), h)
  else {
    for (let i = 0; i < h; i += 2.4) box(x, '#ffffff0d', 0, i, w, 1)
    for (let i = 0; i < w; i += 2.4) box(x, '#0000001f', i, 0, 1, h)
  }
  box(x, shade(x, [0, 0], [0, h], [[0, '#ffffff30'], [0.18, '#ffffff05'], [0.85, '#00000006'], [1, '#00000024']]), 0, 0, w, h)
  for (let i = 0; i < 3; i++) { // creases
    const at = w * (0.15 + r() * 0.7)
    box(x, shade(x, [at - 7, 0], [at + 7, 0], [[0, '#ffffff00'], [0.5, '#ffffff22'], [0.56, '#0000001c'], [1, '#00000000']]), at - 7, 0, 14, h)
  }
  x.restore()
}

// ---- Things

const RED = '#d3301f'
const PRINT_DARK = '#141210'
/** Light over a flat thing, from its upper left corner. */
const sheen = (x: Pen, w: number, h: number, light: string, dark: string, at = 0.4) =>
  box(x, shade(x, [0, 0], [w, h], [[0, light], [at, '#ffffff00'], [1, dark]]), 0, 0, w, h)

const clearTape: Paint = (x, w, h) => {
  tapeShape(x, w, h, 21, 5)
  x.fillStyle = '#fffdf028'
  x.fill()
  x.save()
  x.clip()
  box(x, shade(x, [0, 0], [w, h], [[0, '#ffffff66'], [0.3, '#ffffff12'], [0.55, '#ffffff52'], [0.62, '#ffffff10'], [1, '#ffffff3a']]), 0, 0, w, h)
  x.restore()
  x.strokeStyle = '#ffffff55'
  x.lineWidth = 1
  x.stroke()
}

const tornPaper: Paint = (x, w, h, c) => {
  lift(x, 12, 5, '#00000050', () => { tornPath(x, w, h, 4, 7); x.fillStyle = mix(c, '#ffffff', 0.55); x.fill() })
  inside(x, () => tornPath(x, w, h, 4, 7), () => { x.translate(3, 2.5); tornPath(x, w - 6, h - 6, 9, 7); x.fillStyle = c; x.fill(); lay(x, 'cotton', 0.7, w, h) })
}

const roundLabel: Paint = (x, w, h, c) => {
  const form = () => circle(x, w / 2, h / 2, w / 2 - 6)
  lift(x, 7, 3, '#00000045', () => { form(); x.fillStyle = c; x.fill() })
  inside(x, form, () => { lay(x, 'smooth', 0.7, w, h); sheen(x, w, h, '#ffffff30', '#0000001c', 0.5) })
}

const paperClip: Paint = (x, w, h, c) => {
  const wire = new Path2D('M22 58V150a16 16 0 0 0 32 0V38a22 22 0 0 0-44 0V158a27 27 0 0 0 54 0V62')
  x.lineCap = 'round'
  lift(x, 4, 4, '#00000060', () => { x.strokeStyle = mix(c, '#000000', 0.35); x.lineWidth = 7; x.stroke(wire) })
  x.strokeStyle = c
  x.lineWidth = 5
  x.stroke(wire)
  x.save()
  x.translate(-1, -0.6)
  x.strokeStyle = '#ffffffc0'
  x.lineWidth = 1.5
  x.stroke(wire)
  x.restore()
}

/** The kept part of a ticket: perforated on the left, torn on the right. */
const ticketStub: Paint = (x, w, h, c, facts) => {
  const print = contrast('#16130f', c) > 5 ? '#16130f' : '#fffaf0', day = dayWords(facts.day)
  const form = () => {
    const r = rnd(19), g = noise(rnd(23), 64)
    x.beginPath()
    x.moveTo(8, 8)
    for (let i = 0; i < 12; i++) { x.lineTo(8, 14 + i * 15.2); x.arc(8, 18 + i * 15.2, 4, -Math.PI / 2, Math.PI / 2) }
    x.lineTo(8, h - 8)
    x.lineTo(w - 34, h - 8)
    for (let i = 0; i <= 40; i++) x.lineTo(w - 30 + (g(i / 5, 3) - 0.5) * 36 + (r() - 0.5) * 5, h - 8 - ((h - 16) * i) / 40)
    x.closePath()
  }
  lift(x, 11, 5, '#0000005c', () => { form(); x.fillStyle = mix(c, '#ffffff', 0.7); x.fill() })
  inside(x, form, () => {
    x.translate(-5, 0); form(); x.fillStyle = c; x.fill(); x.translate(5, 0)
    lay(x, 'cotton', 0.8, w, h)
    box(x, print, 28, 22, w, 4)
    drawBlock(x, facts.showName, 'anton', 28, 38, w - 214, 88)
    drawRun(x, facts.venue, 'clean', 28, h - 50, Math.min(24, (w - 214) / widthOf(facts.venue || ' ', 'clean', true)), true)
    drawRun(x, day.long, 'clean', 28, h - 24, 21, true)
    drawRun(x, String(day.date), 'anton', w - 146, 124, 92)
    drawRun(x, day.abbreviation.toUpperCase(), 'narrow', w - 144, 160, 32)
    x.setLineDash([3, 7])
    x.strokeStyle = `${print}90`
    x.lineWidth = 2.5
    x.beginPath(); x.moveTo(w - 164, 28); x.lineTo(w - 164, h - 14); x.stroke()
  })
}

const ticketCorner: Paint = (x, w, h, c, facts) => {
  const print = isDark(c) ? '#ffffff' : '#1d2a52', day = dayWords(facts.day)
  const form = () => {
    const r = rnd(12)
    x.beginPath()
    x.moveTo(10, 10)
    x.lineTo(w - 26, 10)
    for (let i = 0; i <= 26; i++) x.lineTo(w - 24 - i * 6.6 + (r() - 0.5) * 9, 12 + i * 7.6 + (r() - 0.5) * 9)
    x.lineTo(10, h - 14)
    x.closePath()
  }
  lift(x, 10, 5, '#00000058', () => { form(); x.fillStyle = mix(c, '#ffffff', 0.6); x.fill() })
  inside(x, form, () => {
    box(x, c, 0, 0, w - 5, h - 5)
    lay(x, 'cotton', 0.7, w, h)
    box(x, print, 10, 18, w, 5)
    drawRun(x, String(day.date), 'anton', 26, 104, 80)
    drawRun(x, `${day.abbreviation} ${String(day.year).slice(2)}`.toUpperCase(), 'narrow', 27, 134, 23)
  })
}

/** A woven festival band with its sliding clasp. */
const clothBand: Paint = (x, w, h, c, facts) => {
  const print = inkOn(c, '#17130f', 2.8), top = 14, bottom = h - 14, clasp = w - 96
  const form = () => {
    x.beginPath()
    x.moveTo(10, top)
    x.lineTo(w - 10, top)
    for (let i = 0; i < 9; i++) x.lineTo(w - 10 - (i % 2 ? 0 : 5), top + ((bottom - top) * i) / 8)
    x.lineTo(10, bottom)
    for (let i = 8; i >= 0; i--) x.lineTo(10 + (i % 2 ? 0 : 5), top + ((bottom - top) * i) / 8)
    x.closePath()
  }
  lift(x, 9, 5, '#00000062', () => { form(); x.fillStyle = c; x.fill() })
  inside(x, form, () => {
    box(x, print, 0, top + 6, w, 3.5)
    box(x, print, 0, bottom - 9.5, w, 3.5)
    drawBandName(x, facts.showName, 38, h / 2, w - 300, 44)
    drawRun(x, dayWords(facts.day).short, 'narrow', w - 250, h / 2 + 10, 28)
    for (let i = 0; i < w; i += 3) box(x, i % 6 ? '#ffffff16' : '#0000002b', i, 0, 1.5, h)
    for (let i = 0; i < h; i += 3) box(x, '#00000016', 0, i, w, 1.3)
    box(x, shade(x, [0, top], [0, bottom], [[0, '#ffffff3c'], [0.3, '#ffffff00'], [1, '#00000050']]), 0, 0, w, h)
  })
  const metal = () => { x.beginPath(); x.roundRect(clasp, 6, 46, h - 12, 9); x.fill() }
  lift(x, 7, 4, '#00000080', () => { x.fillStyle = '#1b1c20'; metal() })
  x.fillStyle = shade(x, [clasp, 0], [clasp + 46, 0], [[0, '#ffffff3a'], [0.3, '#ffffff08'], [1, '#00000040']])
  metal()
}

const paperBand: Paint = (x, w, h, c, facts) => {
  const print = isDark(c) ? '#ffffff' : PRINT_DARK
  const form = () => {
    x.beginPath()
    x.moveTo(8, 8)
    x.lineTo(w - 40, 8)
    x.arc(w - 40, h / 2, h / 2 - 8, -Math.PI / 2, Math.PI / 2)
    x.lineTo(8, h - 8)
    for (let i = 0; i < 6; i++) x.lineTo(8 + (i % 2 ? 0 : 7), h - 8 - ((h - 16) * (i + 1)) / 6)
    x.closePath()
  }
  lift(x, 8, 4, '#00000055', () => { form(); x.fillStyle = c; x.fill() })
  inside(x, form, () => {
    lay(x, 'smooth', 0.9, w, h)
    for (let i = 0; i < 5; i++) box(x, print, 22 + i * 13, 8, 6, h - 16)
    drawBandName(x, facts.showName, 108, h / 2, w - 330, 40)
    x.textAlign = 'right'
    drawRun(x, dayWords(facts.day).short, 'mono', w - 80, h / 2 + 10, 28)
    x.textAlign = 'left'
    box(x, shade(x, [0, 0], [0, h], [[0, '#ffffff4d'], [0.4, '#ffffff00'], [1, '#00000030']]), 0, 0, w, h)
  })
  circle(x, w - 40, h / 2, 9)
  x.fillStyle = '#00000040'
  x.fill()
}

const clothPass: Paint = (x, w, h, c, facts) => {
  const print = inkOn(c), day = dayWords(facts.day), form = () => { x.beginPath(); x.roundRect(8, 8, w - 16, h - 16, 14) }
  lift(x, 11, 5, '#00000060', () => { form(); x.fillStyle = c; x.fill() })
  inside(x, form, () => {
    x.save()
    x.globalAlpha = 0.16
    x.strokeStyle = print
    x.lineWidth = 9
    for (let i = 0; i < 9; i++) { circle(x, w * 0.8, h * 0.78, 14 + i * 24); x.stroke() }
    x.restore()
    x.fillStyle = print
    drawBlock(x, facts.showName, 'anton', 28, 34, w - 56, 150)
    drawRun(x, String(day.date), 'wide', 26, h - 72, 74)
    drawRun(x, `${day.abbreviation} ${day.year}`, 'clean', 28, h - 36, 24, true)
    lay(x, 'linen', 0.8, w, h)
    sheen(x, w, h, '#ffffff33', '#0000002c')
  })
}

/** Who played, by hand on a scrap of paper. */
const setListScrap: Paint = (x, w, h, c, facts) => {
  lift(x, 12, 6, '#00000058', () => { tornPath(x, w, h, 23, 6); x.fillStyle = '#ffffff'; x.fill() })
  inside(x, () => tornPath(x, w, h, 23, 6), () => {
    box(x, c, 0, 0, w, h)
    lay(x, 'cotton', 0.6, w, h)
    box(x, shade(x, [0, h / 2 - 16], [0, h / 2 + 16], [[0, '#00000000'], [0.48, '#0000001f'], [0.52, '#ffffffaa'], [1, '#ffffff00']]), 0, h / 2 - 16, w, 32)
    const names = billOf(facts.artists, 7), widest = Math.min(58, ...names.map((name) => (w - 70) / widthOf(name, 'marker')))
    x.translate(34, 40)
    x.rotate(-0.02)
    // One line for each name while that stays readable; a longer name takes two.
    drawText(x, { id: '', kind: 'text', x: 0, y: 0, rot: 0, runs: [{ t: names.join('\n') }], font: 'marker', fit: 'shrink', max: widest > 32 ? widest : 58, min: 20, w: w - 62, h: h - 78, lh: 1.16, color: '#16151a' }, (color) => color)
  })
}

const coatCheckTag: Paint = (x, w, h, c, facts) => {
  const print = inkOn(c), day = dayWords(facts.day), number = String(day.month * 100 + day.date)
  const form = () => { x.beginPath(); x.moveTo(42, 8); x.lineTo(w - 42, 8); x.lineTo(w - 10, 52); x.lineTo(w - 10, h - 10); x.lineTo(10, h - 10); x.lineTo(10, 52); x.closePath() }
  lift(x, 10, 5, '#00000058', () => { form(); x.fillStyle = c; x.fill() })
  inside(x, form, () => lay(x, 'cotton', 0.9, w, h))
  circle(x, w / 2, 38, 14)
  x.fillStyle = '#efe6d2'
  x.fill()
  punch(x, w / 2, 38, 8)
  x.fillStyle = print
  x.textAlign = 'center'
  drawRun(x, number, 'anton', w / 2, 178, Math.min(112, (w - 36) / widthOf(number, 'anton')))
  x.textAlign = 'left'
  box(x, print, 28, 202, w - 56, 4)
  box(x, print, 28, 214, w - 56, 2)
}
function punch(x: Pen, cx: number, cy: number, r: number) {
  x.save()
  x.globalCompositeOperation = 'destination-out'
  circle(x, cx, cy, r)
  x.fill()
  x.restore()
}

const earplugs: Paint = (x, w, h, c) => {
  const plug = new Path2D('M-20 52V-18C-20 -48 -13 -60 0 -60C13 -60 20 -48 20 -18V52C20 58 -20 58 -20 52Z')
  for (const [cx, cy, turn] of [[66, 88, -0.5], [146, 80, 0.75]]) {
    const r = rnd(4)
    x.save()
    x.translate(cx, cy)
    x.rotate(turn)
    lift(x, 10, 6, '#00000060', () => { x.fillStyle = c; x.fill(plug) })
    x.clip(plug)
    box(x, shade(x, [-20, 0], [20, 0], [[0, mix(c, '#ffffff', 0.5)], [0.35, c], [1, mix(c, '#000000', 0.4)]]), -24, -64, 48, 124)
    for (let i = 0; i < 150; i++) {
      x.fillStyle = r() > 0.5 ? '#ffffff30' : '#0000001c'
      circle(x, -20 + r() * 40, -60 + r() * 118, 0.6 + r() * 1.5)
      x.fill()
    }
    x.restore()
  }
}

const glowStick: Paint = (x, w, h, c) => {
  const y = h / 2, line = (from: number, to: number) => { x.beginPath(); x.moveTo(from, y); x.lineTo(to, y); x.stroke() }
  x.lineCap = 'round'
  x.save()
  x.shadowColor = c
  x.shadowBlur = 20 * scaleOf(x)
  x.strokeStyle = c
  x.lineWidth = 17
  line(34, w - 60)
  x.restore()
  x.strokeStyle = shade(x, [0, y - 9], [0, y + 9], [[0, '#ffffffb0'], [0.35, '#ffffffe0'], [1, mix(c, '#003018', 0.25)]])
  x.lineWidth = 11
  line(36, w - 62)
  x.fillStyle = x.strokeStyle = '#f2f4ef'
  x.beginPath(); x.roundRect(w - 62, y - 10, 34, 20, 6); x.fill()
  x.lineWidth = 4
  circle(x, w - 19, y, 8)
  x.stroke()
}

const plectrum: Paint = (x, w, h, c) => {
  const form = new Path2D('M75 8C118 8 142 22 142 48C142 88 104 162 75 162C46 162 8 88 8 48C8 22 32 8 75 8Z'), r = rnd(8)
  lift(x, 12, 6, '#00000066', () => { x.fillStyle = c; x.fill(form) })
  x.save()
  x.clip(form)
  noise(r, 64) // the numbers before the clouds of the shell
  for (let i = 0; i < 90; i++) {
    const a = r() * w, b = r() * h, size = 10 + r() * 34, cloud = x.createRadialGradient(a, b, 0, a, b, size), dark = r() > 0.42
    cloud.addColorStop(0, dark ? '#1c080260' : `${mix(c, '#ffd27a', 0.7)}70`)
    cloud.addColorStop(1, dark ? '#1c080200' : '#ffd27a00')
    box(x, cloud, a - size, b - size, 2 * size, 2 * size)
  }
  box(x, shade(x, [20, 10], [110, 130], [[0, '#ffffffa0'], [0.24, '#ffffff14'], [0.5, '#ffffff00'], [1, '#00000050']]), 0, 0, w, h)
  x.strokeStyle = '#ffffff50'
  x.lineWidth = 5
  x.stroke(form)
  x.restore()
}

const mirrorBall: Paint = (x, w, h) => {
  const R = 108, cx = w / 2, cy = h / 2 + 14, r = rnd(5), rows = 20
  x.strokeStyle = '#8d8f98'
  x.lineWidth = 2
  x.beginPath(); x.moveTo(cx, 0); x.lineTo(cx, cy - R); x.stroke()
  lift(x, 14, 8, '#00000060', () => { circle(x, cx, cy, R); x.fillStyle = '#2b2d36'; x.fill() })
  for (let j = 0; j < rows; j++) {
    const a0 = -Math.PI / 2 + (Math.PI * j) / rows, a1 = a0 + Math.PI / rows * 0.88, tiles = Math.max(4, Math.round(38 * Math.cos((a0 + a1) / 2)))
    for (let i = 0; i < tiles; i++) {
      const b0 = -Math.PI / 2 + (Math.PI * i) / tiles, b1 = b0 + (Math.PI / tiles) * 0.87, a = (a0 + a1) / 2, b = (b0 + b1) / 2
      const light = 60 + 150 * Math.max(0, Math.cos(a + 0.7) * Math.cos(b + 0.7)) ** 2 + r() * 70 * Math.cos(b) + (r() > 0.94 ? 110 : 0), tint = r()
      x.fillStyle = `rgb(${light + (tint < 0.2 ? 22 : 0)},${light + 2},${light + (tint > 0.7 ? 30 : 9)})`
      x.beginPath()
      for (const [up, along] of [[a0, b0], [a0, b1], [a1, b1], [a1, b0]]) x.lineTo(cx + R * Math.cos(up) * Math.sin(along), cy + R * Math.sin(up))
      x.fill()
    }
  }
  const light = x.createRadialGradient(cx - 36, cy - 40, 8, cx, cy, R)
  light.addColorStop(0, '#ffffff66')
  light.addColorStop(0.35, '#ffffff00')
  light.addColorStop(1, '#0a0a14b0')
  x.fillStyle = light
  circle(x, cx, cy, R)
  x.fill()
  x.fillStyle = '#ffffff'
  for (const [dx, dy, s] of [[-44, -50, 30], [38, 10, 15]]) { // two sparkles
    x.save()
    x.translate(cx + dx, cy + dy)
    x.beginPath()
    x.moveTo(0, -s)
    for (const [ex, ey] of [[s, 0], [0, s], [-s, 0], [0, -s]]) x.quadraticCurveTo(0, 0, ex, ey)
    x.fill()
    x.restore()
  }
}

export function grooves(x: Pen, cx: number, cy: number, from: number, to: number, step: number) {
  const ring = (r: number) => { circle(x, cx, cy, r); x.stroke() }
  x.save()
  for (let r = from; r < to; r += step) {
    x.strokeStyle = `rgba(255,255,255,${0.03 + (Math.sin(r * 0.31) * 0.5 + 0.5) * 0.05})`
    x.lineWidth = step * 0.42
    ring(r)
  }
  x.strokeStyle = '#00000090'
  x.lineWidth = step * 1.6
  for (const at of [0.3, 0.62]) ring(from + (to - from) * at)
  x.beginPath(); x.arc(cx, cy, to, 0, 7); x.arc(cx, cy, from, 0, 7, true); x.clip()
  if ('createConicGradient' in x) for (const start of [-0.75, 2.39]) { // the light a record throws back
    const light = x.createConicGradient(start, cx, cy)
    for (const [at, color] of [[0, '#ffffff00'], [0.045, '#ffffff36'], [0.07, '#ffffff1a'], [0.1, '#ffffff30'], [0.16, '#ffffff00'], [1, '#ffffff00']] as const) light.addColorStop(at, color)
    box(x, light, cx - to, cy - to, 2 * to, 2 * to)
  }
  x.restore()
}
const record: Paint = (x, w, _h, c) => {
  const o = w / 2
  lift(x, 14, 7, '#00000070', () => { circle(x, o, o, o - 10); x.fillStyle = '#101012'; x.fill() })
  grooves(x, o, o, 58, o - 14, 2.3)
  circle(x, o, o, 50)
  x.fillStyle = c
  x.fill()
  circle(x, o, o, 47)
  x.strokeStyle = '#00000030'
  x.lineWidth = 1
  x.stroke()
  punch(x, o, o, 6)
}

const lightLeak: Paint = (x, w, h, c) => {
  const beam = (y: number, r: number, color: string, strength: number, narrow: number) => {
    const light = x.createRadialGradient(0, 0, 0, 0, 0, r), tone = rgb(color).join()
    for (let i = 0; i <= 8; i++) light.addColorStop(i / 8, `rgba(${tone},${strength * Math.cos((i / 8) * Math.PI / 2) ** 2})`)
    x.save()
    x.translate(w / 2, y)
    x.scale(narrow, 1)
    box(x, light, -r, -r, 2 * r, 2 * r)
    x.restore()
  }
  beam(h / 2, h / 2, c, 0.85, 0.32)
  beam(h * 0.46, h * 0.36, mix(c, '#ffe08a', 0.7), 0.8, 0.13)
}

const CONFETTI = ['#f2c14a', '#e2542f', '#f7f1e2', '#2f5fc4', '#d9d3c4', '#c22a4a']
const confetti: Paint = (x, w, h) => {
  const r = rnd(77)
  for (let i = 0; i < 120; i++) {
    const z = r(), s = 6 + z * z * 24
    x.save()
    x.translate(20 + r() * (w - 40), 20 + r() * (h - 40))
    x.rotate(r() * 6.3)
    x.scale(1, 0.3 + r() * 0.7)
    lift(x, 3, 2, '#00000040', () => box(x, CONFETTI[i % 6], -s / 2, -s * 0.75, s, s * 1.5))
    box(x, '#ffffff38', -s / 2, -s * 0.75, s, s * 0.7)
    x.restore()
  }
}

const dust: Paint = (x, w, h, c) => {
  const r = rnd(9)
  x.strokeStyle = x.fillStyle = c
  for (let i = 0; i < 260; i++) { x.globalAlpha = 0.15 + r() * 0.5; circle(x, r() * w, r() * h, 0.6 + r() ** 5 * 5); x.fill() }
  x.lineCap = 'round'
  for (let i = 0; i < 26; i++) {
    x.globalAlpha = 0.12 + r() * 0.35
    x.lineWidth = 0.7 + r() * 1.4
    const a = r() * w, b = r() * h, l = 30 + r() ** 2 * 320, t = r() * 6.3
    x.beginPath(); x.moveTo(a, b)
    x.quadraticCurveTo(a + Math.cos(t) * l * 0.5 + r() * 20, b + Math.sin(t) * l * 0.5, a + Math.cos(t + 0.2) * l, b + Math.sin(t + 0.2) * l)
    x.stroke()
  }
}

// ---- What there is, in the order it is offered

export const MARKS: Readonly<Record<string, Mark>> = {
  masking: mark('Tape and paper', 'Masking tape', 300, 74, '#e9d9ae', (x, w, h, c) => tape(x, w, h, c, 0.9, 3, 'crepe')),
  gaffer: mark('Tape and paper', 'Gaffer tape', 300, 80, '#1d1d20', (x, w, h, c) => tape(x, w, h, c, 0.97, 8, 'cloth')),
  clear: mark('Tape and paper', 'Clear tape', 260, 74, null, clearTape),
  torn: mark('Tape and paper', 'Torn paper', 420, 180, '#f3eee2', tornPaper),
  dot: mark('Tape and paper', 'Round label', 170, 170, '#e2542f', roundLabel),
  clip: mark('Tape and paper', 'Paper clip', 74, 200, '#a9b0ba', paperClip),
  ring: mark('Pen', 'Circle', 360, 200, RED, (x, w, h, c) => stroke(x, c, 9, (t) => {
    const a = -2.1 + t * 7, k = 1 - t * 0.09
    return [w / 2 + Math.cos(a) * (w / 2 - 14) * k, h / 2 + 3 + Math.sin(a) * (h / 2 - 13) * (0.93 + t * 0.07) + t * 7 - 4]
  }, 5), 'multiply'),
  underline: mark('Pen', 'Underline', 380, 56, RED, (x, w, _h, c) => {
    stroke(x, c, 9, through([8, 22], [120, 14], [260, 13], [w - 10, 18]), 7)
    stroke(x, c, 7, through([w - 14, 24], [230, 32], [60, 42], [140, 44], [300, 38]), 9)
  }, 'multiply'),
  arrow: mark('Pen', 'Arrow', 260, 170, RED, (x, _w, _h, c) => {
    stroke(x, c, 9, through([10, 24], [40, 110], [130, 146], [236, 98]), 11)
    stroke(x, c, 9, through([190, 74], [222, 88], [240, 97], [222, 122], [205, 150]), 12)
  }, 'multiply'),
  cross: mark('Pen', 'Cross', 130, 130, RED, (x, _w, _h, c) => {
    stroke(x, c, 14, through([14, 18], [60, 62], [114, 116]), 3)
    stroke(x, c, 14, through([112, 14], [66, 60], [16, 114]), 4)
  }, 'multiply'),
  tally: mark('Pen', 'Tally', 190, 150, RED, (x, _w, _h, c) => {
    for (let i = 0; i < 4; i++) stroke(x, c, 11, through([34 + i * 38, 12 + (i % 2) * 4], [31 + i * 38, 70], [30 + i * 38, 138 - (i % 3) * 4]), 20 + i)
    stroke(x, c, 11, through([8, 116], [90, 78], [182, 34]), 26)
  }, 'multiply'),
  scribble: mark('Pen', 'Scribble', 320, 110, RED, (x, w, h, c) => stroke(x, c, 7, (t) => (
    [14 + t * (w - 34) + Math.sin(t * 50) * 9, h / 2 + Math.sin(t * 50 + 1.4) * (h / 2 - 12) * (0.7 + 0.3 * Math.sin(t * 9))]), 15), 'multiply'),
  star: mark('Pen', 'Star', 150, 150, RED, (x, w, h, c) => {
    const corner = (i: number): Point => { const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5; return [w / 2 + Math.cos(a) * 60, h / 2 + 4 + Math.sin(a) * 60] }
    for (let i = 0; i < 5; i++) stroke(x, c, 8, through(corner(i), corner(i + 1)), 40 + i)
  }, 'multiply'),
  ticket: mark('Keepsakes', 'Torn ticket', 460, 210, '#f0a63a', ticketStub),
  corner: mark('Keepsakes', 'Ticket corner', 230, 230, '#e9e2d0', ticketCorner),
  band: mark('Keepsakes', 'Cloth wristband', 620, 96, '#c42a3a', clothBand),
  tyvek: mark('Keepsakes', 'Paper wristband', 600, 78, '#c8f04a', paperBand),
  pass: mark('Keepsakes', 'Cloth pass', 250, 330, '#2f4bd8', clothPass),
  scrap: mark('Keepsakes', 'Set list scrap', 330, 400, '#f7f4ec', setListScrap),
  tag: mark('Keepsakes', 'Coat check tag', 170, 250, '#d8432b', coatCheckTag),
  plugs: mark('Keepsakes', 'Earplugs', 210, 170, '#ff8a1f', earplugs),
  glowstick: mark('Keepsakes', 'Glow stick', 360, 80, '#3df0a0', glowStick),
  plectrum: mark('Keepsakes', 'Plectrum', 150, 170, '#a8521c', plectrum),
  ball: mark('Keepsakes', 'Mirror ball', 240, 260, null, mirrorBall),
  record: mark('Keepsakes', 'Record', 300, 300, '#d8432b', record),
  leak: mark('Light', 'Light leak', 620, 900, '#ff6a2a', lightLeak, 'screen'),
  confetti: mark('Light', 'Confetti', 620, 620, null, confetti),
  dust: mark('Light', 'Dust and scratches', 1080, 1350, '#ffffff', dust, 'screen'),
}

/** Short notes by hand, chosen by the member and never by themselves. Each is ordinary text afterwards and can be rewritten. */
export const NOTES = [
  { words: 'Encore!', font: 'marker', size: 104, rot: -6 }, { words: 'front row', font: 'pen', size: 104, rot: -4 }, { words: 'we were here', font: 'pen', size: 96, rot: 3 },
  { words: 'so loud', font: 'marker', size: 96, rot: 5 }, { words: 'this song!', font: 'pen', size: 104, rot: -5 }, { words: 'best night', font: 'marker', size: 88, rot: -3 },
  { words: 'still ringing', font: 'pen', size: 92, rot: 4 }, { words: 'again, please', font: 'pen', size: 92, rot: -3 },
] as const
