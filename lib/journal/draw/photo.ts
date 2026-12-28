import { wordsIn, type CardLayout, type ColorName, type PhotoPiece, type TextPiece } from '../document'
import { box, canvasOf, clamp, cover, inside, lift, noise, penOf, rnd, scaleOf, shade, sizeOf, type Pen, type Picture } from './canvas'
import { isDark, lum, mix, rgb } from './color'
import { tape } from './marks'
import { lay, standIn } from './paper'
import { drawText, layoutText, tornPath, type Colors } from './type'

// A photo on a card: its shape, its frame and its look. The photo itself is never changed; a look is made again whenever it is drawn.

export const SHAPES = [{ id: 'rect', name: 'Straight' }, { id: 'rounded', name: 'Rounded' }, { id: 'circle', name: 'Circle' }, { id: 'arch', name: 'Arch' }, { id: 'torn', name: 'Torn' }] as const
export const FRAMES = [
  { id: 'none', name: 'None' }, { id: 'print', name: 'Print' }, { id: 'instant', name: 'Instant' }, { id: 'corners', name: 'Corners' }, { id: 'deckle', name: 'Deckle' }, { id: 'film', name: 'Film' }, { id: 'tape', name: 'Taped' },
] as const
export const PHOTO_LOOKS = [
  { id: 'none', name: 'Original' }, { id: 'mono', name: 'Black and white' }, { id: 'silver', name: 'Silver' }, { id: 'warm', name: 'Warm print' }, { id: 'faded', name: 'Faded' },
  { id: 'night', name: 'Deep' }, { id: 'duo', name: 'Two inks' }, { id: 'dots', name: 'Halftone' }, { id: 'copy', name: 'Photocopy' },
] as const

/** The outline of a photo in its box, `e` further out. */
function outline(x: Pen, shape: string, w: number, h: number, e = 0) {
  const left = -e, top = -e, wide = w + 2 * e, high = h + 2 * e, m = Math.min(w, h)
  x.beginPath()
  switch (shape) {
    case 'rounded': x.roundRect(left, top, wide, high, m * 0.07 + e); break
    case 'circle': x.ellipse(w / 2, h / 2, wide / 2, high / 2, 0, 0, 7); break
    case 'arch': x.moveTo(left, top + high); x.lineTo(left, top + wide / 2); x.arc(w / 2, top + wide / 2, wide / 2, Math.PI, 0); x.lineTo(left + wide, top + high); x.closePath(); break
    case 'dome': x.arc(w / 2, h, w / 2 + e, Math.PI, 0); x.closePath(); break // the upper half of a record's label
    case 'torn': x.save(); x.translate(left, top); tornPath(x, wide, high, 14, m * 0.014); x.restore(); break
    case 'deckle': {
      const g = noise(rnd(6), 64), n = 90, depth = m * 0.012
      for (const [p, q, u, v, side] of [[left, top, 1, 0, 0], [left + wide, top, 0, 1, 1], [left + wide, top + high, -1, 0, 2], [left, top + high, 0, -1, 3]])
        for (let i = 0; i < n; i++) { const t = i / n, z = (g(t * 60, side * 7) - 0.5) * 2 * depth; x.lineTo(p + u * wide * t + v * z, q + v * high * t + u * z) }
      x.closePath()
      break
    }
    default: x.rect(left, top, wide, high)
  }
}

// ---- Looks

type Tone = (light: number, r: number, g: number, b: number) => readonly [number, number, number]
const TONES: Record<string, Tone> = {
  mono: (light) => { const l = clamp((light - 0.5) * 1.18 + 0.5, 0, 1); return [l, l, l] },
  silver: (light) => { const l = light * light * (3 - 2 * light); return [l * 0.97 + 0.02, l * 0.96 + 0.025, l * 0.93 + 0.04] },
  warm: (_, r, g, b) => [r * 1.02 + 0.06, g * 0.96 + 0.035, b * 0.8 + 0.03],
  faded: (l, r, g, b) => [(r * 0.62 + l * 0.38) * 0.76 + 0.2, (g * 0.62 + l * 0.38) * 0.76 + 0.18, (b * 0.62 + l * 0.38) * 0.76 + 0.17],
  night: (l, r, g, b) => { const deep = (v: number) => clamp((l + (v - l) * 1.28 - 0.5) * 1.18 + 0.47, 0, 1); return [deep(r), deep(g), deep(b)] },
}
const lightAt = (pixels: Uint8ClampedArray, i: number) => pixels[i] * 0.3 + pixels[i + 1] * 0.59 + pixels[i + 2] * 0.11

