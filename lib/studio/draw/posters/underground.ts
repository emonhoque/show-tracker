import { box, circle, inside, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { drawText, faceOf } from '@/lib/journal/draw/type'
import { H, shape, specks, W, type Look, type R } from './look'

/** The paper the copy shop had, and its toner. */
const COLORS = [['#edece6', '#131313'], ['#f6c93a', '#16130a'], ['#ff8fb8', '#190b12']] as const

/** A loudspeaker as a copier sees it: rings of black and nothing between. */
function cone(x: Pen, cx: number, cy: number, size: number, paper: string, ink: string) {
  for (const [far, tone] of [[1, ink], [0.93, paper], [0.86, ink], [0.8, mix(ink, paper, 0.16)], [0.62, ink], [0.58, mix(ink, paper, 0.3)], [0.36, ink], [0.3, mix(ink, paper, 0.7)], [0.24, ink]] as const) { x.fillStyle = tone; circle(x, cx, cy, size * far); x.fill() }
  x.save()
  x.globalAlpha = 0.5
  x.fillStyle = paper
  for (let i = 0; i < 3; i++) { x.beginPath(); x.ellipse(cx - size * 0.3, cy - size * 0.36, size * (0.24 - i * 0.05), size * (0.1 - i * 0.02), -0.7, 0, 7); x.fill() }
  x.restore()
  for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4 + 0.39; x.fillStyle = paper; circle(x, cx + Math.cos(a) * size * 0.895, cy + Math.sin(a) * size * 0.895, size * 0.028); x.fill() }
}
/** Rows of dots that grow into black, coarse as a screen in a newspaper. */
function screen(x: Pen, ink: string, left: number, top: number, w: number, h: number, strength: (u: number, v: number) => number) {
  const step = 11
  x.fillStyle = ink
  x.beginPath()
  for (let j = 0; j * step < h; j++) for (let i = 0; i * step < w; i++) { const px = i * step + (j % 2) * step * 0.5, size = Math.min(1, Math.max(0, strength(px / w, (j * step) / h))) * step * 0.74; if (size > 0.7) { x.moveTo(left + px + size, top + j * step); x.arc(left + px, top + j * step, size, 0, 7) } }
  x.fill()
}
const tape = (x: Pen, r: R, cx: number, cy: number, turn: number, ink: string) => { x.save(); x.translate(cx, cy); x.rotate(turn); shape(x, `${ink}30`, [[-62, -17], [62, -17], [58 + r() * 6, 0], [62, 17], [-62, 17], [-58 - r() * 6, 2]]); x.restore() }

export const look: Look = {
  head: 'marker', body: 'typed', between: '*', aside: { font: 'pen', larger: 1.42 }, caps: true, left: true, title: [84, 118, 912, 270], bill: [84, 566, 912, 694], mark: [962, 1296, 42], tight: { title: [84, 46, 912, 180], bill: [70, 326, 940, 938] }, sizes: [1.2, 0.96, 1.04],
  letters: [['#131313', '#131313', '#1b1b1b', '#131313'], ['#16130a', '#16130a', '#1d190e', '#16130a'], ['#190b12', '#190b12', '#230f19', '#190b12']],
  ground(x, color, r, tight) {
    const [paper, ink] = COLORS[color], up = tight ? 214 : 0
    box(x, paper, 0, 0, W, H)
    // A wall of speakers, badly copied.
    x.save()
    x.translate(0, -up)
    box(x, ink, 0, 0, W, 498)
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const left = i * 222 - 14, top = j * 170 - 8; box(x, mix(ink, paper, 0.1 + r() * 0.08), left + 5, top + 5, 211, 160); if ((i + j) % 3 === 1) { cone(x, left + 60, top + 84, 46, paper, ink); cone(x, left + 158, top + 84, 46, paper, ink) } else cone(x, left + 111, top + 84, 76, paper, ink) }
    screen(x, ink, 0, 0, W, 500, (u, v) => Math.max(0, Math.abs(u - 0.46) * 1.35 - 0.2) + Math.max(0, 0.36 - v) * 0.8)
    x.restore()
    // Its lower edge was torn off.
    x.fillStyle = paper
    x.beginPath()
    x.moveTo(0, H)
    for (let px = 0, y = 482 - up; px <= W; px += 9) { y += (r() - 0.5) * 9 + (px < 540 ? 0.16 : -0.1); x.lineTo(px, y) }
    x.lineTo(W, H)
    x.fill()
    screen(x, `${ink}`, 640, 1010, 440, 340, (u, v) => (u + v) * 0.62 - 0.72)
    // The lid was not quite closed: black along the edges, lines from the rollers.
    box(x, shade(x, [0, 0], [30, 0], [[0, ink], [0.5, `${ink}cc`], [1, `${ink}00`]]), 0, 0, 30, H); box(x, shade(x, [0, H], [0, H - 24], [[0, ink], [1, `${ink}00`]]), 0, H - 24, W, 24)
    for (let i = 0; i < 9; i++) { x.save(); x.globalAlpha = 0.1 + r() * 0.22; box(x, i % 3 ? ink : paper, r() * W, 0, 1 + r() * 2.4, H); x.restore() }
    specks(x, r, 900, paper, 5)
    inside(x, () => { x.beginPath(); x.rect(0, 500 - up, W, H) }, () => specks(x, r, 1100, ink, 2.2))
    tape(x, r, 150, tight ? 62 : 108, -0.4, paper); tape(x, r, 930, tight ? 196 : 398, -0.3, paper)
  },
  day: { font: 'typed', room: 0.16, ink: ['#edece6', '#f6c93a', '#ff8fb8'], paint: (x, [left, y, w], size, color) => { box(x, COLORS[color][1], left - size * 0.24, y - size * 0.82, w + size * 0.48, size * 1.12) } },
  // A thick pen went over the headliners.
  strike(_, put, { size, color }) { const ink = COLORS[color][1], by = size * 0.016; for (const [dx, dy] of [[-by, 0], [by, 0], [0, -by], [0, by]]) put(ink, dx, dy) },
  // Written by hand, cut out and stuck on.
  paintTitle(x, words, color, [left, top, w, h]) {
    x.save()
    x.translate(left, top)
    x.translate(w / 2, h / 2); x.rotate(-0.03); x.translate(-w / 2, -h / 2)
    drawText(x, { kind: 'text', id: 'w', x: 0, y: 0, rot: 0, w, h, font: 'marker', color: 'paper', runs: [{ t: words }], fit: 'shrink', max: 176, min: 20, align: 'center', va: 'm', caps: true, fx: 'paper', lh: faceOf('marker').cap + 0.42 }, () => mix(COLORS[color][0], '#ffffff', 0.5))
    x.restore()
  },
}
