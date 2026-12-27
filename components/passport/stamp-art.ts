// Draws a Passport stamp: crisp black art on a canvas, then ink on paper (soft rough edges, uneven pressure, dry specks). Everything is
// decided by the stamp's design and spec (lib/passport-stamps.ts); a venue's name, city and date are only ever drawn as text on the canvas
// or set as a text node, never as markup.

import { stampOutline, stampArt, type StampOp } from '@/components/passport/stamp-designs'
import { stampDate, type BookStamp } from '@/lib/passport-book'
import { drawsByLetter, graphemes, layoutArc, layoutSlot, plainName } from '@/lib/passport-lettering'
import { STAMP_SCALE, stampDesign, type StampSpec } from '@/lib/passport-stamps'

const TAU = Math.PI * 2
/** Side of the square a stamp is drawn in, in page units. */
export const STAMP_BOX = 192

/** The CSS family of each lettering face, from next/font. */
export interface StampFonts { sans: string; slab: string }

interface Face { family: string; cap: number }
const FALLBACK = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif'
const facesOf = (fonts: StampFonts): Record<'s' | 'z', Face> => ({
  s: { family: `${fonts.sans}, ${FALLBACK}`, cap: 0.7 },
  z: { family: `${fonts.slab}, ${FALLBACK}`, cap: 0.65 },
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
function widthOf(text: string, face: Face, spacing: number): number {
  meter ??= document.createElement('canvas').getContext('2d')
  if (!meter) return text.length * 0.5
  meter.font = `700 100px ${face.family}`
  return meter.measureText(text).width / 100 + (drawsByLetter(text) ? spacing * (graphemes(text).length - 1) : 0)
}

/** What the words of a design are filled with. */
type StampWords = Pick<BookStamp, 'name' | 'city' | 'code'> & { shows: readonly { day: string }[] }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function wordsOf(stamp: StampWords): Record<string, string> {
  const { day: visited } = stamp.shows[0], { monthDay, year } = stampDate(visited), day = monthDay.toUpperCase()
  const name = plainName(stamp.name).toLocaleUpperCase('en-US')
  return {
    name, code: stamp.code, city: stamp.city.trim() ? plainName(stamp.city).toLocaleUpperCase('en-US') : stamp.code,
    date: `${day} ${year}`, day, dom: day.split(' ')[1] ?? '', mon: day.split(' ')[0], month: (MONTHS[Number(visited.slice(5, 7)) - 1] ?? '').toUpperCase(), year, yy: year.slice(2),
  }
}
const fill = (text: string, words: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, word: string) => words[word] ?? '')

type Straight = Extract<StampOp, { k: 't' | 'n' }>
type Curved = Extract<StampOp, { k: 'a' }>
/** The lines of a straight text, each with its size and the height of its baseline over the middle of the text's place. */
function linesOf(op: Straight, words: Record<string, string>, face: Face): { text: string; size: number; y: number }[] {
  if (op.k === 't') {
    const text = fill(op.v, words), size = Math.min(op.s, op.r / Math.max(widthOf(text, face, op.sp), 0.001))
    return [{ text, size, y: size * face.cap / 2 }]
  }
  const { size, lines } = layoutSlot(words.name, (text) => widthOf(text, face, op.sp), { first: op.r, last: op.r2, max: op.s2 ?? op.s, maxOne: op.s, height: op.h, lines: op.L, cap: face.cap })
  return lines.map((text, i) => ({ text, size, y: (i - (lines.length - 1) / 2) * size * 0.98 + size * face.cap / 2 }))
}
/** A curved text as long as its part of the ellipse allows. */
const curveOf = (op: Curved, words: Record<string, string>, face: Face) =>
  layoutArc(fill(op.v, words), (text) => widthOf(text, face, op.sp), Math.PI * (op.rx + op.ry) * op.r / 360, op.s)

/** The smallest size of a name that is easy to read, in the drawing's own units. */
const EASY = 12
/** Whether a design holds this name at a size that is easy to read. A venue may still have one that does not: its name is then shortened. */
export function holdsName(design: number, name: string, fonts: StampFonts): boolean {
  const faces = facesOf(fonts), text = plainName(name).toLocaleUpperCase('en-US')
  return (stampArt(design)?.ops ?? []).every((op) => {
    if (op.k === 'n') {
      const lines = linesOf(op, { name: text }, faces[op.f])
      return lines[0].size >= EASY
    }
    return op.k !== 'a' || !op.v.includes('{name}') || curveOf(op, { name: text }, faces[op.f]).size >= EASY
  })
}
function drawCrisp(c: CanvasRenderingContext2D, stamp: Pick<BookStamp, 'spec'> & StampWords, fonts: StampFonts): boolean {
  const art = stampArt(stamp.spec.design)
  if (!art) return false
  const faces = facesOf(fonts), words = wordsOf(stamp)
  const cut = (on: 1 | undefined) => { c.globalCompositeOperation = on ? 'destination-out' : 'source-over' }
  /** Centred on x, on this baseline. */
  const put = (text: string, x: number, y: number, size: number, face: Face, spacing: number) => {
    c.font = `700 ${size}px ${face.family}`
    c.textAlign = 'left'
    let at = x - widthOf(text, face, spacing) * size / 2
    if (!drawsByLetter(text)) { c.fillText(text, at, y); return }
    for (const letter of graphemes(text)) { c.fillText(letter, at, y); at += (widthOf(letter, face, 0) + spacing) * size }
  }

  /** Text on an ellipse; the top reads clockwise, the bottom left to right under the centre. */
  const arc = (op: Curved) => {
    const face = faces[op.f], { rx, ry, sp: spacing } = op
    const STEPS = 720, middle = op.b ? Math.PI / 2 : -Math.PI / 2, direction = op.b ? -1 : 1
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
    const { size, text } = curveOf(op, words, face)
    const whole = widthOf(text, face, spacing) * size
    const stand = (s: number, draw: () => void) => {
      const t = angle(s), p = at(t)
      c.save(); c.translate(op.x + p[0], op.y + p[1]); c.rotate(Math.atan2(Math.cos(t) * ry, -Math.sin(t) * rx) + (op.b ? Math.PI : 0)); draw(); c.restore()
    }
    c.font = `700 ${size}px ${face.family}`
    if (drawsByLetter(text)) {
      c.textAlign = 'center'
      let s = -whole / 2
      for (const letter of graphemes(text)) { const w = widthOf(letter, face, 0) * size; stand(s + w / 2, () => c.fillText(letter, 0, 0)); s += w + spacing * size }
    } else {
      // Joined scripts keep their shapes: the whole word is drawn once per narrow slice, and only that slice of it shows.
      c.textAlign = 'left'
      for (let s = -whole / 2; s < whole / 2; s += 1.5) {
        stand(s + 0.75, () => { c.beginPath(); c.rect(-0.85, -size * 1.3, 1.7, size * 2); c.clip(); c.fillText(text, -s - 0.75 - whole / 2, 0) })
      }
    }
  }

  for (const op of art.ops) {
    switch (op.k) {
      case 'f': cut(op.c); c.fill(new Path2D(op.d), 'evenodd'); break
      case 'l': cut(op.c); c.lineWidth = op.w; c.lineCap = op.e ?? 'butt'; c.setLineDash(op.a ?? []); c.stroke(new Path2D(op.d)); c.setLineDash([]); break
      case '(': c.save(); c.translate(op.x, op.y); c.rotate(op.r * Math.PI / 180); c.scale(op.s, op.s); break
      case '[': c.save(); c.clip(new Path2D(op.d)); break
      case ')': c.restore(); break
      case 'a': cut(op.c); arc(op); break
      default:
        cut(op.c); c.save(); c.translate(op.x, op.y)
        if (op.rot) c.rotate(op.rot * Math.PI / 180)
        for (const { text, size, y } of linesOf(op, words, faces[op.f])) put(text, 0, y, size, faces[op.f], op.sp)
        c.restore()
    }
  }
  cut(undefined)
  return true
}

/** A stamp as clean print, without the wear of the ink: for choosing one. False when it cannot be drawn. */
export function drawPreview(canvas: HTMLCanvasElement, design: number, words: StampWords, fonts: StampFonts): boolean {
  const c = canvas.getContext('2d'), scale = canvas.width / STAMP_BOX * STAMP_SCALE
  if (!c) return false
  c.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2)
  c.clearRect(-120, -120, 240, 240)
  c.fillStyle = c.strokeStyle = stampDesign(design)?.ink ?? '#000'
  c.lineJoin = 'round'
  return drawCrisp(c, { ...words, spec: { design, rotation: 0, seed: 0, dx: 0, dy: 0 } }, fonts)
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
function* ink(c: CanvasRenderingContext2D, side: number, scale: number, spec: StampSpec, colour: string): Generator<void, void> {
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
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16))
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

