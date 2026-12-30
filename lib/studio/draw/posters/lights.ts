import { circle, scaleOf, shade } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, page, ridge, type Look } from './look'

const COLORS = [['#0d0a24', '#3b1470', '#ff4fa0', '#4fe0ff', '#ffe45e'], ['#04171b', '#0a4a4f', '#3dffb0', '#ffd24a', '#ff7a4f'], ['#19060f', '#6d1030', '#ff6a3d', '#ffb0d0', '#ffe08a']] as const

export const look: Look = {
  head: 'syne', body: 'clean', between: '✦', aside: { font: 'mono' }, caps: true, title: [70, 74, 940, 176], bill: [80, 300, 920, 716], mark: [540, 1322, 30],
  tight: { title: [70, 46, 940, 120], most: 120, bill: [66, 196, 948, 1050] },
  letters: [['#ffffff', '#ffe45e', '#f3eeff', '#5ae4ff'], ['#ffffff', '#8dffd2', '#e9fff6', '#ffd24a'], ['#fff6f0', '#ffd0e2', '#ffeee6', '#ffe08a']],
  ground(x, color, r, tight) {
    const [dark, deep, one, two, three] = COLORS[color], cs = [one, two, three]
    page(x, [0, dark], [0.62, deep], [1, mix(deep, one, 0.32)])
    for (let i = 0; i < 150; i++) { x.fillStyle = `rgba(255,255,255,${r() * 0.6})`; circle(x, r() * W, r() * 1000, r() * 2.2); x.fill() }
    x.save()
    x.globalCompositeOperation = 'screen'
    for (let i = 0; i < 9; i++) { const from = 120 + i * 105, lean = (r() - 0.5) * 520, light = shade(x, [from, H], [from + lean, tight ? 1000 : 700], [[0, `${cs[i % 3]}66`], [1, `${cs[i % 3]}00`]]); x.fillStyle = light; x.beginPath(); x.moveTo(from - 6, H); x.lineTo(from + lean - 46, 660); x.lineTo(from + lean + 46, 660); x.lineTo(from + 6, H); x.fill() }
    x.restore()
    // A wheel of lamps, seen from far away; further still where there are many names.
    x.save()
    x.translate(842, tight ? 1286 : 1178)
    if (tight) x.scale(0.24, 0.24)
    x.lineWidth = 2.4; x.strokeStyle = `${one}aa`
    for (const size of [150, 134]) { circle(x, 0, 0, size); x.stroke() }
    for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8, [dx, dy] = [Math.cos(a), Math.sin(a)]; x.strokeStyle = `${two}55`; x.beginPath(); x.moveTo(0, 0); x.lineTo(dx * 134, dy * 134); x.stroke(); x.save(); x.shadowColor = cs[i % 3]; x.shadowBlur = 22 * scaleOf(x); x.fillStyle = cs[i % 3]; circle(x, dx * 150, dy * 150, 7); x.fill(); x.restore() }
    x.restore()
    ridge(x, r, 1296, 26, dark, 8)
    x.fillStyle = dark
    if (!tight) { x.beginPath(); x.moveTo(842, 1180); x.lineTo(772, H); x.lineTo(790, H); x.lineTo(842, 1200); x.lineTo(894, H); x.lineTo(912, H); x.fill() }
    lay(x, 'news', 0.25)
  },
}