/** The darkest and the lightest tone that matter in a picture. */
function levels(pixels: Uint8ClampedArray): [number, number] {
  const counts = new Uint32Array(256)
  let all = 0
  for (let i = 0; i < pixels.length; i += 16) { counts[(pixels[i] * 77 + pixels[i + 1] * 151 + pixels[i + 2] * 28) >> 8]++; all++ }
  let low = 0, high = 255, sum = 0
  while (sum < all * 0.03) sum += counts[low++]
  sum = 0
  while (sum < all * 0.02) sum += counts[high--]
  return [Math.min(low, 120), Math.max(high, low + 40)]
}

const LONGEST = 1400, KEPT = 24
const finished = new Map<string, HTMLCanvasElement>()
/** The photo in a look, kept for a while under `key`, the name of the picture. */
function inLook(key: string, picture: Picture, look: string, ink: string, paper: string): Picture {
  const tone = TONES[look]
  if (!tone && look !== 'duo') return picture
  const name = `${key}|${look}|${look === 'duo' ? ink + paper : ''}`, made = finished.get(name)
  if (made) return made
  const [w, h] = sizeOf(picture), k = Math.min(1, LONGEST / Math.max(w, h)), canvas = canvasOf(w * k, h * k), x = penOf(canvas, true)
  x.imageSmoothingQuality = 'high'
  x.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const image = x.getImageData(0, 0, canvas.width, canvas.height), { data } = image
  if (tone) for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = tone(lightAt(data, i) / 255, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255)
    data[i] = r * 255; data[i + 1] = g * 255; data[i + 2] = b * 255
  }
  else {
    const [low, high] = levels(data), [dark, light] = [ink, paper].sort((p, q) => lum(p) - lum(q)).map(rgb)
    for (let i = 0; i < data.length; i += 4) {
      const l = clamp((lightAt(data, i) - low) / (high - low), 0, 1) ** 0.8
      for (let j = 0; j < 3; j++) data[i + j] = dark[j] + (light[j] - dark[j]) * l
    }
  }
  x.putImageData(image, 0, 0)
  if (finished.size >= KEPT) finished.delete(finished.keys().next().value!)
  finished.set(name, canvas)
  return canvas
}

type Part = Pick<PhotoPiece, 'zoom' | 'px' | 'py'>
/** A real halftone: a turned grid of dots whose size follows the light. `reversed` prints the light parts, for a light ink on dark. */
function halftone(x: Pen, picture: Picture, part: Part, ink: string, w: number, h: number, pitch: number, reversed: boolean) {
  const small = canvasOf(w / 6, h / 6), g = penOf(small, true)
  cover(g, picture, 0, 0, small.width, small.height, part.zoom, part.px, part.py)
  const { data } = g.getImageData(0, 0, small.width, small.height), [low, high] = levels(data), cos = Math.cos(Math.PI / 5.2), sin = Math.sin(Math.PI / 5.2), R = Math.hypot(w, h) / 2
  x.fillStyle = ink
  x.beginPath()
  for (let j = -R; j < R; j += pitch) for (let i = -R; i < R; i += pitch) {
    const p = w / 2 + i * cos - j * sin, q = h / 2 + i * sin + j * cos
    if (p < -pitch || q < -pitch || p > w + pitch || q > h + pitch) continue
    const at = (clamp(Math.trunc(q / 6), 0, small.height - 1) * small.width + clamp(Math.trunc(p / 6), 0, small.width - 1)) * 4
    const l = clamp((lightAt(data, at) - low) / (high - low), 0, 1), r = Math.sqrt(reversed ? l ** 1.15 : 1 - l ** 0.75) * pitch * 0.74
    if (r > 0.7) { x.moveTo(p + r, q); x.arc(p, q, r, 0, 6.3) }
  }
  x.fill()
}