/** Draws one stamp step by step; the canvas is finished when the generator ends. Null where the browser has no canvas or the drawing is missing. */
export function* drawStamp(stamp: BookStamp, fonts: StampFonts, scale: number): Generator<void, HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.round(STAMP_BOX * scale)
  const c = canvas.getContext('2d', { willReadFrequently: true })
  if (!c) return null
  c.scale(scale, scale); c.translate(STAMP_BOX / 2, STAMP_BOX / 2); c.scale(STAMP_SCALE, STAMP_SCALE)
  c.fillStyle = c.strokeStyle = '#000'
  c.lineJoin = 'round'
  if (!drawCrisp(c, stamp, fonts)) return null
  yield
  c.setTransform(1, 0, 0, 1, 0, 0)
  yield* ink(c, canvas.width, scale, stamp.spec, stampDesign(stamp.spec.design)!.ink)
  return canvas
}

const SVG = 'http://www.w3.org/2000/svg'
export function svg(tag: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const element = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  element.append(...children)
  return element
}

let outlines = 0
/** The dotted form of the stamp of a venue not visited yet, with the design's words and the day of the show but none of its picture. */
export function plannedOutline(stamp: BookStamp, fonts: StampFonts): SVGElement {
  const art = stampArt(stamp.spec.design), faces = facesOf(fonts), words = wordsOf(stamp), id = `pb-curve-${++outlines}`
  const drawn: SVGElement[] = []
  const text = (content: string | SVGElement, size: number, face: Face, spacing: number, attributes: Record<string, string | number> = {}) => {
    const element = svg('text', { 'font-size': size.toFixed(1), 'letter-spacing': (spacing * size).toFixed(2), 'text-anchor': 'middle', 'font-weight': 700, ...attributes }, content)
    element.style.fontFamily = face.family
    return element
  }
  for (const [n, op] of (art?.ops ?? []).entries()) {
    if (op.k === 'n' || (op.k === 't' && op.v.includes('{'))) {
      const face = faces[op.f]
      drawn.push(svg('g', { transform: `translate(${op.x} ${op.y}) rotate(${op.rot ?? 0})` }, ...linesOf(op, words, face).map((line) => {
        const spacing = drawsByLetter(line.text) ? op.sp : 0
        // The space after the last letter counts for the centre.
        return text(line.text, line.size, face, spacing, { x: (spacing * line.size / 2).toFixed(1), y: line.y.toFixed(1) })
      })))
    } else if (op.k === 'a' && op.v.includes('{')) {
      const face = faces[op.f], { size, text: content } = curveOf(op, words, face), curve = `${id}-${n}`
      drawn.push(svg('defs', {}, svg('path', { id: curve, d: `M${op.x - op.rx} ${op.y}A${op.rx} ${op.ry} 0 0 ${op.b ? 0 : 1} ${op.x + op.rx} ${op.y}` })),
        text(svg('textPath', { href: `#${curve}`, startOffset: '50%' }, content), size, face, drawsByLetter(content) ? op.sp : 0))
    }
  }
  const [left, top, right, bottom] = stampDesign(stamp.spec.design)!.box
  // Without its drawing the outline is still a place on the page.
  const form = art ? svg('path', { d: stampOutline(art), transform: `scale(${STAMP_SCALE})` }) : svg('path', { d: `M${left} ${top}H${right}V${bottom}H${left}Z` })
  return svg('svg', { class: 'pb-planned', viewBox: '-96 -96 192 192', 'aria-hidden': 'true' }, form, svg('g', { transform: `scale(${STAMP_SCALE})` }, ...drawn))
}
