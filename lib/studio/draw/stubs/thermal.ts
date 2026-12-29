import { box, hash, rnd, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords } from '@/lib/journal/facts'
import { againWords } from '../../stub'
import { maker, say } from '../words'
import { DOOR, EDGE, number, STUB, type Look } from './look'

// Printed by heat, line by line, as a till does it: one size of letters, one bar turned to black, and a head that has lost a few of its dots.

const { h: H } = STUB
/** What the print head missed, along the way the paper ran, and the edge that lay in the sun. */
function heat(x: Pen, w: number, paper: string, ink: string, r: () => number) {
  for (let i = 0; i < 9; i++) box(x, `${paper}${i % 3 ? '5c' : '98'}`, -EDGE, r() * H, w + 2 * EDGE, 1.4 + r() * 2.2)
  box(x, shade(x, [w, 0], [w - 130, 0], [[0, `${ink}2e`], [0.4, `${ink}10`], [1, `${ink}00`]]), w - 130, 0, 130 + EDGE, H)
  box(x, shade(x, [0, H], [0, H - 60], [[0, `${ink}18`], [1, `${ink}00`]]), -EDGE, H - 60, w + 2 * EDGE, 60)
}
const dashes = (x: Pen, y: number, left: number, right: number, color: string) => { for (let at = left; at < right; at += 19) box(x, color, at, y, 11, 3) }

export const look: Look = {
  name: 'Thermal', grain: 'smooth', strength: 0.3, corner: 3, note: [820, 485, 560, 50, -1.5], faces: ['receipt'],
  colors: [['#f8f6f0', '#26252b', '#26252b', '#dedbd2'], ['#f7f7f4', '#2b3f94', '#2b3f94', '#d8dcea'], ['#fbeec0', '#2d2313', '#2d2313', '#ecd996'], ['#fbdcdd', '#3a1622', '#3a1622', '#efc0c4']],
  stub(x, { facts }, { paper, ink }) {
    const { showName, day, venue, city } = facts, left = 58, right = 1132, r = rnd(hash(showName + day)), pale = mix(ink, paper, 0.4)
    say(x, 'TICKET STUB', 'receipt', ink, [left, 34, 420, 48], { max: 54, va: 'm' })
    maker(x, ink, [595, 58, 36])
    say(x, number(facts), 'receipt', ink, [right - 420, 34, 420, 48], { max: 54, va: 'm', align: 'right' })
    dashes(x, 96, left, right, ink)
    // The bar is black and the name is what stayed white.
    box(x, ink, left - 12, 118, right - left + 24, 148)
    say(x, showName, 'receipt', paper, [left + 10, 124, right - left - 20, 136], { max: 150, caps: true, va: 'm', lh: 0.78 })
    const rows = [['DATE', dayWords(day).full], ['PLACE', venue], ['CITY', city], ['AGAIN', againWords({ ...facts }).join(', ')]].filter(([, words]) => words)
    rows.forEach(([name, words], i) => {
      const y = 286 + i * 40
      say(x, name, 'receipt', pale, [left, y, 150, 38], { max: 42, va: 'm' })
      say(x, words, 'receipt', ink, [left + 160, y, right - left - 160, 38], { max: 42, va: 'm', caps: true })
    })
    dashes(x, 448, left, right, pale)
    say(x, 'I WAS THERE', 'receipt', pale, [left, 464, 400, 36], { max: 38, va: 'm' })
    heat(x, STUB.w, paper, ink, r)
  },
  door(x, { facts }, { paper, ink }) {
    say(x, number(facts), 'receipt', ink, [44, 34, 250, 48], { max: 54, va: 'm' })
    dashes(x, 96, 44, 300, ink)
    box(x, ink, 34, 118, 272, 148)
    say(x, facts.showName, 'receipt', paper, [46, 124, 248, 136], { max: 62, caps: true, va: 'm', lh: 0.82 })
    say(x, dayWords(facts.day).short, 'receipt', ink, [44, 286, 250, 48], { max: 54, va: 'm' })
    dashes(x, 448, 44, 300, mix(ink, paper, 0.4))
    heat(x, DOOR.w, paper, ink, rnd(hash(facts.showName)))
  },
}
