import { PAGE, type Palette } from '../document'
import { box, canvasOf, circle, cover, hash, noise, penOf, rnd, shade, type Pen, type Picture } from './canvas'
import { isDark, mix, rgb } from './color'

// The ground a card is made on. A paper is a grey relief, made once and laid over any colour; its light falls from the upper left.

const { w: W, h: H } = PAGE

export type Grain = 'smooth' | 'cotton' | 'card' | 'news' | 'linen' | 'kraft'
/** Clouds, fibres, grain, and how strongly the light catches them. */
const GRAINS: Record<Grain, readonly [number, number, number, number]> = {
  smooth: [0.25, 0.1, 0.25, 5], cotton: [0.3, 0.85, 0.5, 9], card: [0.3, 1, 0.9, 10], news: [0.3, 0.5, 0.9, 12], linen: [0.2, 0.2, 0.3, 7], kraft: [0.6, 0.9, 0.8, 11],
}
const HAIRS: Partial<Record<Grain, number>> = { cotton: 130, news: 130, kraft: 420 }

const reliefs = new Map<Grain, HTMLCanvasElement>()
function reliefOf(grain: Grain): HTMLCanvasElement {
  const made = reliefs.get(grain)
  if (made) return made
  const w = 540, h = 675, canvas = canvasOf(w, h), x = penOf(canvas), image = x.createImageData(w, h), r = rnd(hash(grain))
  const clouds = noise(r, 64), fibres = noise(r, 128), grains = noise(r, 256), [cloud, fibre, fine, depth] = GRAINS[grain]
  const height = new Float32Array((w + 1) * (h + 1))
  for (let y = 0, i = 0; y <= h; y++) for (let q = 0; q <= w; q++, i++) {
    let v = clouds(q / 26, y / 26) * 2.2 * cloud + fibres(q / 5, y / 5) * fibre + grains(q / 1.3, y / 1.3) * fine
    if (grain === 'linen') v += (Math.sin(q * 2.1 + fibres(q / 3, y / 40) * 3) + Math.sin(y * 2.1 + clouds(q / 40, y / 3) * 3)) * 0.42
    if (grain === 'kraft') v += fibres(q / 40, y / 2.2) * 0.5
    height[i] = v
  }
  for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) {
    const i = y * (w + 1) + q, k = (y * w + q) * 4, slope = (height[i] - height[i + w + 2]) * depth
    image.data[k] = image.data[k + 1] = image.data[k + 2] = 128 + slope * 2 + (clouds(q / 90 + 9, y / 90) - 0.5) * 14 * cloud
    image.data[k + 3] = 255
  }
  x.putImageData(image, 0, 0)
  x.lineCap = 'round'
  for (let i = 0; i < (HAIRS[grain] ?? 0); i++) {
    const p = r() * w, q = r() * h, t = r() * 6.3, l = 3 + r() * (grain === 'kraft' ? 11 : 8)
    x.strokeStyle = r() > 0.45 ? `rgba(40,30,20,${0.06 + r() * 0.2})` : `rgba(255,255,255,${0.08 + r() * 0.25})`
    x.lineWidth = 0.4 + r() * 0.5
    x.beginPath()
    x.moveTo(p, q)
    x.quadraticCurveTo(p + Math.cos(t) * l, q + Math.sin(t) * l, p + Math.cos(t + 0.7) * l * 1.6, q + Math.sin(t + 0.7) * l * 1.6)
    x.stroke()
  }
  reliefs.set(grain, canvas)
  return canvas
}

/** Lays the relief of a paper over what is drawn. */
export function lay(x: Pen, grain: Grain, strength: number, w: number = W, h: number = H) {
  x.save()
  x.globalCompositeOperation = 'hard-light'
  x.globalAlpha = strength
  x.imageSmoothingQuality = 'high'
  x.drawImage(reliefOf(grain), 0, 0, Math.min(540, w / 2), Math.min(675, h / 2), 0, 0, w, h)
  x.restore()
}

/** A round light that fades to nothing without an edge. */
function glowAt(x: Pen, cx: number, cy: number, r: number, color: string, strength: number, w: number = W, h: number = H) {
  const gradient = x.createRadialGradient(cx, cy, 0, cx, cy, r), tone = rgb(color).join()
  for (let i = 0; i <= 8; i++) gradient.addColorStop(i / 8, `rgba(${tone},${strength * Math.cos((i / 8) * Math.PI / 2) ** 2})`)
  box(x, gradient, 0, 0, w, h)
}

