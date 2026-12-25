// Draws a Passport stamp: crisp black art on a canvas, then ink on paper (soft rough edges, uneven pressure, dry specks). Everything is
// decided by the stamp's spec (lib/passport-stamps.ts); a venue's name, city code and date are only ever drawn as text on the canvas or
// set as a text node, never as markup.

import { stampDate, type BookStamp } from '@/lib/passport-book'
import { drawsByLetter, graphemes, layoutArc, layoutName, plainName, type NameRoom } from '@/lib/passport-lettering'
import { insetOutline, outlinePath, STAMP_OUTLINES, type StampOrnament, type StampShape, type StampSpec } from '@/lib/passport-stamps'

const TAU = Math.PI * 2
/** Side of the square a stamp is drawn in, in page units. */
export const STAMP_BOX = 192

/** The CSS family of each lettering face, from next/font. */
export interface StampFonts { sans: string; slab: string }

interface Face { family: string; cap: number; spacing: number }
const FALLBACK = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif'
const facesOf = (fonts: StampFonts): Record<StampSpec['face'], Face> => ({
  sans: { family: `${fonts.sans}, ${FALLBACK}`, cap: 0.7, spacing: 0.045 },
  slab: { family: `${fonts.slab}, ${FALLBACK}`, cap: 0.65, spacing: 0.02 },
})

/** A small repeatable random generator, so a stamp's wear is the same every time. */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let meter: CanvasRenderingContext2D | null = null
/** Width of a text at size 1, with letter spacing. */
function widthOf(text: string, face: Face, spacing = face.spacing): number {
  meter ??= document.createElement('canvas').getContext('2d')
  if (!meter) return text.length * 0.5
  meter.font = `700 100px ${face.family}`
  return meter.measureText(text).width / 100 + (drawsByLetter(text) ? spacing * (graphemes(text).length - 1) : 0)
}

/** Room for the name in the dotted outline of a venue not visited yet: its centre, and the widths of its first and last line. */
const PLANNED_ROOM: Record<StampShape, readonly [y: number, first: number, last: number]> = {
  circle: [0, 118, 118], oval: [0, 122, 118], rect: [0, 138, 138], hexagon: [0, 130, 130], octagon: [0, 128, 128], triangle: [34, 98, 112],
  pick: [-28, 124, 104], arch: [16, 106, 106], shield: [-14, 116, 112], ticket: [0, 104, 104],
}

