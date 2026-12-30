import { box, inside, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { dayWords, placeOf } from '@/lib/journal/facts'
import { maker, say, sayTurned } from '../words'
import { countLine, DOOR, EDGE, number, STUB, type Look } from './look'

// The card on a cord that everybody backstage wears, as a souvenir: sealed in plastic, with the slot for the cord, and it says that somebody was there.

const { h: H } = STUB
/** The clear rim of the plastic, and the light that lies across it. */
function plastic(x: Pen, w: number, from: number) {
  x.strokeStyle = '#ffffff59'; x.lineWidth = 3
  x.beginPath(); x.roundRect(from, 15, w, H - 30, 34); x.stroke()
  x.save()
  x.globalCompositeOperation = 'screen'
  for (const [at, wide, strength] of [[0.42, 150, '26'], [0.6, 40, '1e']] as const) { x.fillStyle = `#ffffff${strength}`; x.beginPath(); x.moveTo(w * at + 150, 0); x.lineTo(w * at + 150 + wide, 0); x.lineTo(w * at - 150 + wide, H); x.lineTo(w * at - 150, H); x.fill() }
  x.restore()
}

export const look: Look = {
  name: 'All access', grain: 'smooth', strength: 0.15, corner: 48, note: [560, 474, 560, 48, -1.5],
  colors: [['#e4251b', '#ffffff', '#111113', '#b51208'], ['#ffcf00', '#141414', '#141414', '#e2ac00'], ['#1540d8', '#ffffff', '#ffe14a', '#0b2aa0'], ['#15171a', '#ffffff', '#57f08c', '#2c3036']],
  stub(x, { facts }, { paper, ink, accent, soft }) {
    const { showName, day } = facts, right = 1004, w = 838
    // The same three words again and again, as large as the card.
    x.save()
    x.beginPath(); x.rect(-EDGE, 0, right + EDGE, H); x.clip()
    x.translate(480, H / 2)
    x.rotate(-0.2)
    for (let i = -3; i <= 3; i++) say(x, 'I WAS THERE I WAS THERE', 'wide', mix(paper, soft, 0.62), [-820 + (i % 2) * 90, i * 116 - 58, 1640, 116], { max: 118, va: 'm', align: 'center' })
    x.restore()
    say(x, 'KEEPSAKE', 'wide', ink, [66, 46, 430, 44], { max: 40, va: 'm' })
    maker(x, ink, [454, 68, 34])
    say(x, 'TICKET STUB', 'mono', ink, [540, 46, right - 580, 44], { max: 30, va: 'm', align: 'right' })
    box(x, ink, 66, 102, right - 106, 5)
    say(x, showName, 'wide', ink, [66, 118, w + 60, 170], { max: 106, caps: true, va: 'm', lh: 0.98 })
    box(x, ink, 66, 298, right - 106, 5)
    say(x, dayWords(day).full, 'clean', ink, [66, 314, w, 42], { max: 36, bold: true, va: 'm' })
    say(x, placeOf(facts), 'clean', ink, [66, 358, w + 40, 40], { max: 32, bold: true, va: 'm' })
    say(x, countLine(facts), 'clean', ink, [66, 400, w + 40, 34], { max: 25, va: 'm' })
    // The end the cord goes through.
    box(x, accent, right, 0, STUB.w - right + EDGE, H)
    const on = accent === ink || accent === '#141414' || accent === '#111113' ? '#ffffff' : '#111113'
    sayTurned(x, 'SOUVENIR', 'wide', on, [1062, H / 2, H - 90, 60], 90, { max: 58 })
    x.save()
    x.globalCompositeOperation = 'destination-out'
    x.beginPath(); x.roundRect(1118, H / 2 - 74, 26, 148, 13); x.fill()
    x.restore()
    x.strokeStyle = `${on}66`; x.lineWidth = 3
    x.beginPath(); x.roundRect(1113, H / 2 - 79, 36, 158, 18); x.stroke()
    plastic(x, STUB.w - 15 + 40, -40)
  },
  door(x, { facts }, { paper, ink, accent, soft }) {
    box(x, shade(x, [0, 0], [0, H], [[0, soft], [1, paper]]), -EDGE, 0, DOOR.w + 2 * EDGE, H)
    inside(x, () => { x.beginPath(); x.rect(-EDGE, 0, 96, H) }, () => box(x, accent, -EDGE, 0, 96, H))
    sayTurned(x, facts.showName, 'wide', ink, [150, H / 2, H - 80, 120], -90, { max: 60, caps: true, lh: 1 })
    sayTurned(x, dayWords(facts.day).long, 'clean', ink, [250, H / 2, H - 80, 40], -90, { max: 32, bold: true })
    sayTurned(x, number(facts), 'mono', ink, [292, H / 2, H - 80, 30], -90, { max: 24 })
    plastic(x, DOOR.w + 40, 15)
  },
}
