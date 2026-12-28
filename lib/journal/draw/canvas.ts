// What every painter of a card uses: a canvas, repeatable chance, soft shadows. The random numbers and the noise are the Passport's own, so
// a card looks the same on every device and at every size.

import { noiseField, random } from '@/components/passport/stamp-art'

export { noiseField as noise, random as rnd }

export type Pen = CanvasRenderingContext2D
export type Picture = HTMLCanvasElement | HTMLImageElement | ImageBitmap

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  return canvas
}

/** The context of a canvas; `reads` where its pixels are read again. */
export function penOf(canvas: HTMLCanvasElement, reads = false): Pen {
  const pen = canvas.getContext('2d', reads ? { willReadFrequently: true } : undefined)
  if (!pen) throw new Error('This browser cannot draw the card.')
  return pen
}

/** A number for a text, the same everywhere. */
export function hash(text: string): number {
  let h = 7
  for (const letter of text) h = (Math.imul(h, 31) + letter.charCodeAt(0)) | 0
  return h >>> 0
}

export const sizeOf = (picture: Picture): [number, number] => ('naturalWidth' in picture ? [picture.naturalWidth, picture.naturalHeight] : [picture.width, picture.height])

export function box(x: Pen, fill: string | CanvasGradient, left: number, top: number, w: number, h: number) {
  x.fillStyle = fill
  x.fillRect(left, top, w, h)
}

/** How many pixels one unit has now: shadows and pictures are made for the size they are drawn at. */
export function scaleOf(x: Pen): number {
  const m = x.getTransform()
  return Math.hypot(m.a, m.b)
}

/** Draws something that lies above the paper, with its shadow. */
export function lift(x: Pen, blur: number, dy: number, color: string, draw: () => void) {
  const k = scaleOf(x)
  x.save()
  x.shadowColor = color
  x.shadowBlur = blur * k
  x.shadowOffsetY = dy * k
  draw()
  x.restore()
}

type Stops = readonly (readonly [at: number, color: string])[]
/** A gradient from one point to another. */
export function shade(x: Pen, from: readonly [number, number], to: readonly [number, number], stops: Stops): CanvasGradient {
  const gradient = x.createLinearGradient(...from, ...to)
  for (const [at, color] of stops) gradient.addColorStop(at, color)
  return gradient
}

/** Draws only inside the path that `form` lays. */
export function inside(x: Pen, form: () => void, draw: () => void) {
  x.save()
  form()
  x.clip()
  draw()
  x.restore()
}

export function circle(x: Pen, cx: number, cy: number, r: number) {
  x.beginPath()
  x.arc(cx, cy, r, 0, 7)
}

/** Draws a picture so that it fills a box; `zoom` and the part that shows are the member's choice. */
export function cover(x: Pen, picture: Picture, left: number, top: number, w: number, h: number, zoom = 1, px = 0.5, py = 0.5) {
  const [iw, ih] = sizeOf(picture), s = Math.min(iw / w, ih / h) / zoom, sw = w * s, sh = h * s
  x.drawImage(picture, clamp((iw - sw) * px, 0, iw - sw), clamp((ih - sh) * py, 0, ih - sh), sw, sh, left, top, w, h)
}