function drawCrisp(c: CanvasRenderingContext2D, stamp: BookStamp, faces: Record<StampSpec['face'], Face>) {
  const { spec, code } = stamp
  const face = faces[spec.face], sans = faces.sans
  const outline = STAMP_OUTLINES[spec.shape]
  const NAME = plainName(stamp.name).toLocaleUpperCase('en-US')
  const { monthDay, year } = stampDate(stamp.shows[0].printed)
  const day = monthDay.toUpperCase()
  const date = `${day} ${year}`
  const path = (inset: number) => new Path2D(outlinePath(insetOutline(outline, inset)))
  const ring = (inset: number, width: number) => { c.lineWidth = width; c.stroke(path(inset + width / 2)) }
  const rule = (x0: number, x1: number, y: number, width = 1.1) => { c.fillRect(x0, y - width / 2, x1 - x0, width) }
  /** Centred on x, its capitals centred on y. */
  const put = (text: string, x: number, y: number, size: number, f = face, spacing = f.spacing) => {
    c.font = `700 ${size}px ${f.family}`
    c.textAlign = 'left'
    let at = x - widthOf(text, f, spacing) * size / 2
    if (!drawsByLetter(text)) { c.fillText(text, at, y + size * f.cap / 2); return }
    for (const letter of graphemes(text)) { c.fillText(letter, at, y + size * f.cap / 2); at += (widthOf(letter, f, 0) + spacing) * size }
  }
  /** The city code: at most this wide, for a code in a wide script. */
  const putCode = (x: number, y: number, size: number, spacing: number, room: number) => put(code, x, y, Math.min(size, room / widthOf(code, sans, spacing)), sans, spacing)
  /** The whole date on one line, at most this wide ("NOV 28 2026" is a third wider than "JUN 2 2023"). */
  const putDate = (x: number, y: number, size: number, room: number, spacing = sans.spacing) => put(date, x, y, Math.min(size, room / widthOf(date, sans, spacing)), sans, spacing)
  const name = (y: number, first: number, last: number, height: number, max: number, maxOne: number) => {
    const room: NameRoom = { first, last, max, maxOne, height }
    const { size, lines } = layoutName(NAME, (text) => widthOf(text, face), room)
    lines.forEach((line, i) => put(line, 0, y - (lines.length - 1) * size / 2 + i * size, size))
  }
  const cut = (draw: () => void) => { c.globalCompositeOperation = 'destination-out'; draw(); c.globalCompositeOperation = 'source-over' }
  const clip = (inset: number, draw: () => void) => { c.save(); c.clip(path(inset)); draw(); c.restore() }

  /** Text on an ellipse; the top reads clockwise, the bottom left to right under the centre. Returns half the angle it takes. */
  const arc = (text: string, rx: number, ry: number, max: number, bottom: boolean, sweep: number, f = face, spacing = 0.08): number => {
    const STEPS = 720, middle = bottom ? Math.PI / 2 : -Math.PI / 2, direction = bottom ? -1 : 1
    const at = (t: number) => [Math.cos(t) * rx, Math.sin(t) * ry] as const
    const lengths = [0]
    for (let i = 1; i <= STEPS; i++) {
      const a = at(middle + (i - 1) / STEPS * Math.PI), b = at(middle + i / STEPS * Math.PI)
      lengths.push(lengths[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1]))
    }
    const angle = (s: number) => {
      const q = Math.abs(s)
      let i = 1
      while (i < STEPS && lengths[i] < q) i++
      return middle + Math.sign(s) * direction * (i - 1 + (q - lengths[i - 1]) / (lengths[i] - lengths[i - 1])) / STEPS * Math.PI
    }
    const line = layoutArc(text, (part) => widthOf(part, f, spacing), lengths[Math.round(sweep / 360 * STEPS)] * 2, max)
    const { size } = line
    const whole = widthOf(line.text, f, spacing) * size
    const stand = (s: number, draw: () => void) => {
      const t = angle(s), p = at(t)
      c.save(); c.translate(p[0], p[1]); c.rotate(Math.atan2(Math.cos(t) * ry, -Math.sin(t) * rx) + (bottom ? Math.PI : 0)); draw(); c.restore()
    }
    c.font = `700 ${size}px ${f.family}`
    if (drawsByLetter(line.text)) {
      c.textAlign = 'center'
      let s = -whole / 2
      for (const letter of graphemes(line.text)) { const w = widthOf(letter, f, 0) * size; stand(s + w / 2, () => c.fillText(letter, 0, 0)); s += w + spacing * size }
    } else {
      // Joined scripts keep their shapes: the whole word is drawn once per narrow slice, and only that slice of it shows.
      c.textAlign = 'left'
      for (let s = -whole / 2; s < whole / 2; s += 1.5) {
        stand(s + 0.75, () => { c.beginPath(); c.rect(-0.85, -size * 1.3, 1.7, size * 2); c.clip(); c.fillText(line.text, -s - 0.75 - whole / 2, 0) })
      }
    }
    return Math.abs(angle(whole / 2) - middle)
  }

  const ornament = (x: number, y: number, w: number, kind: StampOrnament = spec.ornament) => {
    const r = random(spec.seed)
    if (kind === 'bars') { const n = Math.max(3, Math.round(w / 4.4)); for (let i = 0; i < n; i++) { const h = 3.5 + r() * 8; c.fillRect(x - w / 2 + i * w / n + 0.8, y - h / 2, w / n - 1.6, h) } }
    if (kind === 'wave') {
      c.lineWidth = 1.5
      for (const o of [-2.6, 2.6]) { c.beginPath(); for (let i = 0; i <= 40; i++) c.lineTo(x - w / 2 + w * i / 40, y + o + Math.sin(i / 40 * TAU * Math.max(1.5, w / 14)) * 1.9); c.stroke() }
    }
    if (kind === 'dots') { const n = Math.max(3, Math.round(w / 8)); for (let i = 0; i < n; i++) { c.beginPath(); c.arc(x - w / 2 + (i + 0.5) * w / n, y, 1.9, 0, TAU); c.fill() } }
    if (kind === 'star') {
      for (const o of w > 26 ? [-w / 3, 0, w / 3] : [0]) {
        c.beginPath()
        for (let i = 0; i < 10; i++) { const q = i % 2 ? 2.4 : 5.8, a = -Math.PI / 2 + i * Math.PI / 5; c.lineTo(x + o + Math.cos(a) * q, y + Math.sin(a) * q) }
        c.fill()
      }
    }
  }

  /** Whether the name can stand on a curve this long at a size that is easy to read. A longer one is set in the middle instead. */
  const curves = (length: number) => length / widthOf(NAME, face, 0.08) >= 10.5
  const templates: Record<StampShape, () => void> = {
    circle() {
      if (!curves(119)) {
        ring(0, 3.2); ring(5.2, 1); putCode(0, -53, 18, 0.16, 50); rule(-48, 48, -38, 1.2); name(-7, 126, 126, 52, 27, 25); rule(-58, 58, 25, 1.2); put(day, 0, 39, 20, sans); put(year, 0, 58, 14, sans, 0.1)
        return
      }
      ring(0, 3.2); ring(5.2, 1); ring(28, 1.1)
      const half = arc(NAME, 58, 58, 17.5, false, 118)
      const low = arc(code, 68.5, 68.5, 17.5, true, 40, sans, 0.16)
      const gap = Math.PI - half - low
      if (gap > 0.28) for (const s of [1, -1]) { const a = -Math.PI / 2 + s * (half + gap / 2); ornament(Math.cos(a) * 63, Math.sin(a) * 63, 10, 'star') }
      put(day, 0, -12, 32, sans); rule(-37, 37, 7.5, 1.4); put(year, 0, 25, 23, sans, 0.1)
    },
    oval() {
      if (!curves(105)) {
        ring(0, 3); ring(4.8, 1); putCode(0, -40, 14, 0.16, 46); name(-7, 116, 134, 44, 25, 23); rule(-60, 60, 20, 1.2); putDate(0, 34, 18, 88)
        return
      }
      ring(0, 3); ring(4.8, 1); ring(24, 1)
      const half = arc(NAME, 62, 40.5, 16, false, 105)
      arc(code, 70.5, 48.5, 15, true, 34, sans, 0.16)
      put(day, 0, -9.5, 26, sans); put(year, 0, 14.5, 18, sans, 0.12)
      if (half < 1.5) for (const s of [1, -1]) ornament(s * 68, 6, 8, 'star')
    },
    rect() {
      ring(0, 3); clip(6, () => c.fillRect(-90, 18, 180, 60)); ring(6, 1.1)
      name(-16, 130, 130, 58, 30, 30)
      cut(() => { putDate(-20, 33.5, 20, 94); c.fillRect(33, 20, 1.6, 27); putCode(55, 33.5, 20, 0.06, 36) })
    },
    hexagon() {
      ring(0, 3.2); ring(6, 1.1); putCode(0, -52, 17, 0.16, 46); ornament(-32, -52, 14); ornament(32, -52, 14)
      rule(-58, 58, -36, 1.2); name(-5, 128, 128, 54, 30, 26); rule(-60, 60, 27, 1.2); putDate(0, 44, 20, 104, 0.035)
    },
    octagon() {
      ring(0, 1.2); ring(4, 3); name(-34, 82, 116, 46, 25, 23)
      clip(7, () => c.fillRect(-90, -9, 180, 33)); cut(() => putDate(0, 7.8, 27, 132))
      putCode(0, 41, 20, 0.16, 90); ornament(0, 59, 34)
    },
    ticket() {
      ring(0, 2.8)
      for (let y = -36; y <= 36; y += 6.2) { c.beginPath(); c.arc(42, y, 1.25, 0, TAU); c.fill() }
      c.lineWidth = 1; c.strokeRect(-75.5, -43.5, 105, 87)
      c.save(); c.translate(-24, 0); name(-14, 97, 97, 48, 27, 25); rule(-46, 46, 14, 1.2); putDate(0, 29, 21, 95); c.restore()
      c.save(); c.translate(64, 0); c.rotate(Math.PI / 2); putCode(0, 0, 30, 0.12, 80); c.restore()
    },
    shield() {
      ring(0, 3); clip(6, () => c.fillRect(-90, -90, 180, 45)); ring(6, 1.1)
      cut(() => { putCode(0, -57, 21, 0.16, 58); ornament(-42, -57, 20); ornament(42, -57, 20) })
      name(-15, 112, 112, 50, 27, 25); rule(-52, 52, 14, 1.2); put(day, 0, 31, 24, sans); put(year, 0, 53, 18, sans, 0.08)
    },
    triangle() {
      ring(0, 3); ring(5.6, 1); putCode(0, -40, 15.5, 0.06, 28); put(day, 0, -19, 20, sans, 0.03); put(year, 0, 1, 17, sans, 0.1); rule(-42, 42, 14, 1.2)
      name(37, 98, 126, 40, 21, 21)
    },
    arch() {
      ring(0, 3); ring(5.6, 1)
      clip(8, () => {
        c.lineWidth = 1.5
        for (let i = 0; i <= 14; i++) { const a = Math.PI + i / 14 * Math.PI; c.beginPath(); c.moveTo(Math.cos(a) * 33, -14 + Math.sin(a) * 33); c.lineTo(Math.cos(a) * 70, -14 + Math.sin(a) * 70); c.stroke() }
      })
      c.lineWidth = 1.3; c.beginPath(); c.arc(0, -14, 30, Math.PI, 0); c.stroke(); putCode(0, -25, 20, 0.08, 46); rule(-58, 58, -11.5, 1.3)
      name(19, 108, 108, 52, 29, 26); clip(8, () => c.fillRect(-90, 48, 180, 40)); cut(() => putDate(0, 60, 19, 110))
    },
    pick() {
      ring(0, 3.2); ring(6, 1.1); name(-35, 108, 116, 46, 25, 25); rule(-55, 55, -9, 1.2); put(day, 0, 8, 22, sans); put(year, 0, 28, 17, sans, 0.1)
      putCode(0, 49, 15.5, 0.08, 38)
    },
  }
  templates[spec.shape]()
}

