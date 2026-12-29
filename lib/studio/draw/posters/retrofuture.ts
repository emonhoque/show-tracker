import { box, scaleOf, shade } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { glow, H, line, page, setWords, shape, W, type Look } from './look'

/** Night, its horizon, and three lights. */
const COLORS = [['#0d0326', '#4a0d78', '#ff3aa8', '#29e4ff', '#ffe066'], ['#02131c', '#0a4f5c', '#ff8038', '#47ffd0', '#ffe873'], ['#16040a', '#6b1230', '#ff5c33', '#ffb93b', '#ff9bd6']] as const
const SKYLINE = 1092

export const look: Look = {
  head: 'wide', body: 'clean', between: '▲', aside: { font: 'mono' }, caps: true, title: [84, 84, 912, 214], bill: [84, 378, 912, 630], mark: [540, 1302, 34], sizes: [0.72, 1, 1],
  letters: [['#ffffff', '#ff8fcf', '#f3ecff', '#5cecff'], ['#ffffff', '#ffb98f', '#e8fff8', '#6fffdc'], ['#ffffff', '#ffb09a', '#ffeee8', '#ffc65c']],
  ground(x, color, r) {
    const [night, dusk, one, two] = COLORS[color], k = scaleOf(x)
    page(x, [0, night], [0.6, night], [SKYLINE / H, dusk], [1, night])
    for (let i = 0; i < 190; i++) { x.fillStyle = `rgba(255,255,255,${(r() * 0.75).toFixed(2)})`; const s = 1 + r() * 2.4; x.fillRect(r() * W, r() * 1000, s, s) }
    glow(x, 540, SKYLINE, 560, one, 0.42)
    // Three frames of light, one inside the other, behind the name.
    x.lineJoin = 'miter'
    for (const [size, width, tone] of [[1, 9, one], [0.84, 4, two], [0.7, 2, `${two}99`]] as const) {
      const high = 520 * size, half = 470 * size, cy = 236, frame = [[540, cy + high * 0.62], [540 - half, cy - high * 0.38], [540 + half, cy - high * 0.38], [540, cy + high * 0.62], [540 - half, cy - high * 0.38]] as const
      x.save()
      x.shadowColor = tone; x.shadowBlur = 38 * k
      line(x, tone, width, frame); line(x, tone, width, frame)
      x.restore()
      line(x, mix(tone, '#ffffff', 0.6), width * 0.34, frame)
    }
    box(x, shade(x, [0, 330], [0, 620], [[0, `${night}00`], [0.4, `${night}e0`], [1, night]]), 0, 330, W, 440)
    box(x, shade(x, [0, 760], [0, 900], [[0, night], [1, `${night}00`]]), 0, 760, W, 140)
    // Mountains of wire.
    const tops = [[-60, 0], [70, 66], [150, 30], [262, 88], [356, 34], [430, 14], [540, 0], [640, 14], [716, 40], [800, 80], [892, 36], [990, 98], [1140, 0]] as const
    tops.slice(1).forEach(([bx, by], i) => { const [ax, ay] = tops[i], foot = (ax + bx) / 2 + 30; shape(x, mix(night, dusk, i % 2 ? 0.35 : 0.7), [[ax, SKYLINE], [ax, SKYLINE - ay], [bx, SKYLINE - by], [bx, SKYLINE]]); line(x, `${two}cc`, 2, [[ax, SKYLINE - ay], [bx, SKYLINE - by], [foot, SKYLINE], [ax, SKYLINE - ay]]); line(x, `${two}66`, 1.4, [[bx, SKYLINE - by], [bx, SKYLINE]]) })
    // The floor runs to the skyline.
    box(x, shade(x, [0, SKYLINE], [0, H], [[0, dusk], [0.35, night], [1, night]]), 0, SKYLINE, W, H - SKYLINE)
    for (let i = -22; i <= 22; i++) line(x, shade(x, [0, SKYLINE], [0, H], [[0, `${one}55`], [1, one]]), 2.4, [[540 + i * 26, SKYLINE], [540 + i * 190, H]])
    for (let i = 1; i <= 11; i++) box(x, one, 0, SKYLINE + (H - SKYLINE) * (i / 11) ** 2.1, W, 1 + i * 0.28)
    box(x, mix(two, '#ffffff', 0.5), 0, SKYLINE - 2, W, 4)
    glow(x, 540, SKYLINE, 330, two, 0.35)
    // Room for the mark on the floor.
    shape(x, night, [[486, 1330], [594, 1330], [578, 1274], [502, 1274]])
    lay(x, 'news', 0.2)
  },
  day: { room: 0.06 },
  faces: ['tubes'],
  paintTitle(x, words, color) {
    const [night, , one, two, three] = COLORS[color], set = setWords(x, words, 'tubes', look.title, { caps: true, max: 168, lh: 1.02 }), k = scaleOf(x)
    x.save()
    x.shadowColor = night; x.shadowBlur = 30 * k
    set.stroke(`${night}d0`, set.size * 0.2)
    x.shadowColor = one; x.shadowBlur = 26 * k
    set.fill(one)
    x.restore()
    set.fill(({ top, bottom }) => shade(x, [0, top], [0, bottom], [[0, mix(two, '#ffffff', 0.4)], [0.5, '#ffffff'], [0.75, three], [1, one]]))
  },
  strike: (x, put, { top, bottom, color }) => { const [, , one, two, three] = COLORS[color]; put(shade(x, [0, top], [0, bottom], [[0, '#ffffff'], [0.35, mix(two, '#ffffff', 0.35)], [0.52, three], [1, mix(one, '#ffffff', 0.18)]])) },
}
