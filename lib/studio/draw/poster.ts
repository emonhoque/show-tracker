import { PAGE } from '@/lib/journal/document'
import { box, canvasOf, circle, hash, inside, penOf, rnd, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { drawRun, faceOf, widthOf } from '@/lib/journal/draw/type'
import { actsOn, byName, daysOf, type FestivalDocument, type PosterDesign, type Tier } from '../festival'
import { say } from './words'

// The poster of a dream festival: a painted ground, the name, and a bill that finds the largest type that fits. Two ways to read a bill are used by real
// festivals: size by billing, and everybody equal from A to Z. No real festival's name, mark or artwork is copied, and every poster says what it is.

const { w: W, h: H } = PAGE
type R = () => number
type Four = readonly [string, string, string, string]
interface Look {
  name: string
  head: string
  body: string
  /** The headline's own look. */
  headItalic?: true
  /** Letters: title, headliners, everybody else, days. */
  letters: readonly [Four, Four, Four]
  title: readonly [number, number, number, number]
  /** The largest letters of the title, where something is painted close to it. */
  most?: number
  bill: readonly [number, number, number, number]
  between: string
  caps?: true
  left?: true
  /** The line at the foot, and its height. */
  foot: number
  ground: (x: Pen, color: number, r: R) => void
}

const page = (x: Pen, ...stops: (readonly [number, string])[]) => box(x, shade(x, [0, 0], [0, H], stops), 0, 0, W, H)
/** A line of hills over the whole width. */
function ridge(x: Pen, r: R, y: number, h: number, color: string | CanvasGradient, n = 6) {
  x.fillStyle = color
  x.beginPath()
  x.moveTo(0, H)
  x.lineTo(0, y)
  let before = y
  for (let i = 1; i <= n; i++) { const right = (i * W) / n, next = y + (r() - 0.5) * h; x.quadraticCurveTo(right - W / n / 2, before + (r() - 0.5) * h * 1.6, right, next); before = next }
  x.lineTo(W, H)
  x.fill()
}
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

const DUSKS = [
  { sky: ['#f7a14a', '#ea5a47', '#8e2f63', '#2a1440'], sun: '#ffd27a', far: '#a53a5e', near: '#5c2255' },
  { sky: ['#f6c9b0', '#d987a0', '#6a4c93', '#1b1f45'], sun: '#fff0d8', far: '#8a5a95', near: '#46377a' },
  { sky: ['#ffd86b', '#f28c38', '#b4402e', '#3a1017'], sun: '#fff3c4', far: '#c4532f', near: '#7c2425' },
] as const
const LIGHTS = [['#0d0a24', '#3b1470', '#ff4fa0', '#4fe0ff', '#ffe45e'], ['#04171b', '#0a4a4f', '#3dffb0', '#ffd24a', '#ff7a4f'], ['#19060f', '#6d1030', '#ff6a3d', '#ffb0d0', '#ffe08a']] as const
const MEADOWS = [['#fbf0d8', '#24603f', '#ff7352', '#ffc93c', '#f4a6c0'], ['#dfeaf3', '#1f4e6b', '#f2545b', '#ffd166', '#ffffff'], ['#24382c', '#7fa66a', '#ffb347', '#f7e9c8', '#e4738a']] as const
const TIDES = [['#ece6d3', '#e4603a', '#17697a', '#0d2c3f'], ['#f4dcd0', '#c23b5e', '#3a5ba0', '#1c2250'], ['#0e2a36', '#ffb44a', '#2f8f94', '#e9f1e4']] as const
const PRINTS = [['#f3efe4', '#e6321f', '#17171a'], ['#f2efe6', '#1f4fd8', '#15161c'], ['#ffd84a', '#e3256b', '#191317']] as const
const NIGHTS = [['#0e0d11', '#d9a441', '#efe7d6'], ['#0b1522', '#9fc4e8', '#eef3f8'], ['#1d0f14', '#e58f7a', '#f8e9e0']] as const

export const POSTERS: Record<PosterDesign, Look> = {
  dusk: {
    name: 'Dusk', head: 'anton', body: 'clean', between: '•', caps: true, title: [80, 48, 920, 150], most: 166, bill: [70, 444, 940, 822], foot: 1312,
    letters: [['#fff4df', '#fff4df', '#ffe6cc', '#ffd34f'], ['#ffffff', '#ffffff', '#efe3f7', '#ffd9b8'], ['#fff8e4', '#fff8e4', '#ffe2c2', '#ffd45c']],
    ground(x, color, r) {
      const { sky, sun, far, near } = DUSKS[color]
      page(x, [0, sky[0]], [0.2, sky[1]], [0.42, sky[2]], [1, sky[3]])
      x.fillStyle = sun
      circle(x, 540, 368, 142)
      x.fill()
      // Haze lies in front of the sun in bands.
      for (let i = 0; i < 5; i++) box(x, mix(sky[1], sky[2], i / 5), 380, 318 + i * 21, 320, 4 + i * 2.4)
      ridge(x, r, 392, 46, far)
      ridge(x, r, 428, 64, near)
      box(x, shade(x, [0, 410], [0, H], [[0, `${near}00`], [0.14, mix(near, sky[3], 0.35)], [1, sky[3]]]), 0, 400, W, H)
      lay(x, 'news', 0.35)
    },
  },
  lights: {
    name: 'Night lights', head: 'syne', body: 'clean', between: '✦', caps: true, title: [70, 74, 940, 176], bill: [80, 300, 920, 716], foot: 1312,
    letters: [['#ffffff', '#ffe45e', '#f3eeff', '#5ae4ff'], ['#ffffff', '#8dffd2', '#e9fff6', '#ffd24a'], ['#fff6f0', '#ffd0e2', '#ffeee6', '#ffe08a']],
    ground(x, color, r) {
      const [dark, deep, one, two, three] = LIGHTS[color], cs = [one, two, three]
      page(x, [0, dark], [0.62, deep], [1, mix(deep, one, 0.32)])
      for (let i = 0; i < 150; i++) { x.fillStyle = `rgba(255,255,255,${r() * 0.6})`; circle(x, r() * W, r() * 1000, r() * 2.2); x.fill() }
      x.save()
      x.globalCompositeOperation = 'screen'
      for (let i = 0; i < 9; i++) { const from = 120 + i * 105, lean = (r() - 0.5) * 520, light = shade(x, [from, H], [from + lean, 700], [[0, `${cs[i % 3]}66`], [1, `${cs[i % 3]}00`]]); x.fillStyle = light; x.beginPath(); x.moveTo(from - 6, H); x.lineTo(from + lean - 46, 660); x.lineTo(from + lean + 46, 660); x.lineTo(from + 6, H); x.fill() }
      x.restore()
      // A wheel of lamps, seen from far away.
      x.save()
      x.translate(842, 1178)
      x.lineWidth = 2.4; x.strokeStyle = `${one}aa`
      for (const size of [150, 134]) { circle(x, 0, 0, size); x.stroke() }
      for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8, [dx, dy] = [Math.cos(a), Math.sin(a)]; x.strokeStyle = `${two}55`; x.beginPath(); x.moveTo(0, 0); x.lineTo(dx * 134, dy * 134); x.stroke(); x.save(); x.shadowColor = cs[i % 3]; x.shadowBlur = 16; x.fillStyle = cs[i % 3]; circle(x, dx * 150, dy * 150, 7); x.fill(); x.restore() }
      x.restore()
      ridge(x, r, 1296, 26, dark, 8)
      x.fillStyle = dark
      x.beginPath(); x.moveTo(842, 1180); x.lineTo(772, H); x.lineTo(790, H); x.lineTo(842, 1200); x.lineTo(894, H); x.lineTo(912, H); x.fill()
      lay(x, 'news', 0.25)
    },
  },
  meadow: {
    name: 'Meadow', head: 'display', headItalic: true, body: 'clean', between: '·', title: [90, 122, 900, 160], bill: [100, 316, 880, 668], foot: 1036,
    letters: [['#1d4a35', '#c03a1e', '#1d3d30', '#a3470f'], ['#163c55', '#b52c3c', '#1a3547', '#8a4a00'], ['#f7e9c8', '#ffc987', '#efe9d6', '#f4a6b4']],
    ground(x, color, r) {
      const [paper, green, one, two, three] = MEADOWS[color], petals = [[one, two], [two, one], [three, one]] as [string, string][]
      box(x, paper, 0, 0, W, H)
      for (let i = 0; i < 19; i++) leaf(x, i * 62 - 20 + r() * 24, H + 10, 130 + r() * 130, (r() - 0.5) * 60, i % 3 ? green : mix(green, paper, 0.35))
      for (let i = 0; i < 11; i++) flower(x, 40 + i * 100 + (r() - 0.5) * 50, H - 60 - r() * 110, 42 + r() * 34, ...petals[i % 3], 5 + (i % 3), r() * 3)
      for (const [cx, cy, size, k] of [[52, 40, 96, 0], [1024, 66, 116, 1], [196, 2, 58, 2], [884, 4, 62, 2]] as const) flower(x, cx, cy, size, ...petals[k], 7, 0.3)
      lay(x, 'cotton', 0.6)
    },
  },
  tide: {
    name: 'Tide', head: 'display', body: 'clean', between: '~', title: [80, 344, 920, 104], most: 136, bill: [80, 478, 920, 660], foot: 1196,
    letters: [['#0d2c3f', '#0d2c3f', '#17394c', '#a33a18'], ['#1c2250', '#1c2250', '#2b2f5c', '#a42a4c'], ['#fff6e2', '#fff6e2', '#dfeae2', '#ffb44a']],
    ground(x, color) {
      const [paper, sun, one, two] = TIDES[color]
      box(x, paper, 0, 0, W, H)
      x.fillStyle = sun
      circle(x, 540, 190, 132)
      x.fill()
      const wave = (y: number, tone: string, phase: number, deep: number) => {
        x.fillStyle = tone
        x.beginPath()
        for (let i = 0; i <= W; i += 10) x.lineTo(i, y + Math.sin(i / 70 + phase) * 13)
        for (let i = W; i >= 0; i -= 10) x.lineTo(i, y + deep + Math.sin(i / 70 + phase + 0.35) * 13)
        x.fill()
      }
      for (const [y, tone, phase] of [[168, one, 0], [214, two, 1.3], [260, one, 2.6]] as const) wave(y, tone, phase, 26)
      for (let i = 0; i < 4; i++) wave(1240 + i * 34, i % 2 ? two : one, i * 1.4, i === 3 ? 60 : 18)
      lay(x, 'cotton', 0.6)
    },
  },
  print: {
    name: 'Two inks', head: 'narrow', body: 'narrow', between: '/', caps: true, left: true, title: [64, 60, 952, 236], bill: [64, 366, 952, 860], foot: 1312,
    letters: [['#17171a', '#d42a18', '#17171a', '#d42a18'], ['#15161c', '#1f4fd8', '#15161c', '#1f4fd8'], ['#191317', '#c3175a', '#191317', '#c3175a']],
    ground(x, color) {
      const [paper, ink, black] = PRINTS[color]
      box(x, paper, 0, 0, W, H)
      x.save()
      x.globalAlpha = 0.2
      x.fillStyle = ink
      for (let y = 0; y < H; y += 20) for (let i = 0; i < W; i += 20) { const size = 10.5 * Math.max(0, 1 - Math.hypot(i - 880, y - 1000) / 640); if (size > 0.6) { circle(x, i + ((y / 20) % 2) * 10, y, size); x.fill() } }
      x.restore()
      box(x, black, 64, 318, 952, 10)
      box(x, black, 64, 1262, 952, 10)
      lay(x, 'news', 0.45)
    },
  },
  midnight: {
    name: 'Midnight', head: 'display', body: 'mono', between: '+', title: [90, 238, 900, 176], bill: [96, 450, 888, 760], foot: 1278,
    letters: [['#f4ecdb', '#f4ecdb', '#d6cdbb', '#d9a441'], ['#eef3f8', '#eef3f8', '#c9d6e3', '#9fc4e8'], ['#f8e9e0', '#f8e9e0', '#e2cbc1', '#e58f7a']],
    ground(x, color, r) {
      const [dark, line, moon] = NIGHTS[color]
      box(x, dark, 0, 0, W, H)
      x.strokeStyle = line; x.lineWidth = 3; x.strokeRect(36, 36, W - 72, H - 72)
      x.lineWidth = 1.4; x.strokeRect(48, 48, W - 96, H - 96)
      // The phases of the moon, the full one in the middle.
      for (const k of [-3, -2, -1, 0, 1, 2, 3]) {
        const size = k ? 30 : 58, cx = 540 + k * 104 + Math.sign(k) * 22, cy = 142, form = () => circle(x, cx, cy, size)
        inside(x, form, () => {
          box(x, moon, cx - size, cy - size, size * 2, size * 2)
          if (k) { x.fillStyle = dark; circle(x, cx - Math.sign(k) * size * (Math.abs(k) - 0.55) * -0.62, cy, size * 1.02); if (Math.abs(k) < 3) circle(x, cx + Math.sign(k) * size * (1.5 - Math.abs(k) * 0.5), cy, size * 1.04); x.fill() }
        })
        x.strokeStyle = `${line}99`; x.lineWidth = 1.4; form(); x.stroke()
      }
      for (let i = 0; i < 110; i++) { x.fillStyle = `${moon}${Math.round(20 + r() * 90).toString(16).padStart(2, '0')}`; box(x, x.fillStyle, 60 + r() * 960, 60 + r() * 1230, 2, 2) }
      lay(x, 'smooth', 0.4)
    },
  },
}