function photocopy(x: Pen, picture: Picture, part: Part, w: number, h: number) {
  const canvas = canvasOf(w * 0.75, h * 0.75), g = penOf(canvas, true)
  cover(g, picture, 0, 0, canvas.width, canvas.height, part.zoom, part.px, part.py)
  const image = g.getImageData(0, 0, canvas.width, canvas.height), { data } = image, [low, high] = levels(data), r = rnd(4), streaks = noise(rnd(9), 128)
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const l = clamp((lightAt(data, i) - low) / (high - low), 0, 1), left = p % canvas.width, top = Math.trunc(p / canvas.width)
    const v = l ** 0.7 * 1.25 - 0.1 + (r() - 0.5) * 0.5 + (streaks(left / 70, top / 9) - 0.5) * 0.12, tone = v > 0.5 ? 240 : v > 0.42 ? 150 : 22
    data[i] = data[i + 1] = tone
    data[i + 2] = tone - 3
  }
  g.putImageData(image, 0, 0)
  x.drawImage(canvas, 0, 0, w, h)
}

// ---- Frames

const PAPER_WHITE = '#f7f4ec'
/** How wide the border of a frame is, and how wide below, in units of the shorter side. */
const BORDERS: Record<string, readonly [number, number]> = { print: [0.045, 0.045], corners: [0.045, 0.045], tape: [0.045, 0.045], deckle: [0.05, 0.05], instant: [0.055, 0.2], film: [0.05, 0.05] }

/** The paper a photo is printed on. */
function printPaper(x: Pen, w: number, h: number, border: number, below: number, color: string, deckled: boolean) {
  const form = () => { if (deckled) outline(x, 'deckle', w, h, border); else { x.beginPath(); x.rect(-border, -border, w + 2 * border, h + border + below) } }
  const m = Math.min(w, h)
  lift(x, m * 0.045 + 4, m * 0.018 + 2, '#00000059', () => { form(); x.fillStyle = color; x.fill() })
  inside(x, form, () => { x.translate(-border, -border); lay(x, 'smooth', 0.7, w + 2 * border, h + border + below) })
}

function photoCorners(x: Pen, w: number, h: number, dark: boolean) {
  const m = Math.min(w, h), e = m * 0.045 + 5, s = m * 0.16
  for (const [left, top, u, v] of [[-e, -e, 1, 1], [w + e, -e, -1, 1], [-e, h + e, 1, -1], [w + e, h + e, -1, -1]]) {
    x.save()
    x.translate(left, top)
    x.scale(u, v)
    lift(x, 4, 1, '#00000066', () => { x.beginPath(); x.moveTo(0, 0); x.lineTo(s, 0); x.lineTo(0, s); x.closePath(); x.fillStyle = dark ? '#d9cfb8' : '#1b1a19'; x.fill() })
    x.beginPath(); x.moveTo(s * 0.5, s * 0.06); x.lineTo(s * 0.86, s * 0.06); x.lineTo(s * 0.06, s * 0.86); x.lineTo(s * 0.06, s * 0.5); x.closePath()
    x.fillStyle = '#ffffff17'
    x.fill()
    x.restore()
  }
}

// ---- Drawing

export interface PhotoView {
  layout: CardLayout
  /** Also shows what is still empty, for the editor. */
  hints?: boolean
}

/** The plus in the middle of a place that waits for a photo. */
function plus(x: Pen, w: number, h: number) {
  const s = clamp(Math.min(w, h) * 0.07, 18, 38)
  x.shadowColor = '#000000a0'
  x.shadowBlur = 10
  x.strokeStyle = '#ffffff'
  x.lineWidth = s * 0.13
  x.lineCap = 'round'
  x.beginPath(); x.moveTo(w / 2 - s, h / 2); x.lineTo(w / 2 + s, h / 2); x.moveTo(w / 2, h / 2 - s); x.lineTo(w / 2, h / 2 + s); x.stroke()
}