/** Smooth value noise on a repeating n by n grid. */
export function noiseField(r: () => number, n: number): (x: number, y: number) => number {
  const grid = new Float32Array(n * n)
  for (let i = 0; i < grid.length; i++) grid[i] = r()
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y)
    let fx = x - xi, fy = y - yi
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    const X = xi % n, Y = yi % n, X1 = (X + 1) % n, Y1 = (Y + 1) % n
    const a = grid[Y * n + X], b = grid[Y * n + X1], c = grid[Y1 * n + X], d = grid[Y1 * n + X1]
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
  }
}

/** Turns the crisp art into ink, a few rows at a time so that a turning page is never held up. */
function* ink(c: CanvasRenderingContext2D, side: number, scale: number, spec: StampSpec): Generator<void, void> {
  const image = c.getImageData(0, 0, side, side), pixels = image.data, r = random(spec.seed)
  let alpha = new Float32Array(side * side)
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] / 255
  for (const step of [1, side]) {
    const soft = new Float32Array(side * side)
    for (let i = step; i < alpha.length - step; i++) soft[i] = (alpha[i - step] + alpha[i] * 1.6 + alpha[i + step]) / 3.6
    alpha = soft
    yield
  }
  const big = noiseField(r, 16), mid = noiseField(r, 64), fine = noiseField(r, 128)
  const direction = r() * TAU, dx = Math.cos(direction) / side, dy = Math.sin(direction) / side
  const [red, green, blue] = spec.ink.rgb
  for (let y = 0, i = 0; y < side; y++) {
    if (y % 24 === 23) yield
    for (let x = 0; x < side; x++, i++) {
      const v = alpha[i], k = i * 4
      if (v < 0.02) { pixels[k + 3] = 0; continue }
      const m = mid(x / (scale * 1.5), y / (scale * 1.5)), f = fine(x / (scale * 0.55), y / (scale * 0.55)), b = big(x / (scale * 26) + 3, y / (scale * 26) + 3)
      const edge = Math.max(0, Math.min(1, (v + (m - 0.5) * 0.34 + (f - 0.5) * 0.16 - 0.3) / 0.34))
      // 0 is full pressure.
      const light = Math.max(0, Math.min(1, (b - 0.45) * 1.5 + ((x - side / 2) * dx + (y - side / 2) * dy) * 0.9))
      let density = 0.97 - light * 0.2
      const dry = f * 0.62 + m * 0.38 - (0.8 - light * 0.13)
      if (dry > 0) density *= Math.max(0.35, 1 - dry * 9)
      pixels[k] = red; pixels[k + 1] = green; pixels[k + 2] = blue; pixels[k + 3] = 255 * edge * density
    }
  }
  c.putImageData(image, 0, 0)
}

