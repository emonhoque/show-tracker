import { circle, noise, rnd } from '@/lib/journal/draw/canvas'
import { rgb } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { bend, field, H, setWords, W, type Look } from './look'

/** The deep color behind the bill, then four that run into each other, and the letters. */
const COLORS = [['#34104f', '#ff5a1f', '#ffb81c', '#f0287f', '#6d2bd1', '#fff0c9'], ['#062b45', '#12a99b', '#ffd23f', '#ff5b39', '#0c5f8c', '#fff3cf'], ['#143a1c', '#f77fb8', '#ffe04a', '#ee5a24', '#35a04f', '#fff6d6']] as const

export const look: Look = {
  head: 'groove', body: 'clean', between: '❋', aside: { font: 'display', italic: true, larger: 1.2 }, title: [96, 92, 888, 246], bill: [142, 462, 796, 720], mark: [540, 1226, 36], tight: { title: [110, 60, 860, 116], bill: [104, 262, 872, 936] }, sizes: [0.74, 0.96, 1],
  letters: [['#fff0c9', '#ffc247', '#fff0c9', '#ff9d6b'], ['#fff3cf', '#ffd84f', '#fff3cf', '#5fe0d0'], ['#fff6d6', '#ffe45c', '#fff6d6', '#ffa6d0']],
  ground(x, color, r, tight) {
    const tones = COLORS[color].slice(1, 5).map(rgb), dark = rgb(COLORS[color][0]), wide = noise(r, 64), slow = noise(rnd(9), 64)
    // Colors that run out from the middle and are bent on their way, with a dark line where two meet.
    field(x, [0, 0, W, H], (px, py) => {
      const bx = wide(px / 210 + 3, py / 210 + 3) - 0.5, by = slow(px / 210 + 9, py / 210 + 5) - 0.5, dx = px - 540 + bx * 300, dy = (py - 700) * 0.86 + by * 300
      const v = Math.hypot(dx, dy) / 58 + Math.sin(Math.atan2(dy, dx) * 6 + bx * 6) * 0.62 + 40, n = Math.floor(v), part = v - n, near = Math.min(part, 1 - part) * 58
      const [red, green, blue] = tones[n % 4], ink = Math.min(1, Math.max(0, (near - 2.4) / 2))
      return [dark[0] + (red - dark[0]) * ink, dark[1] + (green - dark[1]) * ink, dark[2] + (blue - dark[2]) * ink]
    })
    // The pool the bill stands in.
    const pool = (more: number, fill: string) => {
      x.fillStyle = fill
      x.beginPath()
      for (let i = 0; i <= 240; i++) { const a = (i / 240) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), ripple = 1 + Math.sin(a * 11) * 0.017 + Math.sin(a * 4 + 1) * 0.012; x.lineTo(540 + Math.sign(c) * Math.abs(c) ** 0.42 * ((tight ? 480 : 446) + more) * ripple, (tight ? 738 : 836) + Math.sign(s) * Math.abs(s) ** 0.42 * ((tight ? 524 : 426) + more) * ripple) }
      x.fill()
    }
    pool(34, COLORS[color][0]); pool(24, COLORS[color][2]); pool(12, COLORS[color][3]); pool(0, COLORS[color][0])
    for (const [cx, cy, size] of [[66, 66, 40], [1014, 66, 40], [66, 1284, 40], [1014, 1284, 40]] as const) COLORS[color].slice(0, 5).forEach((tone, i) => { x.fillStyle = tone; circle(x, cx, cy, size * (1 - i * 0.2) + 10); x.fill() })
    lay(x, 'news', 0.35)
  },
  // The letters swell towards the middle and fill the hill they stand in.
  paintTitle(x, words, color, title) {
    const [dark, one, two, , , cream] = COLORS[color], [left, top, w, h] = title, swell = h / look.title[3]
    bend(x, [left - 60, top - 30, w + 120, h + 60], (u) => { const hill = Math.sin(Math.PI * u); return [top + (-4 - 62 * hill + Math.sin(u * 13) * 7) * swell, top + h + (-26 + 60 * hill + Math.sin(u * 13 + 1) * 7) * swell] }, (pen) => {
      const set = setWords(pen, words, 'groove', title, { caps: true, max: 220 }), k = Math.min(1, set.size / 90)
      set.stroke(dark, 58 * k); set.stroke(two, 36 * k); set.stroke(one, 24 * k); set.stroke(dark, 12 * k); set.fill(cream)
    })
  },
}
