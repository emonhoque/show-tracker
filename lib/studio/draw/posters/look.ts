import { PAGE, type TextPiece } from '@/lib/journal/document'
import { box, canvasOf, penOf, scaleOf, shade, type Pen } from '@/lib/journal/draw/canvas'
import { drawRun, faceOf, fontOf, layoutText } from '@/lib/journal/draw/type'

// What a poster design is: its lettering, its places, and the ground that is painted once for each of its colors. A design may also set the title in its
// own way. Everything is given in units of the page (1080 by 1350), so a small preview and a large image are the same picture.

export const { w: W, h: H } = PAGE
export type R = () => number
export type Box = readonly [left: number, top: number, w: number, h: number]
export type Four = readonly [string, string, string, string]
type Fill = string | CanvasGradient
export interface Look {
  head: string
  body: string
  /** The headline's own look. */
  headItalic?: true
  /** Letters: title, headliners, everybody else, days. */
  letters: readonly [Four, Four, Four]
  title: Box
  /** The largest letters of the title, where something is painted close to it. */
  most?: number
  bill: Box
  between: string
  /** The lettering of what is said beside a name: the set label. */
  aside: { font: string; italic?: true; /** For a slim face, which looks smaller than it is. */ larger?: number }
  caps?: true
  left?: true
  /** The Tally mark at the foot, in the color of the days: its middle and its height. */
  mark: readonly [number, number, number]
  /** `tight`: with the painting out of the way, for a bill that needs the room. */
  ground: (x: Pen, color: number, r: R, tight: boolean) => void
  /** The places on such a poster. */
  tight: { title: Box; most?: number; bill: Box; mark?: Look['mark'] }
  /** How much larger or smaller than usual the headliners, the middle and the undercard are. */
  sizes?: readonly [number, number, number]
  /** Days beside each other and not below each other, while the names stay readable. */
  side?: true
  /** A line for every set, while the names stay readable. */
  single?: true
  /** Each headliner as wide as the bill, up to this size. */
  fill?: number
  /** Where a bill stands that is shorter than its place; without it in the middle, or at the top where it is set to the left. */
  stands?: 'top' | 'bottom'
  /** The days over their columns, where the letters of the headliners are too thin for it. */
  over?: string
  /** Room for something painted behind or above the name of a day, in units of its size. */
  day?: { font?: string; room: number; /** Its letters, where what is painted has the color of the days. */ ink?: readonly [string, string, string]; paint?: (x: Pen, at: Box, size: number, color: number) => void }
  /** The mark's own colors, where it stands on something painted. */
  markInk?: readonly [string, string, string]
  /** Faces of the title that nothing else here is set in. */
  faces?: readonly string[]
  paintTitle?: (x: Pen, words: string, color: number, title: Box, most?: number) => void
  /** Headliners that are more than one color: `put` lays the letters once, moved a little where that is wanted. */
  strike?: (x: Pen, put: (fill: Fill, dx?: number, dy?: number) => void, at: { top: number; bottom: number; size: number; color: number }) => void
}

export const page = (x: Pen, ...stops: (readonly [number, string])[]) => box(x, shade(x, [0, 0], [0, H], stops), 0, 0, W, H)
/** A line of hills over the whole width. */
export function ridge(x: Pen, r: R, y: number, h: number, color: string | CanvasGradient, n = 6) {
  x.fillStyle = color
  x.beginPath()
  x.moveTo(0, H)
  x.lineTo(0, y)
  let before = y
  for (let i = 1; i <= n; i++) { const right = (i * W) / n, next = y + (r() - 0.5) * h; x.quadraticCurveTo(right - W / n / 2, before + (r() - 0.5) * h * 1.6, right, next); before = next }
  x.lineTo(W, H)
  x.fill()
}
/** A filled shape through points. */
export function shape(x: Pen, fill: Fill, points: readonly (readonly [number, number])[]) {
  x.fillStyle = fill
  x.beginPath()
  for (const [px, py] of points) x.lineTo(px, py)
  x.closePath()
  x.fill()
}
export function line(x: Pen, color: Fill, width: number, points: readonly (readonly [number, number])[]) {
  x.strokeStyle = color
  x.lineWidth = width
  x.beginPath()
  points.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)))
  x.stroke()
}
/** Draws a part of the painting smaller, or not, around a point that stays where it is. */
export function smaller(x: Pen, k: number, cx: number, cy: number, draw: () => void) { x.save(); x.translate(cx, cy); x.scale(k, k); x.translate(-cx, -cy); draw(); x.restore() }
/** A soft light around a point; its color with no opacity of its own. */
export function glow(x: Pen, cx: number, cy: number, size: number, color: string, strength: number) {
  const light = x.createRadialGradient(cx, cy, 0, cx, cy, size)
  for (let i = 0; i <= 8; i++) light.addColorStop(i / 8, `${color}${Math.round(255 * strength * Math.cos((i / 8) * Math.PI / 2) ** 2).toString(16).padStart(2, '0')}`)
  box(x, light, cx - size, cy - size, size * 2, size * 2)
}
/** Black or white grains, as a copier or a coarse screen leaves them. */
export function specks(x: Pen, r: R, n: number, color: string, most: number) {
  x.fillStyle = color
  for (let i = 0; i < n; i++) { const size = 0.6 + r() ** 3 * most; x.fillRect(r() * W, r() * H, size, size * (0.5 + r())) }
}