/** Draws one stamp step by step; the canvas is finished when the generator ends. Null where the browser has no canvas. */
export function* drawStamp(stamp: BookStamp, fonts: StampFonts, scale: number): Generator<void, HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.round(STAMP_BOX * scale)
  const c = canvas.getContext('2d', { willReadFrequently: true })
  if (!c) return null
  c.scale(scale, scale); c.translate(STAMP_BOX / 2, STAMP_BOX / 2)
  c.fillStyle = c.strokeStyle = '#000'
  c.lineJoin = 'round'
  drawCrisp(c, stamp, facesOf(fonts))
  yield
  c.setTransform(1, 0, 0, 1, 0, 0)
  yield* ink(c, canvas.width, scale, stamp.spec)
  return canvas
}

const SVG = 'http://www.w3.org/2000/svg'
export function svg(tag: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const element = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  element.append(...children)
  return element
}

/** The dotted outline of a venue not visited yet, with its name and the day of the show. */
export function plannedOutline(stamp: BookStamp, fonts: StampFonts): SVGElement {
  const face = facesOf(fonts)[stamp.spec.face]
  const [y, first, last] = PLANNED_ROOM[stamp.spec.shape]
  const name = layoutName(plainName(stamp.name), (text) => widthOf(text, face), { first, last, max: 25, maxOne: 23, height: 44 })
  const lineHeight = name.size * 0.98, height = name.lines.length * lineHeight + 25, top = y - height / 2
  const text = (content: string, at: number, size: number, family: string, spacing: number) => {
    const element = svg('text', { y: at.toFixed(1), 'font-size': size.toFixed(1), 'letter-spacing': spacing.toFixed(2), 'text-anchor': 'middle', 'font-weight': 700 }, content)
    element.style.fontFamily = family
    return element
  }
  return svg('svg', { class: 'pb-planned', viewBox: '-96 -96 192 192', 'aria-hidden': 'true' },
    svg('path', { d: outlinePath(insetOutline(STAMP_OUTLINES[stamp.spec.shape], 1.5)) }),
    ...name.lines.map((line, i) => text(line, top + lineHeight * (i + 0.8), name.size, face.family, drawsByLetter(line) ? face.spacing * name.size : 0)),
    text(stampDate(stamp.shows[0].printed).monthDay, top + height - 2, 22, facesOf(fonts).sans.family, 0.8))
}
