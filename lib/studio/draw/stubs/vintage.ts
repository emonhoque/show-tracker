import { box, circle, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { ordinal } from '../../stub'
import { maker, say, sayTurned } from '../words'
import { countLine, DOOR, number, STUB, type Look } from './look'

// A concert hall of a hundred years ago: ornament all around, a round shield for the visit, and the date on a ribbon.

const { h: H } = STUB
/** Two lines around the page that turn in at the corners, and a flower in each. */
function frame(x: Pen, left: number, right: number, ink: string, accent: string) {
  const top = 36, bottom = H - 36
  const way = (less: number, bite: number) => { const [l, t, r, b] = [left + less, top + less, right - less, bottom - less]; x.beginPath(); x.moveTo(l + bite, t); x.lineTo(r - bite, t); x.arc(r, t, bite, Math.PI, Math.PI / 2, true); x.lineTo(r, b - bite); x.arc(r, b, bite, -Math.PI / 2, Math.PI, true); x.lineTo(l + bite, b); x.arc(l, b, bite, 0, -Math.PI / 2, true); x.lineTo(l, t + bite); x.arc(l, t, bite, Math.PI / 2, 0, true); x.closePath(); x.stroke() }
  x.strokeStyle = ink; x.lineWidth = 5; way(0, 46)
  x.lineWidth = 1.8; way(11, 42)
  for (const [cx, cy] of [[left + 10, top + 10], [right - 10, top + 10], [left + 10, bottom - 10], [right - 10, bottom - 10]] as const) {
    x.fillStyle = accent
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; x.beginPath(); x.ellipse(cx + Math.cos(a) * 11, cy + Math.sin(a) * 11, 8, 4, a, 0, 7); x.fill() }
    x.fillStyle = ink; circle(x, cx, cy, 4.5); x.fill()
  }
}
/** A line that swells in the middle, with a diamond on it. */
function flourish(x: Pen, cx: number, cy: number, half: number, color: string) {
  x.fillStyle = color
  for (const side of [-1, 1]) { x.beginPath(); x.moveTo(cx + side * 16, cy); x.quadraticCurveTo(cx + side * half * 0.5, cy - 5, cx + side * half, cy); x.quadraticCurveTo(cx + side * half * 0.5, cy + 5, cx + side * 16, cy); x.fill(); circle(x, cx + side * (half + 9), cy, 3.4); x.fill() }
  x.beginPath(); x.moveTo(cx, cy - 9); x.lineTo(cx + 9, cy); x.lineTo(cx, cy + 9); x.lineTo(cx - 9, cy); x.fill()
}

export const look: Look = {
  name: 'Vintage', grain: 'kraft', strength: 0.55, corner: 10, note: [742, 438, 560, 46, -1.5], faces: ['bloom'],
  colors: [['#eeddb6', '#3b1a14', '#9a3324', '#d8bf8c'], ['#e4e2c8', '#17342b', '#8a6414', '#c6c9a2'], ['#e8dfcf', '#1c2546', '#9c3b3b', '#cbc4b8'], ['#e9cfc0', '#3f1330', '#8b4a12', '#d2aa98']],
  stub(x, { facts }, { paper, ink, accent, soft }) {
    const { showName, day, visit } = facts, cx = 742, w = 720, rays = 24
    frame(x, 46, 1144, ink, accent)
    // The shield: a sun behind a plate.
    x.save()
    x.translate(214, H / 2)
    x.fillStyle = soft
    for (let i = 0; i < rays; i++) { const a = (i * 2 * Math.PI) / rays; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 134, a, a + Math.PI / rays); x.fill() }
    x.strokeStyle = accent; x.lineWidth = 2; circle(x, 0, 0, 134); x.stroke()
    x.fillStyle = paper; circle(x, 0, 0, 96); x.fill()
    x.strokeStyle = ink; x.lineWidth = 4; circle(x, 0, 0, 96); x.stroke()
    x.lineWidth = 1.6; circle(x, 0, 0, 87); x.stroke()
    x.fillStyle = accent
    for (let i = 0; i < 40; i++) { const a = (i * Math.PI) / 20; circle(x, Math.cos(a) * 110, Math.sin(a) * 110, 3); x.fill() }
    x.restore()
    maker(x, accent, [214, 200, 26])
    say(x, visit > 1 ? ordinal(visit) : String(facts.no), 'bloom', ink, [138, 216, 152, 84], { max: 86, align: 'center', va: 'm' })
    say(x, visit > 1 ? 'visit here' : 'in my book', 'display', ink, [158, 298, 112, 34], { max: 30, italic: true, align: 'center', va: 'm' })
    say(x, 'Ticket Stub', 'display', accent, [cx - w / 2, 56, w, 38], { max: 35, italic: true, align: 'center', va: 'm' })
    say(x, showName, 'bloom', ink, [cx - w / 2, 94, w, 144], { max: 100, align: 'center', va: 'm', lh: 1 })
    flourish(x, cx, 252, 190, accent)
    // The ribbon, with its ends folded back.
    const long = 268, top = 268
    x.fillStyle = mix(ink, accent, 0.4)
    for (const side of [-1, 1]) { x.beginPath(); x.moveTo(cx + side * (long - 14), top + 9); x.lineTo(cx + side * (long + 46), top + 9); x.lineTo(cx + side * (long + 24), top + 33); x.lineTo(cx + side * (long + 46), top + 57); x.lineTo(cx + side * (long - 14), top + 57); x.fill() }
    box(x, ink, cx - long, top, long * 2, 48)
    say(x, dayWords(day).full, 'bloom', paper, [cx - long + 14, top + 2, long * 2 - 28, 44], { max: 32, align: 'center', va: 'm' })
    say(x, placeOf(facts), 'display', ink, [cx - w / 2, 326, w, 42], { max: 37, align: 'center', va: 'm' })
    say(x, countLine(facts), 'display', mix(ink, paper, 0.12), [cx - w / 2, 368, w, 34], { max: 28, italic: true, align: 'center', va: 'm' })
  },
  door(x, { facts }, { ink, accent }) {
    frame(x, 44, DOOR.w - 34, ink, accent)
    sayTurned(x, facts.showName, 'bloom', ink, [136, H / 2, H - 170, 110], -90, { max: 58, lh: 1 })
    sayTurned(x, dayWords(facts.day).long, 'display', accent, [218, H / 2, H - 170, 44], -90, { max: 36, italic: true })
    sayTurned(x, number(facts), 'display', ink, [260, H / 2, H - 170, 34], -90, { max: 28, italic: true })
  },
}
