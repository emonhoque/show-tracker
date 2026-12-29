import { box, circle } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, type Look } from './look'

const COLORS = [['#ece6d3', '#e4603a', '#17697a', '#0d2c3f'], ['#f4dcd0', '#c23b5e', '#3a5ba0', '#1c2250'], ['#0e2a36', '#ffb44a', '#2f8f94', '#e9f1e4']] as const

export const look: Look = {
  head: 'display', body: 'clean', between: '~', aside: { font: 'display', italic: true, larger: 1.18 }, title: [80, 344, 920, 104], most: 136, bill: [80, 478, 920, 660], mark: [540, 1184, 38],
  tight: { title: [70, 206, 940, 84], most: 92, bill: [60, 312, 960, 890], mark: [540, 1232, 32] },
  letters: [['#0d2c3f', '#0d2c3f', '#17394c', '#a33a18'], ['#1c2250', '#1c2250', '#2b2f5c', '#a42a4c'], ['#fff6e2', '#fff6e2', '#dfeae2', '#ffb44a']],
  ground(x, color, _, tight) {
    const [paper, sun, one, two] = COLORS[color], up = tight ? 116 : 0
    box(x, paper, 0, 0, W, H)
    x.fillStyle = sun
    circle(x, 540, 190 - up, tight ? 100 : 132)
    x.fill()
    const wave = (y: number, tone: string, phase: number, deep: number) => {
      x.fillStyle = tone
      x.beginPath()
      for (let i = 0; i <= W; i += 10) x.lineTo(i, y + Math.sin(i / 70 + phase) * 13)
      for (let i = W; i >= 0; i -= 10) x.lineTo(i, y + deep + Math.sin(i / 70 + phase + 0.35) * 13)
      x.fill()
    }
    for (const [y, tone, phase] of [[168, one, 0], [214, two, 1.3], [260, one, 2.6]] as const) wave(y - up, tone, phase, tight ? 20 : 26)
    for (let i = 0; i < 4; i++) wave((tight ? 1276 : 1240) + i * (tight ? 25 : 34), i % 2 ? two : one, i * 1.4, i === 3 ? 60 : 18)
    lay(x, 'cotton', 0.6)
  },
}
