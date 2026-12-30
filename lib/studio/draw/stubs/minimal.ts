import { box, circle } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { maker, say, sayTurned } from '../words'
import { countLine, DOOR, STUB, type Look } from './look'

// Almost nothing: a line as long as a year, a dot on the day it was, and room.

const { h: H } = STUB
const daysInto = (day: string) => { const [year, month, date] = day.split('-').map(Number); return (Date.UTC(year, month - 1, date) - Date.UTC(year, 0, 1)) / 86400000 }

export const look: Look = {
  name: 'Minimalist', grain: 'cotton', strength: 0.4, corner: 8, note: [884, 454, 480, 48, -1.5],
  colors: [['#fbfaf7', '#17171a', '#e0321c', '#d9d6ce'], ['#e9e2d6', '#2b2620', '#1f4fc4', '#c8beac'], ['#dfe7ea', '#1a2a33', '#c2410c', '#b8c6cc'], ['#1c1d21', '#f1efe9', '#ffb020', '#3d3f46']],
  stub(x, { facts }, { paper, ink, accent, soft }) {
    const { showName, day } = facts, left = 74, right = 1126, at = left + ((right - left) * daysInto(day)) / 366
    say(x, showName, 'clean', ink, [left, 62, 940, 150], { max: 74, lh: 1.06 })
    maker(x, mix(ink, paper, 0.2), [right - 16, 92, 34])
    box(x, soft, left, 272, right - left, 3)
    x.fillStyle = accent
    circle(x, at, 273.5, 27)
    x.fill()
    say(x, dayWords(day).full, 'clean', ink, [left, 340, 700, 42], { max: 34, va: 'm' })
    say(x, placeOf(facts), 'clean', ink, [left, 384, 760, 40], { max: 30, va: 'm' })
    say(x, countLine(facts), 'clean', mix(ink, paper, 0.32), [left, 434, 540, 36], { max: 24, va: 'm' })
  },
  door(x, { facts }, { ink, accent, soft }) {
    box(x, soft, DOOR.w / 2 + 40, 60, 3, H - 120)
    x.fillStyle = accent
    circle(x, DOOR.w / 2 + 41.5, 60 + ((H - 120) * daysInto(facts.day)) / 366, 20)
    x.fill()
    sayTurned(x, facts.showName, 'clean', ink, [120, H / 2, H - 120, 110], -90, { max: 42, lh: 1.08, align: 'left' })
  },
}