/** Draws a photo from the upper left corner of its box; without a picture, stage light in the card's colours. */
export function drawPhoto(x: Pen, piece: PhotoPiece, col: Colors, picture: Picture | null, view: PhotoView) {
  if (piece.mask) return drawThroughLetters(x, piece, col, picture, view)
  const { w, h } = piece, m = Math.min(w, h), frame = piece.frame ?? 'none', shape = piece.shape ?? 'rect', border = BORDERS[frame]
  if (border) printPaper(x, w, h, m * border[0], m * border[1], frame === 'film' ? '#0b0a09' : PAPER_WHITE, frame === 'deckle')
  else if (shape === 'torn') lift(x, 16, 7, '#00000059', () => { outline(x, shape, w, h, 5); x.fillStyle = PAPER_WHITE; x.fill() })

  const look = piece.look ?? 'none', ink = (name: ColorName | undefined, or: ColorName) => col(name ?? or), empty = Number((piece.slot ?? 'p1').slice(1)) - 1
  const shown = picture ?? standIn(col('accent'), empty), part = picture ? piece : { zoom: 1, px: 0.5, py: 0.5 }, key = picture ? piece.photo! : `light${empty}${col('accent')}`
  inside(x, () => { if (frame === 'film') { x.beginPath(); x.roundRect(0, 0, w, h, m * 0.025) } else outline(x, shape, w, h) }, () => {
    if (look === 'dots') {
      const dark = ink(piece.inkOf, 'ink'), light = ink(piece.tint, 'paper')
      box(x, light, 0, 0, w, h)
      halftone(x, shown, part, dark, w, h, piece.pitch ?? 9, !!picture && lum(dark) > lum(light))
    } else if (look === 'copy') photocopy(x, shown, part, w, h)
    else {
      x.imageSmoothingQuality = 'high'
      cover(x, inLook(key, shown, look, ink(piece.inkOf, 'ink'), ink(piece.tint, 'paper')), 0, 0, w, h, part.zoom, part.px, part.py)
    }
    if (picture && frame === 'instant') box(x, shade(x, [0, 0], [w, h], [[0, '#ffffff1c'], [0.4, '#ffffff00']]), 0, 0, w, h)
    if (!picture && view.hints) plus(x, w, h)
  })
  if (border && frame !== 'film') { x.strokeStyle = '#0000001f'; x.lineWidth = 1.2; outline(x, shape, w, h); x.stroke() }
  if (frame === 'corners') photoCorners(x, w, h, isDark(col('paper')))
  if (frame === 'tape') {
    const tw = Math.min(m * 0.42, 260), th = tw * 0.27
    x.save()
    x.translate(w / 2 - tw / 2, -m * 0.045 - th * 0.55)
    x.rotate(-0.035)
    tape(x, tw, th, '#e9d9ae', 0.88, 5, 'crepe')
    x.restore()
  }
}

/** The photo seen through the letters of a text. The letters are drawn as high as their place allows. */
function drawThroughLetters(x: Pen, piece: PhotoPiece, col: Colors, picture: Picture | null, view: PhotoView) {
  const { w, h } = piece, k = scaleOf(x), canvas = canvasOf(w * k, h * k), g = penOf(canvas), light = !isDark(col('paper'))
  g.scale(k, k)
  drawPhoto(g, { ...piece, mask: undefined }, col, picture, view)
  g.save() // letters must stand out from the paper, whatever the photo shows
  g.globalCompositeOperation = light ? 'multiply' : 'screen'
  g.globalAlpha = light ? 0.45 : 0.2
  box(g, light ? mix(col('ink'), '#808080', 0.4) : '#ffffff', 0, 0, w, h)
  g.restore()
  const text = view.layout.pieces.find((other): other is TextPiece => other.kind === 'text' && other.slot === piece.mask)
  if (text && wordsIn(text).trim()) {
    const letters = canvasOf(canvas.width, canvas.height), q = penOf(letters), whole: TextPiece = { ...text, va: 't', cut: undefined, color: '#000000' }
    const last = layoutText(whole).lines.at(-1)!, taller = clamp(text.h / (last.y || text.h), 1, 1.7)
    q.scale(k, k)
    q.translate(text.x - text.w / 2 - piece.x + w / 2, text.y - text.h / 2 - piece.y + h / 2)
    q.translate(0, Math.max(0, (text.h - last.y * taller) / 2))
    q.scale(1, taller)
    drawText(q, whole, (color) => color)
    g.globalCompositeOperation = 'destination-in'
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.drawImage(letters, 0, 0)
  }
  x.drawImage(canvas, 0, 0, w, h)
}