export const PAPERS = [
  { id: 'plain', name: 'Plain' }, { id: 'fade', name: 'Soft light' }, { id: 'light', name: 'Stage light' }, { id: 'grid', name: 'Fine grid' }, { id: 'photo', name: 'Your photo' },
  { id: 'cotton', name: 'Cotton', textured: true }, { id: 'worn', name: 'Folded', textured: true }, { id: 'kraft', name: 'Kraft', textured: true }, { id: 'linen', name: 'Linen', textured: true }, { id: 'floor', name: 'Stage floor', textured: true },
] as const

/** The page's ground. `photo` is the picture for the paper "Your photo". */
export function drawPaper(x: Pen, kind: string, colors: Palette, photo: Picture | null) {
  const [paper, ink, accent, soft] = colors
  box(x, paper, 0, 0, W, H)
  if (kind === 'plain' || (kind === 'photo' && !photo)) return
  if (kind === 'grid') {
    x.fillStyle = `${ink}2e`
    for (let i = 1; i < 27; i++) for (let j = 1; j < 34; j++) { circle(x, i * 40, j * 39.7, 1.9); x.fill() }
    return
  }
  if (kind === 'fade') {
    glowAt(x, 120, 180, 980, accent, 0.95)
    glowAt(x, 1040, 760, 820, soft, 0.95)
    glowAt(x, 200, 1330, 760, mix(accent, soft, 0.4), 0.75)
    return lay(x, 'news', 0.2)
  }
  if (kind === 'light') {
    box(x, isDark(paper) ? paper : mix(accent, '#07060c', 0.82), 0, 0, W, H)
    x.save()
    x.globalCompositeOperation = 'screen'
    glowAt(x, 180, 120, 1000, accent, 0.85)
    glowAt(x, 1000, 520, 900, mix(accent, '#5a4bff', 0.55), 0.7)
    glowAt(x, 420, 1380, 900, mix(accent, '#ff9a4a', 0.5), 0.6)
    x.restore()
    return lay(x, 'news', 0.4)
  }
  if (kind === 'photo' && photo) {
    cover(x, blurred(photo), 0, 0, W, H)
    box(x, isDark(paper) ? '#00000066' : `${paper}b8`, 0, 0, W, H)
    return lay(x, 'news', 0.3)
  }
  if (kind === 'floor') return drawFloor(x, paper)
  lay(x, kind in GRAINS ? (kind as Grain) : 'cotton', isDark(paper) ? 0.7 : 0.85)
  if (kind === 'worn') drawFolds(x)
  const edge = x.createRadialGradient(W * 0.42, H * 0.36, W * 0.3, W / 2, H / 2, W * 1.02)
  edge.addColorStop(0, '#ffffff10')
  edge.addColorStop(1, `rgba(${rgb(mix(soft, '#000000', 0.5)).join()},.15)`)
  box(x, edge, 0, 0, W, H)
}

const FOLD = [[0, '#00000000'], [0.44, '#00000014'], [0.49, '#00000030'], [0.51, '#ffffff8c'], [0.58, '#ffffff22'], [1, '#ffffff00']] as const
function drawFolds(x: Pen) {
  box(x, shade(x, [W / 2 - 26, 0], [W / 2 + 26, 0], FOLD), W / 2 - 26, 0, 52, H)
  for (const y of [H / 3, (2 * H) / 3]) box(x, shade(x, [0, y - 26], [0, y + 26], FOLD), 0, y - 26, W, 52)
  const r = rnd(5)
  for (let i = 0; i < 60; i++) {
    x.globalAlpha = 0.03 + r() * 0.05
    x.fillStyle = '#6b4a22'
    circle(x, r() * W, r() * H, 2 + r() ** 4 * 60)
    x.fill()
  }
  x.globalAlpha = 1
}