interface Row { y: number; size: number; font: string; names: string[]; tone: 1 | 2 | 3; italic?: boolean }
export interface BillPlan { rows: Row[]; columns: { x: number; w: number; day: string; names: string[] }[] | null; size: number; daySize: number; h: number; /** The smallest letters on the poster. */ smallest: number }

/** Lines of whole names, about equally long. A name is never broken. */
function lines(names: readonly string[], font: string, size: number, w: number, between: string): string[][] {
  const gap = widthOf(` ${between} `, font, true), room = w / size, wide = names.map((name) => widthOf(name, font, true))
  const fill = (limit: number) => {
    const all: string[][] = []
    let used = Infinity
    names.forEach((name, i) => { if (used + gap + wide[i] > limit) { all.push([name]); used = wide[i] } else { all.at(-1)!.push(name); used += gap + wide[i] } })
    return all
  }
  const n = fill(room).length
  if (n < 2) return fill(room)
  let low = room / 2, high = room
  for (let i = 0; i < 8; i++) { const middle = (low + high) / 2; if (fill(middle).length > n) low = middle; else high = middle }
  return fill(high)
}

/** Where every name goes: the largest type at which the whole bill fits its place. */
export function planBill(festival: FestivalDocument): BillPlan {
  const look = POSTERS[festival.design], [, , w, h] = look.bill, { head, body, between } = look, print = (name: string) => (look.caps ? name.toLocaleUpperCase('en-US') : name)
  const days = daysOf(festival).map((day, i) => ({ day, acts: actsOn(festival, i) })).filter(({ acts }) => acts.length), az = festival.order === 'az'
  if (az && festival.days > 1 && days.length > 1) { // a column for each day, while the names stay readable
    const gap = 28, column = (w - gap * (days.length - 1)) / days.length, most = Math.max(...days.map(({ acts }) => acts.length)), widest = Math.max(...festival.acts.map(({ name }) => widthOf(print(name), body, true)))
    const size = Math.floor(Math.min(46, (h - 70) / most / 1.24, column / widest))
    if (size >= 19) {
      const daySize = Math.floor(Math.min(48, ...days.map(({ day }) => column / widthOf(print(day), head, true))))
      return { rows: [], columns: days.map(({ day, acts }, i) => ({ x: i * (column + gap), w: column, day: print(day), names: [...acts].sort(byName).map(({ name }) => print(name)) })), size, daySize, h: 70 + most * size * 1.24, smallest: size }
    }
  }
  let best: BillPlan = { rows: [], columns: null, size: 0, daySize: 0, h: 0, smallest: 999 }
  for (let k = 1.7; k > 0.1; k *= 0.965) {
    const rows: Row[] = []
    let y = 0
    const add = (names: string[], font: string, wanted: number, lead: number, tone: Row['tone'], italic?: boolean) => {
      if (!names.length) return
      const size = Math.floor(Math.min(wanted, w / Math.max(...names.map((name) => widthOf(name, font, true, italic)))))
      for (const line of lines(names, font, size, w, between)) { y += size * lead; rows.push({ y, size, font, names: line, tone, italic }) }
      y += size * 0.32
    }
    days.forEach(({ day, acts }, i) => {
      if (i) y += 26 * k + 10
      if (day) { const size = Math.round(Math.max(28, 44 * k)); y += size; rows.push({ y, size, font: body, names: [print(day)], tone: 3 }); y += size * 0.12 }
      if (az) { add([...acts].sort(byName).map(({ name }) => print(name)), body, 60 * k, 1.28, 2); return }
      const of = (tier: Tier) => acts.filter((act) => act.tier === tier).map(({ name }) => print(name))
      add(of(0), head, Math.max(128 * k, 98 * k ** 0.85), faceOf(head).cap + 0.26, 1, look.headItalic)
      add(of(1), body, 58 * k ** 0.85, 1.2, 2)
      add(of(2), body, 36 * k ** 0.6, 1.28, 2)
    })
    best = { rows, columns: null, size: 0, daySize: 0, h: y, smallest: Math.min(999, ...rows.map(({ size }) => size)) }
    if (y <= h) break
  }
  return best
}
export const billFits = (festival: FestivalDocument) => planBill(festival).h <= POSTERS[festival.design].bill[3] + 1

