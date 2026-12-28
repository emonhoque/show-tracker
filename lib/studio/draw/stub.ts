import type { Palette } from '@/lib/journal/document'
import { box, canvasOf, cover, hash, inside, penOf, rnd, shade, type Pen, type Picture } from '@/lib/journal/draw/canvas'
import { contrast, isDark, mix, paletteOf } from '@/lib/journal/draw/color'
import { lay, type Grain } from '@/lib/journal/draw/paper'
import { stampPicture } from '@/lib/journal/draw/stamp'
import { dayWords } from '@/lib/journal/facts'
import { againWords, type StubDesign, type StubDocument, type StubFacts, type TornStub } from '../stub'
import { maker, say, sayTurned } from './words'

// A ticket in two parts: the stub the member keeps, and the part that stays at the door until it is torn off. Both are painted from the show's facts
// with the papers, letters and Passport stamps of the Journal. There is no code on it that a door could read.
// The stub, not the door's part, carries the Tally mark, where a printer of that kind of ticket would put it.

export const STUB = { w: 1200, h: 520 } as const
export const DOOR = { w: 340, h: 520 } as const
/** Room around a part for its torn edge and its shadow. */
export const EDGE = 30
const { h: H } = STUB

export interface StubView { document: StubDocument & Partial<Pick<TornStub, 'printed'>>; facts: StubFacts; /** The show's poster, where it has one and it is here. */ poster: Picture | null }
interface Ink { paper: string; ink: string; accent: string; soft: string }
interface Look {
  name: string
  grain: Grain
  strength: number
  colors: readonly [Palette, Palette, Palette, Palette]
  /** Corners at the far end: rounded, or bitten out as on a ticket from a roll. */
  corner: number
  bitten?: true
  /** Where the member's note is written: middle, size and turn. */
  note: readonly [cx: number, cy: number, w: number, h: number, turn: number]
  stub: (x: Pen, view: StubView, ink: Ink) => void
  door: (x: Pen, view: StubView, ink: Ink) => void
}

const number = ({ no }: StubFacts) => `No. ${String(no).padStart(3, '0')}`
const last = (facts: StubFacts) => againWords(facts).join('  ·  ')

/** Fine crossing waves, as printed on paper that is meant to be hard to copy. */
function waves(x: Pen, w: number, top: number, h: number, color: string) {
  inside(x, () => { x.beginPath(); x.rect(-EDGE, top, w + 2 * EDGE, h) }, () => {
    x.strokeStyle = color
    x.lineWidth = 1.4
    for (let k = 0; k < 9; k++) {
      x.beginPath()
      for (let i = -EDGE; i <= w + EDGE; i += 6) x.lineTo(i, top + h / 2 + Math.sin(i / 34 + k * 0.7) * h * 0.36)
      x.stroke()
    }
  })
}
function rules(x: Pen, left: number, right: number, color: string) {
  for (const [y, turn] of [[50, 1], [H - 50, -1]]) { box(x, color, left, y - 2, right - left, 4); box(x, color, left, y + 9 * turn - 1, right - left, 1.6) }
}

