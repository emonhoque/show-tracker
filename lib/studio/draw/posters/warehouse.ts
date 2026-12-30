import { box, circle, inside, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, line, setWords, shape, specks, W, type Look } from './look'

/** Wall, its shadows, the light behind the fan, and the paint on the floor. */
const COLORS = [['#1b1c1e', '#08090a', '#f2f0ea', '#f5c518'], ['#c6c4bd', '#17181a', '#ffffff', '#b3260b'], ['#142a36', '#050d13', '#d8f0f7', '#ff8a3c']] as const
const FAN = [742, 262, 300] as const, SMALL_FAN = [866, 118, 176] as const

/** One blade of the fan, pointing up. */
function blade(x: Pen, cx: number, cy: number, r: number, turn: number, fill: string | CanvasGradient) {
  x.save()
  x.translate(cx, cy)
  x.rotate(turn)
  x.fillStyle = fill
  x.beginPath()
  x.moveTo(-r * 0.09, -r * 0.1)
  x.bezierCurveTo(-r * 0.42, -r * 0.4, -r * 0.4, -r * 0.86, -r * 0.16, -r * 0.93)
  x.bezierCurveTo(r * 0.1, -r * 0.98, r * 0.3, -r * 0.9, r * 0.36, -r * 0.78)
  x.bezierCurveTo(r * 0.2, -r * 0.55, r * 0.14, -r * 0.3, r * 0.1, -r * 0.1)
  x.fill()
  x.restore()
}

export const look: Look = {
  head: 'stencil', body: 'narrow', between: '/', aside: { font: 'mono', larger: 0.94 }, caps: true, left: true, title: [44, 52, 214, 1246], bill: [306, 604, 714, 662], mark: [992, 1302, 40],
  tight: { title: [36, 52, 138, 1246], bill: [218, 344, 812, 926] },
  letters: [['#f2f0ea', '#f2f0ea', '#d5d3cb', '#f5c518'], ['#17181a', '#17181a', '#232426', '#9c1f07'], ['#e9f6fa', '#e9f6fa', '#c9e0e8', '#ffad74']],
  ground(x, color, r, tight) {
    const [wall, dark, light, paint] = COLORS[color], [cx, cy, size] = tight ? SMALL_FAN : FAN, pale = color === 1
    box(x, wall, 0, 0, W, H)
    // Corrugated sheet: each rib has a light and a dark side.
    for (let at = 0; at < W; at += 45) box(x, shade(x, [at, 0], [at + 45, 0], [[0, `${dark}${pale ? '34' : '66'}`], [0.3, `${dark}00`], [0.55, `${light}${pale ? '77' : '1c'}`], [0.8, `${dark}00`], [1, `${dark}${pale ? '34' : '66'}`]]), at, 0, 45, H)
    for (let y = 470; y < H; y += 440) { box(x, `${dark}88`, 0, y, W, 5); for (let at = 22; at < W; at += 45) { x.fillStyle = `${dark}aa`; circle(x, at, y - 12, 3.4); x.fill() } }
    // Rust and dirt run down from the seams.
    for (let i = 0; i < 90; i++) { const left = r() * W, y = r() > 0.5 ? 470 : r() * 900, long = 60 + r() * 380; box(x, shade(x, [0, y], [0, y + long], [[0, `${dark}${pale ? '30' : '55'}`], [1, `${dark}00`]]), left, y, 2 + r() * 12, long) }
    // The light that falls through the fan.
    x.save()
    x.globalCompositeOperation = pale ? 'soft-light' : 'screen'
    for (const [from, to, wide] of [[-0.5, -470, 150], [-0.1, -190, 210], [0.45, 150, 170]] as const) shape(x, shade(x, [cx, cy], [cx + to, H], [[0, `${light}66`], [0.75, `${light}0c`], [1, `${light}00`]]), [[cx + size * from - 40, cy], [cx + size * from + 60, cy], [cx + to + wide, H], [cx + to - wide, H]])
    x.restore()
    x.fillStyle = dark
    circle(x, cx, cy, size + 34)
    x.fill()
    x.strokeStyle = mix(wall, light, 0.35)
    x.lineWidth = 7
    circle(x, cx, cy, size + 24)
    x.stroke()
    for (let i = 0; i < 16; i++) { x.fillStyle = mix(wall, light, 0.5); circle(x, cx + Math.cos((i * Math.PI) / 8) * (size + 12), cy + Math.sin((i * Math.PI) / 8) * (size + 12), 4.5); x.fill() }
    inside(x, () => circle(x, cx, cy, size), () => {
      const sky = x.createRadialGradient(cx - 60, cy - 90, 10, cx, cy, size * 1.1)
      sky.addColorStop(0, '#ffffff'); sky.addColorStop(0.5, light); sky.addColorStop(1, mix(light, wall, 0.62))
      box(x, sky, cx - size, cy - size, size * 2, size * 2)
      for (let i = 0; i < 6; i++) blade(x, cx, cy, size, (i * Math.PI) / 3 + 0.25, shade(x, [-size * 0.3, 0], [size * 0.3, 0], [[0, dark], [1, mix(dark, wall, 0.8)]]))
      for (let i = 1; i < 6; i++) { x.strokeStyle = `${dark}dd`; x.lineWidth = 3; circle(x, cx, cy, (size * i) / 6 + 20); x.stroke() }
      for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 4; line(x, dark, 6, [[cx - Math.cos(a) * size, cy - Math.sin(a) * size], [cx + Math.cos(a) * size, cy + Math.sin(a) * size]]) }
      x.fillStyle = dark
      circle(x, cx, cy, 52)
      x.fill()
    })
    // Hazard paint along the foot of the wall.
    inside(x, () => { x.beginPath(); x.rect(306, 1290, 600, 24) }, () => { box(x, dark, 306, 1290, 600, 24); for (let i = 0; i < 20; i++) shape(x, paint, [[286 + i * 44, 1314], [308 + i * 44, 1314], [332 + i * 44, 1290], [310 + i * 44, 1290]]) })
    specks(x, r, 1700, `${dark}77`, 3.6)
    lay(x, 'card', 0.5)
  },
  day: { font: 'stencil', room: 0.16 },
  // Up the wall, from the floor to the roof.
  paintTitle(x, words, color, [left, top, w, h]) {
    x.save()
    x.translate(left, top + h)
    x.rotate(-Math.PI / 2)
    setWords(x, words, 'stencil', [0, 0, h, w], { caps: true, align: 'left', max: 268 }).fill(look.letters[color][0])
    x.restore()
  },
}
