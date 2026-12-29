import { box, circle, inside, type Pen } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, setWords, shape, smaller, specks, W, type Look } from './look'

/** Paper and three drums of ink. Where two lie over each other there is a fourth color, and nowhere is one of them quite in its place. */
const COLORS = [['#f6f0e1', '#ff5c86', '#2a50d8', '#ffcf1f'], ['#f3f0e4', '#ff7a35', '#0f7f63', '#f7b9d0'], ['#f7efe0', '#f2453d', '#0b7f94', '#ffc22e']] as const

/** A round of dots, thick on one side and thin on the other. */
function dots(x: Pen, cx: number, cy: number, size: number, step: number, turn: number) {
  const [c, s] = [Math.cos(turn), Math.sin(turn)], n = Math.ceil(size / step)
  x.beginPath()
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const px = (i * c - j * s) * step, py = (i * s + j * c) * step; if (Math.hypot(px, py) > size) continue; const dot = step * (0.2 + 0.5 * (0.5 + py / size / 2)); x.moveTo(cx + px + dot, cy + py); x.arc(cx + px, cy + py, dot, 0, 7) }
  x.fill()
}

export const look: Look = {
  head: 'block', body: 'clean', between: '●', aside: { font: 'typed' }, left: true, title: [66, 70, 620, 330], bill: [66, 540, 948, 584], mark: [1008, 1296, 42], tight: { title: [60, 46, 740, 186], bill: [56, 292, 968, 902] }, sizes: [0.72, 1, 1.02],
  letters: [['#22347f', '#22347f', '#26316a', '#c01648'], ['#0b5b47', '#0b5b47', '#15493c', '#b0410a'], ['#0a5564', '#0a5564', '#154650', '#bb2018']], markInk: ['#22347f', '#0b5b47', '#0a5564'],
  ground(x, color, r, tight) {
    const [paper, one, two, three] = COLORS[color]
    box(x, paper, 0, 0, W, H)
    x.save()
    x.globalCompositeOperation = 'multiply'
    /** With many names what is at the top is drawn smaller, into the corner, and what is at the foot lies lower. */
    const above = (draw: () => void) => smaller(x, tight ? 0.5 : 1, W, 0, draw), below = (draw: () => void) => { x.save(); if (tight) x.translate(0, 74); draw(); x.restore() }
    // The first drum: a sun and a stair.
    x.fillStyle = three
    above(() => { circle(x, 918, 196, 238); x.fill() })
    below(() => { for (let i = 0; i < 5; i++) box(x, three, -10 + i * 74, 1190 + i * 34, 74, 200) })
    // The second: half a record in dots, and waves.
    x.fillStyle = one
    above(() => dots(x, 1016, 384, 186, 15, 0.26))
    below(() => inside(x, () => { x.beginPath(); x.rect(330, 1150, 380, 220) }, () => { for (let i = 0; i < 6; i++) { x.strokeStyle = one; x.lineWidth = 17; x.beginPath(); for (let q = 320; q <= 720; q += 8) x.lineTo(q, 1194 + i * 36 + Math.sin(q / 34 + i * 0.5) * 13); x.stroke() } }))
    x.fillStyle = one
    if (!tight) { circle(x, 106, 466, 36); x.fill() }
    // The third: a hand fan of beams, a ring, and a leaf of four petals.
    above(() => {
      for (let i = 0; i < 7; i++) { const a = -2.62 + i * 0.2; shape(x, two, [[918, 196], [918 + Math.cos(a) * 300, 196 + Math.sin(a) * 300], [918 + Math.cos(a + 0.09) * 300, 196 + Math.sin(a + 0.09) * 300]]) }
      x.strokeStyle = two; x.lineWidth = 30; circle(x, 918, 196, 84); x.stroke()
    })
    x.save()
    x.translate(838, tight ? 1290 : 1238)
    if (tight) x.scale(0.7, 0.7)
    for (let i = 0; i < 8; i++) { x.rotate(Math.PI / 4); x.fillStyle = i % 2 ? one : two; x.beginPath(); x.ellipse(0, -62, 27, 62, 0, 0, 7); x.fill() }
    x.restore()
    x.restore()
    // Ink that did not take.
    specks(x, r, 5200, `${paper}b0`, 4.2)
    lay(x, 'news', 0.55)
  },
  paintTitle(x, words, color, title) {
    const [, one, two] = COLORS[color], set = setWords(x, words, 'block', title, { align: 'left', va: 't', max: 170, lh: 1.03 }), off = Math.min(9, set.size * 0.075)
    x.save()
    x.globalCompositeOperation = 'multiply'
    set.fill(one, -off * 0.4, off * 0.8); set.fill(two, off * 0.5, -off * 0.2)
    x.restore()
  },
  strike(x, put, { size, color }) {
    const [, one, two] = COLORS[color], off = Math.min(6, size * 0.055)
    x.save()
    x.globalCompositeOperation = 'multiply'
    put(one, off, off); put(two)
    x.restore()
  },
}
