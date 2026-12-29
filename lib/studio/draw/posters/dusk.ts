import { box, circle, shade } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, page, ridge, type Look } from './look'

const COLORS = [
  { sky: ['#f7a14a', '#ea5a47', '#8e2f63', '#2a1440'], sun: '#ffd27a', far: '#a53a5e', near: '#5c2255' },
  { sky: ['#f6c9b0', '#d987a0', '#6a4c93', '#1b1f45'], sun: '#fff0d8', far: '#8a5a95', near: '#46377a' },
  { sky: ['#ffd86b', '#f28c38', '#b4402e', '#3a1017'], sun: '#fff3c4', far: '#c4532f', near: '#7c2425' },
] as const

export const look: Look = {
  head: 'anton', body: 'clean', between: '•', aside: { font: 'clean' }, caps: true, title: [80, 48, 920, 150], most: 166, bill: [70, 444, 940, 822], mark: [540, 1304, 38],
  tight: { title: [70, 34, 940, 110], most: 112, bill: [60, 336, 960, 926] },
  letters: [['#fff4df', '#fff4df', '#ffe6cc', '#ffd34f'], ['#ffffff', '#ffffff', '#efe3f7', '#ffd9b8'], ['#fff8e4', '#fff8e4', '#ffe2c2', '#ffd45c']],
  ground(x, color, r, tight) {
    const { sky, sun, far, near } = COLORS[color], up = tight ? 112 : 0
    page(x, [0, sky[0]], [0.2, sky[1]], [0.42, sky[2]], [1, sky[3]])
    x.fillStyle = sun
    circle(x, 540, 368 - up, tight ? 92 : 142)
    x.fill()
    // Haze lies in front of the sun in bands.
    for (let i = 0; i < 5; i++) box(x, mix(sky[1], sky[2], i / 5), 380, 318 - up + i * 21, 320, 4 + i * 2.4)
    ridge(x, r, 392 - up, 46, far)
    ridge(x, r, 428 - up, 64, near)
    box(x, shade(x, [0, 410 - up], [0, H], [[0, `${near}00`], [0.14, mix(near, sky[3], 0.35)], [1, sky[3]]]), 0, 400 - up, W, H)
    lay(x, 'news', 0.35)
  },
}
