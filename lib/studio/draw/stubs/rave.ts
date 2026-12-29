import { box, circle, hash, inside, rnd, type Pen } from '@/lib/journal/draw/canvas'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { maker, say, sayTurned } from '../words'
import { countLine, DOOR, EDGE, STUB, type Look } from './look'

// The flyer that was pushed into a hand at four in the morning: a tunnel that pulls the eye in, and letters that are melting.

const { h: H } = STUB, NIGHT = '#110a24'
/** Rings around a point, each a little off from the last and cut by the same rays, so that they seem to turn. */
function tunnel(x: Pen, cx: number, cy: number, far: number, black: string, one: string, two: string, r: () => number) {
  const n = 13, rays = 16, turn = r() * 6
  for (let i = n; i > 0; i--) {
    const size = far * (i / n) ** 1.5, next = far * ((i - 1) / n) ** 1.5, by = turn + i * 0.17, ox = Math.sin(i * 0.8) * 9, oy = Math.cos(i * 0.6) * 7
    for (let k = 0; k < rays; k++) {
      const a = by + (k * 2 * Math.PI) / rays, b = a + (2 * Math.PI) / rays
      x.fillStyle = (k + i) % 2 ? black : i % 4 ? one : two
      x.beginPath(); x.arc(cx + ox, cy + oy, size, a, b + 0.01); x.arc(cx + ox * 0.8, cy + oy * 0.8, Math.max(0.1, next), b + 0.01, a, true); x.fill()
    }
  }
}

export const look: Look = {
  name: 'Rave', grain: 'smooth', strength: 0.35, corner: 6, note: [816, 462, 600, 50, -2], faces: ['melt'],
  colors: [['#ccff1f', '#0b0b0c', '#e4007f', '#8bd400'], ['#ff5fc8', '#14040f', '#3a10a8', '#ffd21f'], [NIGHT, '#f3eaff', '#3dffb5', '#8a3bff'], ['#ff7b1a', '#160703', '#5b0a8f', '#ffe23a']],
  stub(x, { facts }, { paper, ink, accent, soft }) {
    const { showName, day } = facts, { month, date, year } = dayWords(day), r = rnd(hash(showName + day)), left = 486, w = 640, dark = paper === NIGHT
    inside(x, () => { x.beginPath(); x.moveTo(-EDGE, 0); x.lineTo(436, 0); for (let y = 0; y <= H; y += 8) x.lineTo(430 + Math.sin(y / 46) * 18 + Math.sin(y / 19 + 1) * 7, y); x.lineTo(-EDGE, H) }, () => tunnel(x, 204, H / 2, 420, dark ? paper : ink, dark ? soft : paper, dark ? accent : soft, r))
    // The middle of the tunnel is where the night was.
    x.fillStyle = dark ? paper : ink
    circle(x, 204, H / 2, 104); x.fill()
    x.strokeStyle = dark ? accent : paper; x.lineWidth = 5; circle(x, 204, H / 2, 92); x.stroke()
    say(x, `${month}.${date}`, 'wide', dark ? accent : paper, [126, H / 2 - 46, 156, 62], { max: 58, align: 'center', va: 'm' })
    say(x, String(year), 'mono', dark ? ink : paper, [126, H / 2 + 20, 156, 36], { max: 32, align: 'center', va: 'm' })
    say(x, showName, 'melt', ink, [left, 40, w, 230], { max: 104, caps: true, va: 'm', lh: 1.02 })
    box(x, accent, left, 288, 118, 9)
    say(x, placeOf(facts), 'clean', ink, [left, 312, w, 74], { max: 36, bold: true, lh: 1.14 })
    say(x, countLine(facts, ' / '), 'mono', ink, [left, 388, w - 70, 36], { max: 27 })
    maker(x, accent, [STUB.w - 92, 406, 40])
  },
  door(x, { facts }, { paper, ink, accent, soft }) {
    const dark = paper === NIGHT
    inside(x, () => { x.beginPath(); x.rect(-EDGE, 0, DOOR.w + 2 * EDGE, 214) }, () => tunnel(x, 170, 70, 330, dark ? paper : ink, dark ? soft : paper, dark ? accent : soft, rnd(hash(facts.day))))
    say(x, facts.showName, 'melt', ink, [40, 240, 262, 170], { max: 44, caps: true, lh: 1.04, va: 'm' })
    sayTurned(x, dayWords(facts.day).short, 'mono', ink, [170, 454, 260, 40], 0, { max: 34 })
  },
}