export const LOOKS: Record<StubDesign, Look> = {
  office: {
    name: 'Box office', grain: 'card', strength: 0.55, corner: 14, note: [880, 452, 480, 62, -2.5],
    colors: [['#f3e3c3', '#2b2118', '#c98f3c', '#e8cf9a'], ['#f4d3d6', '#3a141d', '#c0566a', '#e9b2ba'], ['#d5e6dc', '#12302a', '#4f9079', '#b3d3c4'], ['#d6e0f0', '#14233d', '#5a7fb8', '#b5c8e4']],
    stub(x, { facts }, { ink, accent, soft }) {
      const { venue, city, day, showName } = facts, { full } = dayWords(day)
      for (const [top, h] of [[0, 72], [H - 24, 24]]) box(x, soft, -EDGE, top, STUB.w + 2 * EDGE, h)
      waves(x, STUB.w, 0, 72, accent)
      say(x, number(facts), 'typed', ink, [60, 92, 300, 40], { max: 34 })
      maker(x, ink, [600, 111, 34])
      say(x, 'TICKET STUB', 'typed', ink, [740, 92, 400, 40], { max: 34, align: 'right' })
      say(x, showName, 'typed', ink, [60, 144, 1080, 168], { max: 96, caps: true, bold: true, va: 'm', lh: 1.06 })
      say(x, venue, 'typed', ink, [60, 326, 540, 62], { max: 38, caps: true, lh: 1.12 })
      say(x, city, 'typed', ink, [60, 390, 540, 36], { max: 30, caps: true })
      say(x, full, 'typed', ink, [640, 330, 500, 44], { max: 38, caps: true, align: 'right' })
      say(x, last(facts), 'typed', ink, [60, 432, 540, 34], { max: 27 })
    },
    door(x, { facts }, { ink, accent, soft }) {
      for (const [top, h] of [[0, 72], [H - 24, 24]]) box(x, soft, -EDGE, top, DOOR.w + 2 * EDGE, h)
      waves(x, DOOR.w, 0, 72, accent)
      say(x, number(facts), 'typed', ink, [40, 92, 260, 40], { max: 34 })
      say(x, facts.showName, 'typed', ink, [40, 160, 262, 200], { max: 42, caps: true, bold: true, lh: 1.1 })
      say(x, dayWords(facts.day).short, 'typed', ink, [40, 390, 260, 40], { max: 36 })
    },
  },
  poster: {
    name: 'Poster', grain: 'smooth', strength: 0.35, corner: 14, note: [838, 452, 580, 60, -2],
    colors: [['#17131f', '#fbf3e4', '#ff7a59', '#3b2f4d'], ['#0f2a2e', '#f3f7ef', '#ffc24b', '#23535a'], ['#3b0f1c', '#fff0ea', '#ff9db0', '#6e2438'], ['#f4eee2', '#16130f', '#c2452d', '#d9cdb5']],
    stub(x, { facts, poster }, { paper, ink, accent, soft }) {
      const { showName, day, venue, city } = facts, left = 500, w = STUB.w - left - 62
      if (poster) cover(x, poster, -EDGE, 0, 440 + EDGE, H, 1, 0.5, 0.3)
      else {
        box(x, shade(x, [0, 0], [440, H], [[0, soft], [1, mix(soft, accent, 0.55)]]), -EDGE, 0, 440 + EDGE, H)
        x.strokeStyle = `${ink}40`; x.lineWidth = 3
        for (let i = 1; i < 9; i++) { x.beginPath(); x.arc(205, H / 2, i * 34, 0, 7); x.stroke() }
      }
      box(x, accent, 440, 0, 9, H)
      box(x, paper, 449, 0, STUB.w, H)
      say(x, showName, 'anton', ink, [left, 46, w, 220], { max: 128, caps: true, lh: 1.02, va: 'm' })
      say(x, dayWords(day).full, 'clean', accent, [left, 284, w - 84, 44], { max: 38, bold: true })
      maker(x, accent, [STUB.w - 98, 304, 38])
      say(x, [venue, city].filter(Boolean).join(', '), 'clean', ink, [left, 330, w, 62], { max: 32, lh: 1.14 })
      say(x, [number(facts), ...againWords(facts)].join('  ·  '), 'clean', mix(ink, paper, 0.25), [left, 392, w, 32], { max: 25 })
    },
    door(x, { facts }, { ink, accent }) {
      sayTurned(x, facts.showName, 'anton', ink, [145, H / 2, H - 70, 130], -90, { max: 84, caps: true, lh: 1.02 })
      sayTurned(x, dayWords(facts.day).long, 'clean', accent, [262, H / 2, H - 70, 44], -90, { max: 34, bold: true })
    },
  },
  roll: {
    name: 'Off the roll', grain: 'news', strength: 0.6, corner: 36, bitten: true, note: [600, 440, 560, 50, -1.5],
    colors: [['#d8452b', '#fff4df', '#ffd9a0', '#b83420'], ['#e3a51d', '#2b1b06', '#7a3b0b', '#c98a0d'], ['#256f5b', '#f6f3e2', '#f2c14e', '#1b5646'], ['#2a5f9e', '#f7f3e6', '#ffc9b5', '#1f4b80']],
    stub(x, { facts }, { paper, ink, accent }) {
      const { showName, venue, city, day } = facts, left = 214, w = STUB.w - 2 * left
      x.strokeStyle = ink; x.lineWidth = 5; x.strokeRect(54, 40, STUB.w - 108, H - 80)
      x.lineWidth = 1.8; x.strokeRect(66, 52, STUB.w - 132, H - 104)
      // Set into the frame, which stops on both sides of it.
      box(x, paper, STUB.w / 2 - 38, 30, 76, 32)
      maker(x, ink, [STUB.w / 2, 46, 36])
      for (const [cx, turn] of [[122, -90], [STUB.w - 122, 90]]) {
        sayTurned(x, 'TICKET STUB', 'anton', accent, [cx, H / 2, H - 130, 84], turn, { max: 70 })
        box(x, ink, cx < 400 ? 180 : STUB.w - 182, 52, 1.8, H - 104)
      }
      say(x, showName, 'wide', ink, [left, 72, w, 172], { max: 92, align: 'center', va: 'm', lh: 1.02 })
      say(x, dayWords(day).long, 'clean', accent, [left, 258, w, 42], { max: 36, bold: true, align: 'center' })
      say(x, [venue, city].filter(Boolean).join(', '), 'clean', ink, [left, 302, w, 62], { max: 32, bold: true, align: 'center', lh: 1.14 })
      say(x, [number(facts), ...againWords(facts)].join('  ·  '), 'typed', ink, [left, 366, w, 34], { max: 25, align: 'center' })
    },
    door(x, { facts }, { ink, accent }) {
      x.strokeStyle = ink; x.lineWidth = 5; x.strokeRect(48, 40, DOOR.w - 86, H - 80)
      sayTurned(x, 'TICKET', 'anton', accent, [150, H / 2, H - 120, 130], -90, { max: 120 })
      sayTurned(x, number(facts), 'typed', ink, [258, H / 2, H - 130, 40], -90, { max: 30 })
    },
  },
  club: {
    name: 'Club', grain: 'smooth', strength: 0.3, corner: 14, note: [310, 452, 480, 56, -2],
    colors: [['#0e0e12', '#f4f4f1', '#c8f04a', '#24242c'], ['#0c0d16', '#f1f0ff', '#8f7bff', '#20223a'], ['#120b0e', '#fff1f1', '#ff5a6e', '#2c1b21'], ['#ecebe6', '#111114', '#ff4b1f', '#d2d0c8']],
    stub(x, { facts }, { paper, ink, accent, soft }) {
      const { showName, venue, city, day } = facts, { month, date, year } = dayWords(day), two = (n: number) => String(n).padStart(2, '0'), r = rnd(hash(showName + day))
      say(x, `${two(month)}.${two(date)}`, 'wide', accent, [54, 48, 540, 190], { max: 190, va: 'm' })
      say(x, String(year), 'wide', ink, [58, 236, 240, 74], { max: 66 })
      maker(x, mix(ink, paper, 0.3), [566, 266, 46])
      box(x, soft, 632, 48, 2, H - 96)
      x.lineCap = 'round'; x.strokeStyle = accent; x.lineWidth = 4
      // The shape of a night: it builds, breaks and comes back.
      for (let i = 0; i < 56; i++) { const t = i / 55, l = 7 + (0.35 + 0.65 * r()) * 118 * Math.abs(Math.sin(t * Math.PI * 1.5 + 0.25)) * (1 - 0.35 * t); x.beginPath(); x.moveTo(676 + i * 8.4, 112 - l / 2); x.lineTo(676 + i * 8.4, 112 + l / 2); x.stroke() }
      say(x, showName, 'mono', ink, [672, 200, 470, 176], { max: 60, caps: true, lh: 1.14 })
      say(x, venue, 'mono', ink, [58, 330, 540, 42], { max: 33, caps: true })
      say(x, city, 'mono', accent, [58, 374, 540, 38], { max: 28, caps: true })
      say(x, [number(facts), ...againWords(facts)].join(' / '), 'mono', mix(accent, ink, 0.3), [672, 412, 470, 60], { max: 26, caps: true, va: 'b' })
    },
    door(x, { facts }, { ink, accent }) {
      const { month, date } = dayWords(facts.day)
      say(x, String(month).padStart(2, '0'), 'wide', accent, [44, 60, 240, 150], { max: 150, va: 'm' })
      say(x, String(date).padStart(2, '0'), 'wide', accent, [44, 206, 240, 150], { max: 150, va: 'm' })
      say(x, facts.venue, 'mono', ink, [46, 388, 252, 76], { max: 28, caps: true })
    },
  },
  press: {
    name: 'Letterpress', grain: 'kraft', strength: 0.75, corner: 14, note: [420, 430, 720, 48, -1.5],
    colors: [['#dcc8a3', '#2f2318', '#8c2f1f', '#c7ae82'], ['#e9e4d6', '#1d2a33', '#2f5d6b', '#d3ccb8'], ['#cfd3c0', '#23291b', '#6b3d1f', '#b7bda3'], ['#e6cdbf', '#33191a', '#7a2f3d', '#d3b0a0']],
    stub(x, view, { ink, accent }) {
      const { facts } = view, { showName, venue, city, day } = facts, w = 760
      rules(x, 60, STUB.w - 60, ink)
      say(x, showName, 'display', ink, [60, 72, w, 176], { max: 126, va: 'm', lh: 0.94 })
      say(x, dayWords(day).full, 'display', accent, [60, 254, w, 50], { max: 44, italic: true })
      say(x, [venue, city].filter(Boolean).join(', '), 'book', ink, [60, 306, w, 60], { max: 33, lh: 1.12 })
      say(x, [number(facts), ...againWords(facts)].join('  ·  '), 'book', ink, [60, 368, w, 34], { max: 25 })
      maker(x, accent, [STUB.w - 82, H - 84, 34])
      // The venue's own Passport stamp, pressed a little askew. Its ink is dark, and every paper of this design is light.
      const stamp = stampPicture(facts, 5), size = 300, r = rnd(hash(venue + day))
      if (!stamp) return
      x.save()
      x.translate(990, H / 2)
      x.rotate((r() - 0.5) * 0.3)
      x.globalCompositeOperation = 'multiply'
      x.imageSmoothingQuality = 'high'
      x.drawImage(stamp, -size / 2, -size / 2, size, size)
      x.restore()
    },
    door(x, { facts }, { ink, accent }) {
      rules(x, 44, DOOR.w - 38, ink)
      say(x, facts.showName, 'display', ink, [44, 84, 258, 220], { max: 64, lh: 0.96 })
      say(x, number(facts), 'book', ink, [44, 330, 258, 40], { max: 32 })
      say(x, dayWords(facts.day).long, 'display', accent, [44, 376, 258, 40], { max: 32, italic: true })
    },
  },
}

