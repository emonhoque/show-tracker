import { box, circle } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, type Look } from './look'

const COLORS = [['#f3efe4', '#e6321f', '#17171a'], ['#f2efe6', '#1f4fd8', '#15161c'], ['#ffd84a', '#e3256b', '#191317']] as const

export const look: Look = {
  head: 'narrow', body: 'narrow', between: '/', aside: { font: 'typed' }, caps: true, left: true, title: [64, 60, 952, 236], bill: [64, 366, 952, 860], mark: [992, 1306, 42],
  tight: { title: [64, 48, 952, 140], bill: [64, 242, 952, 1000] },
  letters: [['#17171a', '#d42a18', '#17171a', '#d42a18'], ['#15161c', '#1f4fd8', '#15161c', '#1f4fd8'], ['#191317', '#c3175a', '#191317', '#c3175a']],
  ground(x, color, _, tight) {
    const [paper, ink, black] = COLORS[color]
    box(x, paper, 0, 0, W, H)
    x.save()
    x.globalAlpha = 0.2
    x.fillStyle = ink
    for (let y = 0; y < H; y += 20) for (let i = 0; i < W; i += 20) { const size = 10.5 * Math.max(0, 1 - Math.hypot(i - 880, y - 1000) / 640); if (size > 0.6) { circle(x, i + ((y / 20) % 2) * 10, y, size); x.fill() } }
    x.restore()
    box(x, black, 64, tight ? 208 : 318, 952, 10)
    box(x, black, 64, 1262, 952, 10)
    lay(x, 'news', 0.45)
  },
}