/** The grounds are the slowest part and change only with design and colours. */
const grounds = new Map<string, HTMLCanvasElement>()
function groundOf(design: PosterDesign, color: number, width: number): HTMLCanvasElement {
  const key = `${design}${color}@${width}`, made = grounds.get(key)
  if (made) return made
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  POSTERS[design].ground(x, color, rnd(hash(design)))
  // One large ground at a time: a phone has no memory for more.
  if (width > 700) for (const [other, one] of grounds) if (one.width > 700) { one.width = one.height = 0; grounds.delete(other) }
  grounds.set(key, canvas)
  return canvas
}

export const POSTER_LINE = 'A dream festival'

export function drawPoster(x: Pen, festival: FestivalDocument, width: number, words = true) {
  const look = POSTERS[festival.design], letters = look.letters[festival.color] ?? look.letters[0]
  x.save()
  x.drawImage(groundOf(festival.design, festival.color in look.letters ? festival.color : 0, width), 0, 0, W, H)
  x.textBaseline = 'alphabetic'
  x.textAlign = 'left'
  const [left, top, w, h] = look.bill, align = look.left ? 'left' as const : 'center' as const
  say(x, festival.name.trim() || 'Untitled', look.head, letters[0], look.title, { max: look.most ?? 220, min: 26, align, va: 'm', lh: faceOf(look.head).cap + 0.24, ...(look.caps && { caps: true }), ...(look.headItalic && { italic: true }) })
  if (words) {
    const plan = planBill(festival), start = top + (look.left ? 0 : Math.max(0, (h - plan.h) / 2) * 0.7)
    const line = (text: string, font: string, size: number, y: number, from: number, room: number, italic?: boolean) => drawRun(x, text, font, look.left ? from : from + (room - widthOf(text, font, true, italic) * size) / 2, y, size, true, italic)
    for (const column of plan.columns ?? []) {
      x.fillStyle = letters[3]
      line(column.day, look.head, plan.daySize, start + 44, left + column.x, column.w)
      x.fillStyle = letters[2]
      column.names.forEach((name, i) => line(name, look.body, plan.size, start + 70 + (i + 0.84) * plan.size * 1.24, left + column.x, column.w))
    }
    for (const { y, size, font, names, tone, italic } of plan.rows) { x.fillStyle = letters[tone]; line(names.join(` ${look.between} `), font, size, start + y - size * 0.18, left, w, italic) }
  }
  // So that nobody takes it for the poster of a festival one can go to.
  say(x, POSTER_LINE, look.body, letters[2], [left, look.foot - 24, w, 34], { max: 24, align, bold: true, ...(look.caps && { caps: true }) })
  x.restore()
}

export function posterPicture(festival: FestivalDocument, width: number): HTMLCanvasElement {
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  drawPoster(x, festival, width)
  return canvas
}
