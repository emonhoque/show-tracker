import { box } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, setWords, W, type Look } from './look'

/** Paper, ink, and what shouts. */
const COLORS = [['#f5f5f2', '#0a0a0a', '#ff4a12'], ['#1a1aff', '#ffffff', '#0a0a0a'], ['#ffe500', '#0a0a0a', '#ff2e63']] as const

export const look: Look = {
  head: 'wide', body: 'clean', between: '■', aside: { font: 'mono' }, caps: true, left: true, fill: 190, title: [40, 44, 1000, 430], bill: [40, 566, 1000, 690], mark: [986, 1303, 44], tight: { title: [40, 40, 1000, 190], bill: [40, 296, 1000, 966] }, sizes: [1, 0.98, 1.04],
  letters: [['#0a0a0a', '#0a0a0a', '#0a0a0a', '#c22a00'], ['#ffffff', '#ffffff', '#ffffff', '#ffffff'], ['#0a0a0a', '#0a0a0a', '#0a0a0a', '#a80a38']], markInk: ['#0a0a0a', '#ffffff', '#0a0a0a'],
  ground(x, color, _, tight) {
    const [paper, ink, loud] = COLORS[color], y = tight ? 244 : 500, h = tight ? 22 : 34
    box(x, paper, 0, 0, W, H)
    box(x, ink, 40, y, 1000, h)
    box(x, loud, 700, y, 340, h)
    box(x, ink, 40, 1280, 860, 8); box(x, ink, 40, 1298, 860, 14); box(x, ink, 40, 1322, 860, 3)
    lay(x, 'card', 0.18)
  },
  day: { font: 'wide', room: 0.2, ink: ['#f5f5f2', '#1a1aff', '#ffe500'], paint: (x, [left, y, , room], size, color) => box(x, COLORS[color][1], left, y - size * 0.94, room, size * 1.18) },
  // As large as the page is wide, whatever the name is.
  paintTitle(x, words, color, title) {
    const [left, top, w] = title, set = setWords(x, words, 'wide', title, { fit: 'block', caps: true, align: 'left', va: 'b' }), free = set.lines[0].top - top - 30
    // What a short name leaves is filled up.
    if (free > 24) box(x, COLORS[color][2], left, top, w, free)
    set.fill(look.letters[color][0])
  },
}