const nameOf = ({ venue, day, showName }: StubFacts) => hash(`${venue}|${day}|${showName}`)

/** The torn edge: teeth of the perforation on a line that wanders, the same on both parts. */
function tornEdge(facts: StubFacts): (readonly [number, number])[] {
  const r = rnd(nameOf(facts)), points: (readonly [number, number])[] = []
  for (let y = 0, off = 0; y <= H; y += 10) { off = off * 0.8 + (r() - 0.5) * 7; points.push([off + (points.length % 2 ? 4 : -4), y]) }
  return points
}

/** The outline of one part. The stub is torn at its left, the door's part at its right; the other end is as it was printed. */
function outline(x: Pen, facts: StubFacts, part: 'stub' | 'door', { corner: r, bitten }: Look) {
  const door = part === 'door', from = door ? DOOR.w : 0, end = door ? 0 : STUB.w, inward = door ? r : end - r
  x.beginPath()
  tornEdge(facts).forEach(([dx, y], i) => (i ? x.lineTo(from + dx, y) : x.moveTo(from + dx, y)))
  x.lineTo(inward, H)
  if (bitten) x.arc(end, H, r, door ? 0 : Math.PI, -Math.PI / 2, door); else x.quadraticCurveTo(end, H, end, H - r)
  x.lineTo(end, r)
  if (bitten) x.arc(end, 0, r, Math.PI / 2, door ? 0 : Math.PI, door); else x.quadraticCurveTo(end, 0, inward, 0)
  x.closePath()
}

