import { box, inside } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, setWords, W, type Look } from './look'

/** Paper, ink, and the one color. */
const COLORS = [['#f3f1ea', '#141414', '#dc2a14'], ['#d72b16', '#ffffff', '#151515'], ['#1238a8', '#ffffff', '#ffd21f']] as const

export const look: Look = {
  head: 'clean', body: 'clean', between: '·', aside: { font: 'clean' }, left: true, side: true, single: true, title: [64, 400, 952, 190], bill: [64, 672, 952, 590], mark: [998, 1300, 36], tight: { title: [64, 192, 952, 112], bill: [64, 352, 952, 912] }, sizes: [0.74, 0.88, 1],
  letters: [['#141414', '#141414', '#2a2a2a', '#c4210d'], ['#ffffff', '#ffffff', '#ffffff', '#ffffff'], ['#ffffff', '#ffffff', '#eef2ff', '#ffd21f']],
  ground(x, color, _, tight) {
    const [paper, ink, one] = COLORS[color]
    box(x, paper, 0, 0, W, H)
    // One bar, again and again, each time a little wider and a little closer: a beat that gets louder.
    inside(x, () => { x.beginPath(); x.rect(64, 64, 952, tight ? 104 : 300) }, () => {
      x.save()
      x.translate(64, tight ? 168 : 364)
      x.transform(1, 0, -0.62, 1, 0, 0)
      let at = -40
      for (let i = 0; i < 15; i++) { const wide = 5 + i * i * 0.62; box(x, i === 11 ? one : ink, at, -300, wide, 300); at += wide + 46 - i * 2.4 }
      x.restore()
    })
    box(x, ink, 64, tight ? 326 : 634, 952, 5)
    lay(x, 'smooth', 0.35)
  },
  day: { room: 0.1 },
  paintTitle: (x, words, color, title) => setWords(x, words, 'clean', title, { bold: true, align: 'left', va: 'b', max: 186, lh: 0.94 }).fill(look.letters[color][0]),
}
