import { circle, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords } from '@/lib/journal/facts'
import { againWords } from '../../stub'
import { maker, say, sayTurned } from '../words'
import { DOOR, EDGE, number, STUB, type Look } from './look'

// The plan above the doors of a train: the night is a line, everybody who played is a stop on it, and the last one is where all get off.

const { h: H } = STUB, MOST_STOPS = 6
function way(x: Pen, color: string, width: number, points: readonly (readonly [number, number])[]) {
  x.strokeStyle = color; x.lineWidth = width; x.lineCap = 'round'; x.lineJoin = 'round'
  x.beginPath()
  points.forEach(([px, py], i) => (i ? x.arcTo(...points[i], ...(points[i + 1] ?? [px, py]), 34) : x.moveTo(px, py)))
  x.lineTo(...points.at(-1)!)
  x.stroke()
}

export const look: Look = {
  name: 'Transit', grain: 'smooth', strength: 0.35, corner: 26, note: [830, 474, 560, 46, -1.5],
  colors: [['#f7f5ee', '#16181d', '#d8232a', '#1f63b5'], ['#f2f4f5', '#101b2c', '#0f7a4a', '#e08a00'], ['#17191f', '#f5f5f0', '#ffc72c', '#4aa3ff'], ['#fbeee6', '#2a1320', '#8a2a94', '#ef6a3a']],
  stub(x, { facts }, { paper, ink, accent, soft }) {
    const { showName, day, venue, city, artists } = facts, { full, date } = dayWords(day), left = 60, right = 1136, y = 330, pale = mix(paper, ink, 0.16)
    // The sign: the line of the day in a disc, and where it goes.
    x.fillStyle = accent
    circle(x, 118, 112, 60); x.fill()
    say(x, String(date), 'clean', isLight(accent) ? '#111318' : '#ffffff', [64, 70, 108, 84], { max: 74, bold: true, align: 'center', va: 'm' })
    say(x, showName, 'clean', ink, [206, 40, right - 206, 104], { max: 84, bold: true, va: 'm', lh: 1.02 })
    say(x, [full, city].filter(Boolean).join(', '), 'clean', ink, [206, 146, right - 206, 42], { max: 34, va: 'm' })
    // The night itself.
    const names = artists.length ? artists : [showName], stops = names.length > MOST_STOPS ? [...names.slice(0, MOST_STOPS - 1), `and ${names.length - MOST_STOPS + 1} more`] : names, step = stops.length > 1 ? (right - 170 - (left + 60)) / stops.length : 0, places = stops.map((_, i) => (stops.length > 1 ? left + 60 + (i + 0.5) * step : (left + right - 110) / 2)), last = places.at(-1)!
    // Lines of other nights join it and leave it again, where no name stands.
    way(x, pale, 9, [[-EDGE, 212], [106, 212], [196, y], [260, y]])
    way(x, mix(paper, soft, 0.32), 9, [[last - 240, y], [last - 195, y], [last - 105, 212], [STUB.w + EDGE, 212]])
    way(x, accent, 17, [[-EDGE, y], [right - 110, y]])
    // Whoever the show is named after plays last.
    ;[...stops].reverse().forEach((name, i, all) => {
      const at = places[i], up = (all.length - i) % 2 === 1
      x.fillStyle = paper; x.strokeStyle = ink; x.lineWidth = 6
      circle(x, at, y, 13); x.fill(); x.stroke()
      const wide = Math.max(step * (all.length > 2 ? 1.8 : 0.94), 210)
      say(x, name, 'clean', ink, [Math.max(left - 24, at - wide / 2), up ? y - 100 : y + 26, wide, 72], { max: 27, bold: true, align: 'center', va: up ? 'b' : 't', lh: 1.08 })
    })
    x.fillStyle = paper; x.strokeStyle = ink; x.lineWidth = 8
    circle(x, right - 78, y, 32); x.fill(); x.stroke()
    maker(x, accentOn(accent, paper, ink), [right - 78, y, 27])
    say(x, venue ?? '', 'clean', ink, [right - 244, y + 44, 244, 66], { max: 27, bold: true, align: 'right', lh: 1.08 })
    say(x, [number(facts), ...againWords(facts)].join('  ·  '), 'clean', mix(ink, paper, 0.25), [left, 458, 470, 34], { max: 24, va: 'm' })
  },
  door(x, { facts }, { paper, ink, accent }) {
    way(x, accent, 17, [[170, -EDGE], [170, H - 150], [DOOR.w + EDGE + 40, H - 150]])
    x.fillStyle = paper; x.strokeStyle = ink; x.lineWidth = 6
    for (const y of [80, 180, 280]) { circle(x, 170, y, 13); x.fill(); x.stroke() }
    sayTurned(x, facts.showName, 'clean', ink, [92, 200, 330, 84], -90, { max: 38, bold: true, lh: 1.04 })
    sayTurned(x, number(facts), 'clean', ink, [232, 180, 260, 40], -90, { max: 28 })
    say(x, dayWords(facts.day).long, 'clean', ink, [44, 420, 260, 44], { max: 32, bold: true, va: 'm' })
  },
}
const isLight = (color: string) => parseInt(color.slice(1, 3), 16) * 0.3 + parseInt(color.slice(3, 5), 16) * 0.59 + parseInt(color.slice(5, 7), 16) * 0.11 > 150
const accentOn = (accent: string, paper: string, ink: string) => (isLight(accent) === isLight(paper) ? ink : accent)