/** The colours of a stub: those it was printed in, or before it is torn those it would have. The first set of the poster design is taken from the poster itself. */
function paletteFor({ document: { design, color, printed }, poster }: StubView): Palette {
  const set = LOOKS[design].colors
  return printed ?? (design === 'poster' && color === 0 && poster ? paletteOf(poster) : [...(set[color] ?? set[0])])
}
export function colorsOf(view: StubView): Ink {
  const [paper, ink, accent, soft] = paletteFor(view)
  return { paper, ink, accent, soft }
}
/** The ticket is torn: from now on it has the colours it has now. */
export const tornFrom = (view: StubView): TornStub => ({ ...view.document, printed: paletteFor(view) })

const HOLES = 5
/** One part, painted from the upper left corner of its room (EDGE units around it). Not `torn`: with the perforation it will be torn along. */
export function drawTicket(x: Pen, view: StubView, part: 'stub' | 'door', torn = true) {
  const { document: { design, note }, facts } = view, look = LOOKS[design], ink = colorsOf(view), w = part === 'door' ? DOOR.w : STUB.w, form = () => outline(x, facts, part, look)
  const k = Math.hypot(x.getTransform().a, x.getTransform().b)
  x.save()
  x.translate(EDGE, EDGE - 6)
  x.save()
  x.shadowColor = '#00000066'; x.shadowBlur = 22 * k; x.shadowOffsetY = 9 * k
  form(); x.fillStyle = ink.paper; x.fill()
  x.restore()
  inside(x, form, () => {
    box(x, ink.paper, -EDGE, 0, w + 2 * EDGE, H)
    look[part](x, view, ink)
    x.save(); x.translate(-EDGE, 0); lay(x, look.grain, look.strength, w + 2 * EDGE, H); x.restore()
    if (part === 'stub' && note) {
      const [cx, cy, nw, nh, turn] = look.note, pen = contrast('#1d2f6f', ink.paper) > 4 ? '#1d2f6f' : contrast('#fdfaf0', ink.paper) > 3 ? '#fdfaf0' : ink.ink
      sayTurned(x, note, 'pen', pen, [cx, cy, nw, nh], turn, { max: 62, min: 24 })
    }
  })
  // The paper's thickness shows where it was torn.
  if (torn) { x.strokeStyle = '#ffffff8c'; x.lineWidth = 3 } else { x.strokeStyle = isDark(ink.paper) ? '#ffffff7a' : '#00000052'; x.lineWidth = 4; x.lineCap = 'round'; x.setLineDash([1, 11]) }
  x.beginPath()
  tornEdge(facts).forEach(([dx, y]) => x.lineTo((part === 'door' ? DOOR.w : 0) + dx, y))
  if (torn || part === 'stub') x.stroke()
  x.setLineDash([])
  // One hole for each time at this venue, up to five: a second visit never looks like the first.
  if (part === 'stub' && facts.visit > 1) {
    const n = Math.min(facts.visit, HOLES), step = 44
    for (let i = 0; i < n; i++) {
      const y = H / 2 + (i - (n - 1) / 2) * step
      x.save()
      x.globalCompositeOperation = 'destination-out'
      x.beginPath(); x.arc(STUB.w - 27, y, 11, 0, 7); x.fill()
      x.restore()
      x.strokeStyle = '#00000038'; x.lineWidth = 1.6
      x.beginPath(); x.arc(STUB.w - 27, y, 11, Math.PI * 0.95, Math.PI * 1.9); x.stroke()
    }
  }
  x.restore()
}

export const TICKET_ROOM = { stub: { w: STUB.w + 2 * EDGE, h: H + 2 * EDGE }, door: { w: DOOR.w + 2 * EDGE, h: H + 2 * EDGE } } as const

/** One part as a picture of its own, `width` pixels wide, on a transparent ground. */
export function ticketPicture(view: StubView, part: 'stub' | 'door', width: number): HTMLCanvasElement {
  const room = TICKET_ROOM[part], canvas = canvasOf(width, (width * room.h) / room.w), x = penOf(canvas)
  x.scale(width / room.w, width / room.w)
  drawTicket(x, view, part)
  return canvas
}