/** The black boards of a stage, with their joints and scuffs. */
function drawFloor(x: Pen, paper: string) {
  const r = rnd(17), board = 216
  box(x, isDark(paper) ? paper : '#1b1a1c', 0, 0, W, H)
  for (let i = 0; i < 6; i++) {
    const left = i * board - 60
    box(x, `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${0.02 + r() * 0.04})`, left, 0, board, H)
    x.save()
    x.beginPath(); x.rect(left, 0, board, H); x.clip()
    for (let k = 0; k < 70; k++) {
      const q = left + r() * board
      x.strokeStyle = r() > 0.5 ? 'rgba(255,255,255,.045)' : 'rgba(0,0,0,.22)'
      x.lineWidth = 0.6 + r() * 2
      x.beginPath(); x.moveTo(q, 0)
      x.bezierCurveTo(q + r() * 16 - 8, H * 0.3, q + r() * 22 - 11, H * 0.6, q + r() * 14 - 7, H)
      x.stroke()
    }
    x.restore()
    box(x, '#000000b0', left, 0, 3.5, H)
    box(x, '#ffffff12', left + 3.5, 0, 1.5, H)
  }
  x.lineCap = 'round'
  for (let i = 0; i < 90; i++) {
    const p = r() * W, q = r() * H, t = r() * 6.3, l = 12 + r() ** 3 * 240
    x.strokeStyle = `rgba(230,224,214,${0.03 + r() * 0.1})`
    x.lineWidth = 0.7 + r() * 2.4
    x.beginPath(); x.moveTo(p, q)
    x.quadraticCurveTo(p + Math.cos(t) * l * 0.5, q + Math.sin(t) * l * 0.5 + 6, p + Math.cos(t + 0.15) * l, q + Math.sin(t + 0.15) * l)
    x.stroke()
  }
  lay(x, 'card', 0.5)
  x.save()
  x.globalCompositeOperation = 'screen'
  glowAt(x, W * 0.55, H * 0.36, 900, '#ffe2bd', 0.16)
  x.restore()
  const dark = x.createRadialGradient(W / 2, H * 0.42, W * 0.35, W / 2, H / 2, W)
  dark.addColorStop(0, '#00000000')
  dark.addColorStop(1, '#000000a0')
  box(x, dark, 0, 0, W, H)
}

const softened = new WeakMap<Picture, HTMLCanvasElement>()
function blurred(picture: Picture): HTMLCanvasElement {
  const made = softened.get(picture)
  if (made) return made
  let canvas = canvasOf(18, 22)
  cover(penOf(canvas), picture, 0, 0, 18, 22)
  for (let i = 0; i < 4; i++) {
    const larger = canvasOf(canvas.width * 2.6, canvas.height * 2.6), x = penOf(larger)
    x.imageSmoothingQuality = 'high'
    x.drawImage(canvas, 0, 0, larger.width, larger.height)
    canvas = larger
  }
  softened.set(picture, canvas)
  return canvas
}

/** Where a photo is still missing: stage light in the card's accent, so that a card without photos is finished too. `n` varies it. */
const standIns = new Map<string, HTMLCanvasElement>()
export function standIn(accent: string, n: number): HTMLCanvasElement {
  const key = accent + n, made = standIns.get(key)
  if (made) return made
  if (standIns.size > 40) standIns.clear()
  const side = 640, canvas = canvasOf(side, side), x = penOf(canvas), r = rnd(n * 13 + 3), warm = mix(accent, '#ffe9c8', 0.45)
  const glow = (cx: number, cy: number, size: number, color: string, strength: number) => glowAt(x, cx, cy, size, color, strength, side, side)
  box(x, mix(accent, '#07060c', 0.86), 0, 0, side, side)
  x.globalCompositeOperation = 'screen'
  switch (n % 4) {
    case 0: // beams from above
      glow(320, 600, 520, accent, 0.9)
      for (let i = 0; i < 7; i++) {
        const tone = rgb(i % 2 ? warm : accent).join()
        x.save()
        x.translate(60 + i * 87, -10)
        x.rotate((i - 3) * -0.13 + r() * 0.1 - 0.05)
        x.fillStyle = shade(x, [0, 0], [0, 660], [[0, `rgba(${tone},1)`], [1, `rgba(${tone},0)`]])
        x.globalAlpha = 0.2
        for (let q = 1; q <= 7; q++) { x.beginPath(); x.moveTo(-3 - q, 0); x.lineTo(3 + q, 0); x.lineTo(q * 15, 660); x.lineTo(-q * 15, 660); x.fill() }
        x.restore()
      }
      break
    case 1: glow(320, 240, 430, warm, 0.95); glow(320, 240, 620, accent, 0.7); break
    case 2: // lamps out of focus
      for (let i = 0; i < 34; i++) {
        const size = 14 + r() ** 2 * 74
        x.globalAlpha = 0.14 + r() * 0.34
        x.fillStyle = r() > 0.4 ? accent : warm
        circle(x, r() * side, r() * side, size)
        x.fill()
      }
      break
    default: glow(90, 90, 640, accent, 0.95); glow(600, 420, 520, mix(accent, '#5a4bff', 0.5), 0.8)
  }
  x.globalAlpha = 1
  x.globalCompositeOperation = 'source-over'
  box(x, shade(x, [0, 430], [0, side], [[0, '#05040700'], [1, '#050407d0']]), 0, 430, side, 210)
  lay(x, 'news', 0.16, side, side)
  standIns.set(key, canvas)
  return canvas
}
