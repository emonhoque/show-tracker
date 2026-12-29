import { box, circle, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, line, W, type Look } from './look'

/** Behind the leaves, the page in the arch, four greens (or what autumn makes of them), berries, and the thin lines. */
const COLORS = [
  { deep: '#1d3a2b', page: '#f8f1df', leaves: ['#3f7350', '#6f9a5b', '#a9b97a', '#2b5a45'], berry: '#d2563a', rule: '#8f9a5e' },
  { deep: '#c9d4bd', page: '#15302a', leaves: ['#5f8a6c', '#33604f', '#8fae84', '#46745f'], berry: '#e7b04b', rule: '#a3ba90' },
  { deep: '#4a1f1a', page: '#fbeedb', leaves: ['#b5532a', '#d98c32', '#7d7a35', '#8c2f22'], berry: '#5d2140', rule: '#c08a4e' },
] as const

/** Leaves stand on their stem and point up; whoever draws them turns the page. */
function broad(x: Pen, h: number, color: string, vein: string) {
  x.fillStyle = color
  x.beginPath()
  x.moveTo(0, 0)
  x.bezierCurveTo(-h * 0.36, -h * 0.22, -h * 0.3, -h * 0.72, 0, -h)
  x.bezierCurveTo(h * 0.3, -h * 0.72, h * 0.36, -h * 0.22, 0, 0)
  x.fill()
  x.lineCap = 'round'
  line(x, vein, h * 0.014, [[0, h * 0.06], [0, -h * 0.94]])
  for (let i = 1; i < 8; i++) { const y = -h * (0.08 + i * 0.1), wide = h * 0.21 * Math.sin((i / 8.6) * Math.PI) ** 0.7; for (const side of [-1, 1]) { x.strokeStyle = vein; x.lineWidth = h * 0.007; x.beginPath(); x.moveTo(0, y); x.quadraticCurveTo(side * wide * 0.6, y - h * 0.03, side * wide, y - h * 0.1); x.stroke() } }
}
function fern(x: Pen, h: number, color: string, vein: string) {
  x.lineCap = 'round'
  x.strokeStyle = vein; x.lineWidth = h * 0.014
  x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(h * 0.05, -h * 0.5, 0, -h); x.stroke()
  x.fillStyle = color
  for (let i = 0; i < 19; i++) for (const side of [-1, 1]) { const u = i / 19, y = -h * (0.1 + u * 0.88), long = h * 0.27 * Math.sin(Math.PI * (0.2 + u * 0.76)); x.save(); x.translate(h * 0.05 * Math.sin(Math.PI * u) * 0.9, y); x.rotate(side * (1.16 - u * 0.42)); x.beginPath(); x.ellipse(0, -long * 0.5, h * 0.021, long * 0.52, 0, 0, 7); x.fill(); x.restore() }
}
/** A twig with round leaves, and berries at its end. */
function twig(x: Pen, h: number, color: string, vein: string, berry: string) {
  x.lineCap = 'round'
  line(x, vein, h * 0.013, [[0, 0], [0, -h * 0.9]])
  for (let i = 0; i < 6; i++) for (const side of [-1, 1]) { x.fillStyle = i % 2 ? color : mix(color, '#ffffff', 0.12); x.save(); x.translate(0, -h * (0.12 + i * 0.12)); x.rotate(side * 1.02); x.beginPath(); x.ellipse(0, -h * 0.13, h * 0.066, h * 0.12, 0, 0, 7); x.fill(); x.restore() }
  for (const [px, py] of [[0, -0.98], [-0.07, -0.9], [0.075, -0.92], [0.02, -0.86]]) { x.fillStyle = berry; circle(x, px * h, py * h, h * 0.034); x.fill(); x.fillStyle = '#ffffff66'; circle(x, px * h - h * 0.01, py * h - h * 0.012, h * 0.009); x.fill() }
}
function arch(x: Pen, less: number, tight: boolean) {
  const r = (tight ? 466 : 398) - less, y = tight ? 506 : 452
  x.beginPath()
  x.moveTo(540 - r, 1296 - less)
  x.lineTo(540 - r, y)
  x.arc(540, y, r, Math.PI, 0)
  x.lineTo(540 + r, 1296 - less)
  x.closePath()
}

export const look: Look = {
  head: 'bloom', body: 'soft', between: '·', aside: { font: 'book', italic: true }, title: [252, 158, 576, 170], most: 112, bill: [186, 384, 708, 752], mark: [540, 1236, 38], tight: { title: [250, 96, 580, 128], most: 92, bill: [122, 292, 836, 918], mark: [540, 1246, 32] }, sizes: [0.78, 1.02, 1.06],
  letters: [['#1f4231', '#a53c20', '#26402f', '#9b3f1f'], ['#f7ecd0', '#f0bf62', '#efe9d4', '#e9b85a'], ['#5d1f1a', '#9c3517', '#4a2a1e', '#76284f']],
  ground(x, color, r, tight) {
    const { deep, page, leaves, berry, rule } = COLORS[color], kinds = [broad, fern, twig]
    box(x, deep, 0, 0, W, H)
    const grow = (kind: number, px: number, py: number, turn: number, h: number, tone: string) => { x.save(); x.translate(px, py); x.rotate(turn); kinds[kind](x, h, tone, mix(tone, deep, 0.45), berry); x.restore() }
    // From the edges inwards, the far ones darker.
    for (let i = 0; i < 46; i++) { const a = (i / 46) * Math.PI * 2, px = 540 + Math.cos(a) * 640, py = 675 + Math.sin(a) * 790; grow(i % 3 === 1 ? 1 : 0, px, py, a - Math.PI / 2 + (r() - 0.5) * 0.9, 300 + r() * 130, mix(leaves[i % 4], deep, 0.55)) }
    x.save()
    x.shadowColor = '#00000050'; x.shadowBlur = 26 * Math.hypot(x.getTransform().a, x.getTransform().b)
    arch(x, 0, tight); x.fillStyle = page; x.fill()
    x.restore()
    x.strokeStyle = rule; x.lineWidth = 3; arch(x, 16, tight); x.stroke()
    x.lineWidth = 1.4; arch(x, 25, tight); x.stroke()
    // In front they grow over the edge of the page, but not into the bill.
    for (const [kind, px, py, turn, h, tone] of [
      [1, -30, 250, 0.72, 330, 1], [0, 10, 30, 2.2, 300, 0], [2, 250, -40, 3.5, 210, 2], [1, 1110, 250, -0.72, 330, 1], [0, 1070, 30, -2.2, 300, 0], [2, 830, -40, -3.5, 210, 2], [0, -20, 480, 0.35, 240, 3], [0, 1100, 480, -0.35, 240, 3],
      [2, -14, 760, 0.42, 230, 2], [1, 1094, 780, -0.4, 250, 2], [1, 30, 1080, 0.05, 260, 0], [0, 1056, 1100, -0.06, 250, 0], [0, -30, 1330, 0.5, 270, 1], [0, 1110, 1330, -0.5, 270, 1], [1, 40, 1400, 1.05, 330, 3], [1, 1040, 1400, -1.05, 330, 3], [2, 150, 1392, 0.72, 200, 2], [2, 930, 1392, -0.72, 200, 2],
    ] as const) grow(kind, px, py, turn, tight ? h * 0.5 : h, leaves[tone])
    lay(x, 'cotton', 0.6)
  },
}