/** The widest a computed picture is made; larger pages show it enlarged. */
const FIELD = 1080
/** Paints every point of a box by a rule: `at` gets the place on the page and answers red, green and blue. For what cannot be drawn with lines. */
export function field(x: Pen, [left, top, w, h]: Box, at: (px: number, py: number) => readonly [number, number, number]) {
  const k = Math.min(FIELD / W, scaleOf(x)), canvas = canvasOf(w * k, h * k), pen = penOf(canvas), image = pen.createImageData(canvas.width, canvas.height), { data } = image
  for (let y = 0, i = 0; y < canvas.height; y++) for (let q = 0; q < canvas.width; q++, i += 4) { const [red, green, blue] = at(left + (q + 0.5) / k, top + (y + 0.5) / k); data[i] = red; data[i + 1] = green; data[i + 2] = blue; data[i + 3] = 255 }
  pen.putImageData(image, 0, 0)
  x.save()
  x.imageSmoothingQuality = 'high'
  x.drawImage(canvas, left, top, w, h)
  x.restore()
}

type Setting = Partial<Pick<TextPiece, 'max' | 'min' | 'align' | 'va' | 'lh' | 'caps' | 'fit'>> & { bold?: true; italic?: true }
interface Line { top: number; bottom: number; size: number; left: number; w: number }
/** Words set in a box and ready to be laid as often as a design needs them: filled, moved, or only their outline. */
export function setWords(x: Pen, words: string, font: string, [left, top, w, h]: Box, { bold, italic, ...look }: Setting = {}) {
  const layout = layoutText({ kind: 'text', id: 'w', x: 0, y: 0, rot: 0, w, h, font, runs: [{ t: words, ...(bold && { b: true }), ...(italic && { i: true }) }], fit: 'shrink', min: 20, va: 'm', align: 'center', lh: faceOf(font).cap + 0.24, ...look }), { cap, spacing = 0 } = faceOf(font)
  const lines: Line[] = layout.lines.map((one) => ({ top: top + one.y - one.size * cap, bottom: top + one.y, size: one.size, left: left + one.x, w: one.w }))
  const lineOf = (y: number) => lines.reduce((best, one) => (Math.abs(one.bottom - y) < Math.abs(best.bottom - y) ? one : best))
  return {
    lines, size: layout.size,
    fill(paint: Fill | ((line: Line) => Fill), dx = 0, dy = 0) {
      x.textBaseline = 'alphabetic'; x.textAlign = 'left'
      for (const bit of layout.bits) { x.fillStyle = typeof paint === 'function' ? paint(lineOf(top + bit.y)) : paint; drawRun(x, bit.t, bit.font, left + bit.x + dx, top + bit.y + dy, bit.size, bold, italic) }
    },
    stroke(paint: Fill, width: number, dx = 0, dy = 0) {
      x.strokeStyle = paint; x.lineWidth = width; x.lineJoin = 'round'; x.textBaseline = 'alphabetic'; x.textAlign = 'left'
      for (const bit of layout.bits) {
        x.font = fontOf(bit.font, bit.size, bold, italic)
        let at = left + bit.x + dx
        const y = top + bit.y + dy, spaced = 'letterSpacing' in x
        if (spaced) x.letterSpacing = `${(spacing * bit.size).toFixed(2)}px`
        if (spaced || !spacing) x.strokeText(bit.t, at, y)
        else for (const letter of bit.t) { (x as Pen).strokeText(letter, at, y); at += (x as Pen).measureText(letter).width + spacing * bit.size }
        if (spaced) x.letterSpacing = '0px'
      }
    },
  }
}

/** Draws into a flat box and bends it: `edges` says for each place across, from 0 to 1, where its top and bottom go on the page. */
export function bend(x: Pen, [left, top, w, h]: Box, edges: (u: number) => readonly [number, number], draw: (x: Pen) => void) {
  const k = scaleOf(x), flat = canvasOf(w * k, h * k), pen = penOf(flat), step = Math.max(1, Math.round(k * 1.5))
  pen.scale(k, k)
  pen.translate(-left, -top)
  draw(pen)
  // Strips lie a little over each other, so that no seam shows between them.
  for (let q = 0; q < flat.width; q += step) { const [high, low] = edges((q + step / 2) / flat.width), wide = Math.min(step, flat.width - q); x.drawImage(flat, q, 0, wide, flat.height, left + q / k, high, (wide + 0.6) / k, low - high) }
}
