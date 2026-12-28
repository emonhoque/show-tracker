import { drawTallyMark, TALLY_INK } from '@/lib/brand/tally'
import type { Pen } from '@/lib/journal/draw/canvas'
import { drawText } from '@/lib/journal/draw/type'
import type { TextPiece } from '@/lib/journal/document'

// Stubs and posters are set with the type of the Journal cards: the same faces, line breaking and shrinking. The first two only save writing a whole piece.

type Look = Partial<Pick<TextPiece, 'max' | 'min' | 'align' | 'va' | 'lh' | 'caps' | 'fit'>> & { bold?: true; italic?: true }

/** Words in a box, made smaller until they fit. */
export function say(x: Pen, words: string, font: string, color: string, [left, top, w, h]: readonly [number, number, number, number], { bold, italic, ...look }: Look = {}) {
  if (!words) return
  x.save()
  x.translate(left, top)
  drawText(x, { kind: 'text', id: 'w', x: 0, y: 0, rot: 0, w, h, font, color, runs: [{ t: words, ...(bold && { b: true }), ...(italic && { i: true }) }], fit: 'shrink', min: 12, ...look }, (name) => name)
  x.restore()
}

/** The same in a box that is turned around its middle, in degrees. */
export function sayTurned(x: Pen, words: string, font: string, color: string, [cx, cy, w, h]: readonly [number, number, number, number], turn: number, look: Look = {}) {
  x.save()
  x.translate(cx, cy)
  x.rotate((turn * Math.PI) / 180)
  say(x, words, font, color, [-w / 2, -h / 2, w, h], { align: 'center', va: 'm', ...look })
  x.restore()
}

/** The Tally mark as a printer's own small mark, without a word: in one color of the design, around its middle. */
export function maker(x: Pen, color: string, [cx, cy, h]: readonly [number, number, number]) {
  const { left, right, top, bottom } = TALLY_INK, scale = h / (bottom - top)
  drawTallyMark(x, cx - ((right - left) * scale) / 2, cy, scale, color)
}
