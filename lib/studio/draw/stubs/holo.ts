import { box, hash, inside, rnd, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { maker, say, sayTurned } from '../words'
import { countLine, DOOR, EDGE, number, STUB, type Look } from './look'

// Foil that shows another color from every side. It is broken into facets, and each of them has caught the light at its own angle.

const { h: H } = STUB
const FOILS = [['#8fe9ff', '#c8a6ff', '#ffb3dd', '#fff3b0', '#a8ffd9'], ['#ffd6a8', '#ffb0c8', '#e7b5ff', '#ffe9a6', '#ffc7b0'], ['#b9ff9e', '#8dffe4', '#8ccaff', '#eaff9b', '#b7ffd0'], ['#223a8c', '#7a2fb5', '#c22f86', '#1f8f9e', '#3c2a9b']] as const
type Tone = readonly string[]
function foil(x: Pen, w: number, tones: Tone, dark: boolean, r: () => number) {
  const at = (n: number) => tones[((n % tones.length) + tones.length) % tones.length], light = dark ? '#dff6ff' : '#ffffff'
  box(x, shade(x, [-EDGE, 0], [w, H], tones.map((tone, i) => [i / (tones.length - 1), tone] as const)), -EDGE, 0, w + 2 * EDGE, H)
  // Triangles in rows, bent out of line; each has its own run through the colors.
  const step = 104, rows = Math.ceil(H / step) + 1, across = Math.ceil((w + 2 * EDGE) / step) + 2, points = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: across + 1 }, (_, i) => [-EDGE - step + i * step + (j % 2) * step * 0.5 + (r() - 0.5) * 44, j * step - 20 + (r() - 0.5) * 44] as const))
  for (let j = 0; j < rows; j++) for (let i = 0; i < across; i++) for (const three of [[points[j][i], points[j][i + 1], points[j + 1][i]], [points[j][i + 1], points[j + 1][i + 1], points[j + 1][i]]]) {
    const n = Math.floor(r() * 5), [[ax, ay], , [bx, by]] = three
    x.globalAlpha = 0.35 + r() * 0.5
    x.fillStyle = shade(x, [ax, ay], [bx + 40, by], [[0, at(n)], [0.5, mix(at(n + 1), light, r() * 0.55)], [1, at(n + 2)]])
    x.beginPath(); for (const [px, py] of three) x.lineTo(px, py); x.closePath(); x.fill()
    x.globalAlpha = 0.5
    x.strokeStyle = light; x.lineWidth = 1.2; x.stroke()
  }
  x.globalAlpha = 1
  // Sparks where a facet stands just right.
  x.fillStyle = light
  for (let i = 0; i < w / 60; i++) { const px = r() * w, py = r() * H, s = 5 + r() * 15; x.beginPath(); for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4, far = k % 2 ? s * 0.16 : s; x.lineTo(px + Math.cos(a) * far, py + Math.sin(a) * far) } x.fill() }
}
/** Which of the foils a ticket was made of; one that is torn keeps its colors in its own drawing. */
const foilOf = (color: number) => FOILS[color] ?? FOILS[0]

export const look: Look = {
  name: 'Holographic', grain: 'smooth', strength: 0.2, corner: 30, note: [600, 438, 620, 46, -1.5], faces: ['techno'],
  colors: [['#e9e6fb', '#1a1440', '#5a1fa8', '#b9d9f7'], ['#fbe6e4', '#3c1130', '#a3195f', '#ffd0b8'], ['#e6fbee', '#0d332c', '#0a6a5c', '#bff3d0'], ['#1d1750', '#f4f0ff', '#8ff5ff', '#5a2f9c']],
  stub(x, { document, facts }, { paper, ink, accent }) {
    const { showName, day } = facts, left = 96, w = 1010
    foil(x, STUB.w, foilOf(document.color), document.color === 3, rnd(hash(showName + day)))
    // A clear window to read through.
    x.fillStyle = `${paper}d9`
    x.beginPath(); x.roundRect(54, 48, 1088, H - 96, 30); x.fill()
    x.strokeStyle = `${ink}88`; x.lineWidth = 2; x.stroke()
    say(x, 'Ticket stub', 'techno', accent, [left, 74, 460, 36], { max: 25, va: 'm' })
    maker(x, accent, [600, 92, 32])
    say(x, number(facts), 'techno', accent, [left + w - 460, 74, 460, 36], { max: 25, va: 'm', align: 'right' })
    say(x, showName, 'techno', ink, [left, 116, w, 162], { max: 92, va: 'm', align: 'center', lh: 1.06 })
    say(x, dayWords(day).full, 'clean', ink, [left, 288, w, 42], { max: 36, bold: true, va: 'm', align: 'center' })
    say(x, placeOf(facts), 'clean', ink, [left, 330, w, 38], { max: 32, va: 'm', align: 'center', bold: true })
    say(x, countLine(facts).replace(/^\S+ \S+\s*·?\s*/, ''), 'clean', accent, [left, 368, w, 30], { max: 25, va: 'm', align: 'center', bold: true })
  },
  door(x, { document, facts }, { paper, ink, accent }) {
    foil(x, DOOR.w, foilOf(document.color), document.color === 3, rnd(hash(facts.day)))
    inside(x, () => { x.beginPath(); x.roundRect(50, 48, DOOR.w - 90, H - 96, 26) }, () => box(x, `${paper}d9`, 0, 0, DOOR.w, H))
    sayTurned(x, facts.showName, 'techno', ink, [142, H / 2, H - 150, 130], -90, { max: 46, lh: 1.08 })
    sayTurned(x, dayWords(facts.day).long, 'clean', accent, [248, H / 2, H - 150, 40], -90, { max: 32, bold: true })
  },
}
