import { PAGE, photoIdsOf, wordsIn, type Blend, type CardFacts, type CardLayout, type ColorName, type Piece } from '../document'
import { canvasOf, inside, lift, penOf, scaleOf, type Pen, type Picture } from './canvas'
import { contrast, isDark } from './color'
import { DECOS } from './decos'
import { designOf } from './designs'
import { MARKS } from './marks'
import { drawPaper, lay } from './paper'
import { drawPhoto } from './photo'
import { stampPicture } from './stamp'
import { drawText, tornPath, type Colors } from './type'

// One card on one canvas. The editor, the small picture of the gallery and the saved image are drawn by these functions alone: what is seen
// is what is saved. The editor draws the same pieces one by one, each on a layer of its own.

export interface CardView {
  layout: CardLayout
  facts: CardFacts
  /** The picture of a photo, or null while it is not here. */
  photo: (id: string) => Picture | null
  /** Also shows what is still empty, for the editor. */
  hints?: boolean
}

/** What a colour name means on this card. */
export const colorsOf = ({ colors: [paper, ink, accent, soft] }: CardLayout): Colors => {
  const named: Record<string, string> = { paper, ink, accent, soft, on: contrast('#ffffff', accent) > 2.6 ? '#ffffff' : '#141210' }
  return (name: ColorName) => named[name] ?? name
}

/** Draws one piece around its own middle, unturned. */
export function drawPiece(x: Pen, piece: Piece, view: CardView) {
  const col = colorsOf(view.layout), { w, h } = piece
  x.save()
  x.translate(-w / 2, -h / 2)
  if (piece.kind === 'photo') drawPhoto(x, piece, col, piece.photo ? view.photo(piece.photo) : null, view)
  else if (piece.kind === 'text') drawText(x, piece, col, view.hints)
  else if (piece.kind === 'deco') DECOS[piece.name]?.(x, piece, col)
  else if (piece.kind === 'mark') {
    const mark = MARKS[piece.name]
    if (mark) { x.scale(w / mark.w, h / mark.h); mark.paint(x, mark.w, mark.h, col(piece.color ?? mark.color ?? '#000000'), view.facts) }
  } else {
    if (piece.ground === 'always' || (piece.ground === 'dark' && isDark(col('paper')))) drawStampPaper(x, w, h)
    const stamp = stampPicture(view.facts, (w / 192) * scaleOf(x))
    if (stamp) { x.imageSmoothingQuality = 'high'; x.drawImage(stamp, 0, 0, w, h) }
  }
  x.restore()
}

/** The torn piece of paper a stamp is pressed on where the card is too dark for its ink. */
function drawStampPaper(x: Pen, w: number, h: number) {
  const side = 420, form = () => tornPath(x, side, side, 4, 7)
  x.save()
  x.translate(-w * 0.08, -h * 0.08)
  x.scale(w * 1.16 / side, h * 1.16 / side)
  lift(x, 12, 5, '#00000050', () => { form(); x.fillStyle = '#f4efe3'; x.fill() })
  inside(x, form, () => lay(x, 'cotton', 0.7, side, side))
  x.restore()
}

/** Ink on paper mixes with it; on dark paper it would vanish, so there it covers. */
export function blendOf(piece: Piece, layout: CardLayout): Exclude<Blend, 'normal'> | null {
  const blend = piece.blend ?? (piece.kind === 'mark' ? MARKS[piece.name]?.blend : piece.kind === 'stamp' && piece.ground !== 'always' ? 'multiply' : undefined)
  return !blend || blend === 'normal' || (blend === 'multiply' && isDark(layout.colors[0])) ? null : blend
}

/** How far a piece reaches beyond its box: shadows, tape, tall letters. */
export function reachOf(piece: Piece): number {
  switch (piece.kind) {
    case 'text': return (piece.size ?? piece.max ?? 40) * 0.35 + 12
    case 'photo': return Math.min(piece.w, piece.h) * 0.22 + 26
    case 'stamp': return piece.w * 0.14
    case 'mark': return Math.max(piece.w / (MARKS[piece.name]?.w ?? piece.w), 1) * 22
    case 'deco': return 40
  }
}

/** Some pieces give way to words: the stamp of the design "Story" stands where the member may write. */
export const isShown = (piece: Piece, { pieces }: CardLayout): boolean =>
  piece.kind !== 'stamp' || !piece.unless || !pieces.some((other) => other.kind === 'text' && other.slot === piece.unless && wordsIn(other).trim())

export function drawGround(x: Pen, view: CardView) {
  const { layout } = view, design = designOf(layout.design), [first] = photoIdsOf(layout)
  drawPaper(x, layout.paper ?? design?.paper ?? 'plain', layout.colors, first ? view.photo(first) : null)
  if (!layout.bare) design?.ground?.(x, colorsOf(layout))
}

export function drawCard(x: Pen, view: CardView) {
  drawGround(x, view)
  for (const piece of view.layout.pieces) {
    if (!isShown(piece, view.layout)) continue
    const blend = blendOf(piece, view.layout)
    x.save()
    x.translate(piece.x, piece.y)
    x.rotate((piece.rot * Math.PI) / 180)
    if (blend) { // made by itself first, so that its own parts do not mix with each other
      const k = scaleOf(x), e = reachOf(piece), w = piece.w + 2 * e, h = piece.h + 2 * e, canvas = canvasOf(w * k, h * k), g = penOf(canvas)
      g.scale(k, k)
      g.translate(w / 2, h / 2)
      drawPiece(g, piece, view)
      x.globalCompositeOperation = blend
      x.drawImage(canvas, -w / 2, -h / 2, w, h)
    } else drawPiece(x, piece, view)
    x.restore()
  }
}

/** The whole card, `width` pixels wide. */
export function drawPicture(view: CardView, width: number): HTMLCanvasElement {
  const canvas = canvasOf(width, (width * PAGE.h) / PAGE.w), x = penOf(canvas)
  x.scale(width / PAGE.w, width / PAGE.w)
  drawCard(x, view)
  return canvas
}
