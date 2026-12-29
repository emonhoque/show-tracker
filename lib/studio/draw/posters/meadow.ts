import { box, circle, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, type Look } from './look'

const COLORS = [['#fbf0d8', '#24603f', '#ff7352', '#ffc93c', '#f4a6c0'], ['#dfeaf3', '#1f4e6b', '#f2545b', '#ffd166', '#ffffff'], ['#24382c', '#7fa66a', '#ffb347', '#f7e9c8', '#e4738a']] as const

/** A cut-paper flower: rounded petals around a middle. */
function flower(x: Pen, cx: number, cy: number, size: number, petal: string, middle: string, n: number, turn: number) {
  x.save()
  x.translate(cx, cy)
  x.rotate(turn)
  x.fillStyle = petal
  for (let i = 0; i < n; i++) { x.rotate((Math.PI * 2) / n); x.beginPath(); x.ellipse(0, -size * 0.6, size * 0.31, size * 0.44, 0, 0, 7); x.fill() }
  x.fillStyle = middle
  circle(x, 0, 0, size * 0.28)
  x.fill()
  x.restore()
}

/** A leaf as if cut with scissors, from its stem up. */
function leaf(x: Pen, cx: number, base: number, h: number, lean: number, color: string) {
  x.fillStyle = color
  x.beginPath()
  x.moveTo(cx, base)
  x.bezierCurveTo(cx - h * 0.34 + lean, base - h * 0.35, cx - h * 0.2 + lean, base - h * 0.85, cx + lean, base - h)
  x.bezierCurveTo(cx + h * 0.24 + lean, base - h * 0.75, cx + h * 0.3 + lean, base - h * 0.3, cx, base)
  x.fill()
}

export const look: Look = {
  head: 'display', headItalic: true, body: 'clean', between: '·', aside: { font: 'book', italic: true, larger: 1.1 }, title: [90, 122, 900, 160], bill: [100, 316, 880, 668], mark: [540, 1030, 40],
  tight: { title: [150, 52, 780, 120], most: 124, bill: [64, 214, 952, 930], mark: [540, 1184, 34] },
  letters: [['#1d4a35', '#c03a1e', '#1d3d30', '#a3470f'], ['#163c55', '#b52c3c', '#1a3547', '#8a4a00'], ['#f7e9c8', '#ffc987', '#efe9d6', '#f4a6b4']],
  ground(x, color, r, tight) {
    const [paper, green, one, two, three] = COLORS[color], petals = [[one, two], [two, one], [three, one]] as [string, string][], k = tight ? 0.42 : 1
    box(x, paper, 0, 0, W, H)
    for (let i = 0; i < 19; i++) leaf(x, i * 62 - 20 + r() * 24, H + 10, (130 + r() * 130) * k, (r() - 0.5) * 60, i % 3 ? green : mix(green, paper, 0.35))
    for (let i = 0; i < 11; i++) flower(x, 40 + i * 100 + (r() - 0.5) * 50, H - (60 + r() * 110) * k, (42 + r() * 34) * (tight ? 0.62 : 1), ...petals[i % 3], 5 + (i % 3), r() * 3)
    for (const [cx, cy, size, n] of [[52, 40, 96, 0], [1024, 66, 116, 1], [196, 2, 58, 2], [884, 4, 62, 2]] as const) flower(x, cx, cy, size, ...petals[n], 7, 0.3)
    lay(x, 'cotton', 0.6)
  },
}
