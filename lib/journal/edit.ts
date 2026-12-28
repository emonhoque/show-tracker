import { LIMITS, PAGE, photoIdsOf, wordsIn, type CardFacts, type CardLayout, type MarkPiece, type Palette, type PhotoPiece, type Piece, type Run, type StampPiece, type TextPiece } from './document'
import { clamp } from './draw/canvas'
import { isDark } from './draw/color'
import { DESIGNS, designOf, markAt, newId, stampAt } from './draw/designs'
import { isShown } from './draw/card'
import { MARKS } from './draw/marks'
import { cutRuns, joinRuns, layoutText, lookOfRun, retext } from './draw/type'

// What the editor does to a card. Every change gives a new layout and leaves the old one as it was, so Undo keeps earlier ones without a copy.

const { w: W, h: H, margin: M } = PAGE
export type FreePiece = Exclude<Piece, { kind: 'deco' }>

export const pieceOf = (layout: CardLayout, id: string | null): Piece | undefined => (id ? layout.pieces.find((piece) => piece.id === id) : undefined)
const withPieces = (layout: CardLayout, pieces: Piece[]): CardLayout => ({ ...layout, pieces })
export const setPiece = (layout: CardLayout, next: Piece): CardLayout => withPieces(layout, layout.pieces.map((piece) => (piece.id === next.id ? next : piece)))
export const addPiece = (layout: CardLayout, piece: Piece): CardLayout => withPieces(layout, [...layout.pieces, piece])

/** Whether a piece stands in a place of the design: a photo then moves inside its frame, and words find their own size. */
export const isPlaced = (piece: Piece, layout: CardLayout): boolean =>
  (piece.kind === 'photo' || piece.kind === 'text') && Boolean(piece.slot) && (!layout.loose || (piece.kind === 'photo' && Boolean(piece.mask)))
/** Whether the member can choose it: not the printed parts, not letters that a photo draws, not a stamp that stands aside for words. */
export const isChoosable = (piece: Piece, layout: CardLayout): piece is FreePiece =>
  piece.kind !== 'deco' && !(piece.kind === 'text' && piece.cut) && isShown(piece, layout)
const isBlank = (piece: Piece) => piece.kind === 'text' && !wordsIn(piece).trim()

export function nameOf(piece: Piece): string {
  switch (piece.kind) {
    case 'text': return isBlank(piece) ? `Empty words: ${piece.hint ?? 'your words'}` : `Words: ${wordsIn(piece).replace(/\s+/g, ' ').trim().slice(0, 50)}`
    case 'photo': return piece.photo ? 'Photo' : 'Empty place for a photo'
    case 'stamp': return 'Passport stamp'
    case 'mark': return MARKS[piece.name]?.name ?? 'Sticker'
    case 'deco': return 'Part of the design'
  }
}

// ---- Place, size, order

/** Free words are as high as their lines; their upper edge stays where it is. */
function fitHeight(piece: TextPiece): TextPiece {
  if (piece.fit) return piece
  const h = Math.max(piece.size ?? 40, layoutText(piece).h), a = (piece.rot * Math.PI) / 180, down = (h - piece.h) / 2
  return h === piece.h ? piece : { ...piece, h, x: piece.x - Math.sin(a) * down, y: piece.y + Math.cos(a) * down }
}

/** `k` times as large around its middle. */
export function sized(piece: Piece, k: number): Piece {
  const next = { ...piece, w: piece.w * k, h: piece.h * k }
  if (next.kind !== 'text') return next
  if (next.fit) return { ...next, max: (next.max ?? 60) * k, ...(next.min && { min: next.min * k }) }
  const text = { ...next, size: (next.size ?? 40) * k }
  return { ...text, h: layoutText(text).h }
}
export const sizeLimit = (piece: Piece, k: number) => clamp(k, 40 / Math.min(piece.w, piece.h), 3000 / Math.max(piece.w, piece.h))

/** Words in a box of another width; their left edge stays. */
export function widened(piece: TextPiece, by: number): TextPiece {
  const w = clamp(piece.w + by, (piece.size ?? 40) * 1.2, 3000), wide = { ...piece, w }, h = piece.fit ? piece.h : layoutText(wide).h
  const a = (piece.rot * Math.PI) / 180, u = (w - piece.w) / 2, v = (h - piece.h) / 2
  return { ...wide, h, x: piece.x + u * Math.cos(a) - v * Math.sin(a), y: piece.y + u * Math.sin(a) + v * Math.cos(a) }
}

/** Straight when it is nearly straight. */
export function snapTurn(degrees: number): number {
  const turn = ((((degrees + 180) % 360) + 360) % 360) - 180, straight = Math.round(turn / 90) * 90
  return Math.abs(turn - straight) < 4 ? straight : turn
}

export const keepOnPage = <T extends Piece>(piece: T): T => ({ ...piece, x: clamp(piece.x, 30 - piece.w / 2, W + piece.w / 2 - 30), y: clamp(piece.y, 30 - piece.h / 2, H + piece.h / 2 - 30) })

/** The lines a piece meets while it is dragged to `x`, `y`: the middle, the margins and the middles of other pieces. */
export function aligned<T extends Piece>(piece: T, layout: CardLayout, near: number): { piece: T; lines: { across: boolean; at: number }[] } {
  const flat = Math.abs(piece.rot % 180) < 0.5, lines: { across: boolean; at: number }[] = [], next = { ...piece }
  const others = layout.pieces.filter((other) => other.id !== piece.id && isChoosable(other, layout) && Math.abs(other.rot) < 0.5)
  for (const axis of ['x', 'y'] as const) {
    const middle = axis === 'x' ? W / 2 : H / 2, half = (axis === 'x' ? piece.w : piece.h) / 2
    const at: [value: number, line: number][] = [[middle, middle], ...(flat ? [[M + half, M], [2 * middle - M - half, 2 * middle - M]] as [number, number][] : []), ...others.map((other): [number, number] => [other[axis], other[axis]])]
    const met = at.find(([value]) => Math.abs(piece[axis] - value) < near)
    if (met) { next[axis] = met[0]; lines.push({ across: axis === 'x', at: met[1] }) }
  }
  return { piece: next, lines }
}

/** One step up or down among the pieces. */
export function restack(layout: CardLayout, id: string, by: 1 | -1): CardLayout {
  const from = layout.pieces.findIndex((piece) => piece.id === id), pieces = [...layout.pieces], [piece] = pieces.splice(from, 1)
  pieces.splice(clamp(from + by, 0, pieces.length), 0, piece)
  return withPieces(layout, pieces)
}

export function duplicate(layout: CardLayout, id: string): { layout: CardLayout; id: string } | null {
  const at = layout.pieces.findIndex((piece) => piece.id === id), piece = layout.pieces[at]
  if (!piece || layout.pieces.length >= LIMITS.pieces) return null
  const copy = { ...piece, id: newId(), x: piece.x + 44, y: piece.y + 44 } as Piece
  delete copy.of
  delete copy.locked
  if ('slot' in copy) delete copy.slot
  return { layout: withPieces(layout, layout.pieces.toSpliced(at + 1, 0, copy)), id: copy.id }
}

/** Takes a piece away. A place of the design stays and is empty again. */
export function removePiece(layout: CardLayout, id: string): CardLayout {
  const piece = pieceOf(layout, id)
  if (!piece) return layout
  if (piece.kind === 'photo' && piece.slot) return setPiece(layout, { ...piece, photo: null })
  if (piece.kind === 'text' && piece.slot && piece.hint !== undefined && wordsIn(piece)) return setPiece(layout, { ...piece, runs: [{ ...lookOfRun(piece.runs[0]), t: '' }] })
  return withPieces(layout, layout.pieces.filter((other) => other.id !== id))
}

/**
 * Where a new piece covers the least: words count most, with what the member added, then photos. Near the middle where that is equal.
 */
export function freeSpot({ pieces }: CardLayout, size = 320): { x: number; y: number } {
  const boxes = pieces.filter((piece) => piece.kind !== 'deco' && !isBlank(piece)).map((piece) => {
    let { x, y, w, h } = piece
    if (piece.kind === 'text' && piece.slot && !piece.rot && !piece.arc) { // the lines, not the whole place that was meant for them
      const { lines } = layoutText(piece)
      if (lines.length) {
        const left = Math.min(...lines.map((line) => line.x)), right = Math.max(...lines.map((line) => line.x + line.w)), top = Math.min(...lines.map((line) => line.y - line.size)), foot = Math.max(...lines.map((line) => line.y))
        x += (left + right - w) / 2; y += (top + foot - h) / 2; w = right - left; h = foot - top
      }
    }
    return { x, y, w, h, weight: piece.kind === 'photo' && piece.slot ? 0.5 : 3 }
  })
  const shared = (a: number, b: number, room: number) => Math.max(0, Math.min(a + size / 2, b + room / 2) - Math.max(a - size / 2, b - room / 2))
  let best = { x: W / 2, y: H / 2, cost: Infinity }
  for (let y = 200; y <= 1150; y += 50) for (let x = 200; x <= 880; x += 40) {
    let cost = Math.hypot(x - W / 2, y - H / 2) / 9000
    for (const box of boxes) cost += (box.weight * shared(x, box.x, box.w) * shared(y, box.y, box.h)) / size / size
    if (cost < best.cost) best = { x, y, cost }
  }
  return { x: best.x, y: best.y }
}

// ---- Photos

const WHOLE = { zoom: 1, px: 0.5, py: 0.5 }
export const emptyPlaces = ({ pieces }: CardLayout) => pieces.filter((piece): piece is PhotoPiece => piece.kind === 'photo' && Boolean(piece.slot) && !piece.photo)
export const holdsMore = (layout: CardLayout, photo?: string) => { const ids = photoIdsOf(layout); return ids.length < LIMITS.photos || (photo !== undefined && ids.includes(photo)) }

export const putPhoto = (layout: CardLayout, place: PhotoPiece, photo: string): CardLayout => setPiece(layout, { ...place, photo, ...WHOLE })

/** A photo of its own on the card, as a print. */
export function photoAt(photo: string, [w, h]: readonly [number, number], { x, y }: { x: number; y: number }): PhotoPiece {
  const k = Math.min(520 / w, 520 / h)
  return { id: newId(), kind: 'photo', x, y, w: w * k, h: h * k, rot: 0, photo, ...WHOLE, frame: 'print' }
}

/** The photos fill the empty places in order; those without one are given back. */
export function fillPlaces(layout: CardLayout, photos: readonly string[]): { layout: CardLayout; rest: string[] } {
  const rest = [...photos]
  return { layout: withPieces(layout, layout.pieces.map((piece) => (piece.kind === 'photo' && piece.slot && !piece.photo && rest.length ? { ...piece, photo: rest.shift()!, ...WHOLE } : piece))), rest }
}

export function swapPhotos(layout: CardLayout, one: PhotoPiece, other: PhotoPiece): CardLayout {
  const what = ({ photo, zoom, px, py }: PhotoPiece) => ({ photo, zoom, px, py })
  return setPiece(setPiece(layout, { ...one, ...what(other) }), { ...other, ...what(one) })
}

/** The photo moved by `dx`, `dy` units inside its frame, and `k` times as close. */
export function panned(piece: PhotoPiece, [iw, ih]: readonly [number, number], dx: number, dy: number, k = 1): PhotoPiece {
  const zoom = clamp(piece.zoom * k, 1, 5), s = Math.max(piece.w / iw, piece.h / ih) * zoom, a = (-piece.rot * Math.PI) / 180, spareW = iw * s - piece.w, spareH = ih * s - piece.h
  return {
    ...piece, zoom,
    px: spareW > 1 ? clamp(piece.px - (dx * Math.cos(a) - dy * Math.sin(a)) / spareW, 0, 1) : piece.px,
    py: spareH > 1 ? clamp(piece.py - (dx * Math.sin(a) + dy * Math.cos(a)) / spareH, 0, 1) : piece.py,
  }
}

export function framed(piece: PhotoPiece, frame: string): PhotoPiece {
  return { ...piece, frame, ...(frame !== 'none' && { shape: undefined }) }
}
export function shaped(piece: PhotoPiece, shape: string): PhotoPiece {
  const round = shape === 'circle' && !piece.slot ? Math.min(piece.w, piece.h) : null
  return { ...piece, shape, ...(shape !== 'rect' && { frame: 'none' }), ...(round && { w: round, h: round }) }
}

// ---- Words

export const WORD_STYLES: readonly { name: string; font: string; size: number; look?: Partial<TextPiece>; run?: Partial<Run> }[] = [
  { name: 'Headline', font: 'wide', size: 92 }, { name: 'Poster', font: 'anton', size: 130, look: { caps: true } },
  { name: 'Title', font: 'display', size: 120 }, { name: 'Quote', font: 'display', size: 78, run: { i: true } },
  { name: 'Text', font: 'book', size: 38 }, { name: 'Pen', font: 'pen', size: 84 }, { name: 'Marker', font: 'marker', size: 76 }, { name: 'Typed', font: 'typed', size: 42 },
  { name: 'Label', font: 'mono', size: 34, look: { fx: 'label', color: 'accent' } }, { name: 'Club', font: 'syne', size: 90 },
]

export function textAt(words: string, font: string, size: number, { x, y }: { x: number; y: number }, w = 640, look: Partial<TextPiece> = {}, run: Partial<Run> = {}): TextPiece {
  const piece: TextPiece = { id: newId(), kind: 'text', x, y, w, h: size * 1.1, rot: 0, runs: [{ ...lookOfRun(run), t: words }], font, size, color: 'ink', align: 'center', ...look }
  return words ? { ...piece, h: layoutText(piece).h } : piece
}

const rewritten = (piece: TextPiece, runs: Run[]): TextPiece => fitHeight({ ...piece, runs, ...(piece.slot && piece.hint === undefined && { touched: true as const }) })
/** The words as they stand in the field now. */
export const typed = (piece: TextPiece, words: string): TextPiece => rewritten(piece, retext(piece.runs, words))

export type RunKey = 'b' | 'i' | 'hl' | 'font' | 'color'
/** Whether all words from `from` to `to` have this look. */
export function hasLook(piece: TextPiece, key: RunKey, from: number, to: number, value?: string): boolean {
  const runs = cutRuns(piece.runs, from, to)[1]
  return runs.length > 0 && runs.every((run) => (value === undefined ? Boolean(run[key]) : (run[key] ?? (key === 'font' ? piece.font : key === 'color' ? piece.color : undefined)) === value))
}
/** Another look for some of the words, or for all of them. A second time takes it away again. */
export function dressed(piece: TextPiece, key: RunKey, from: number, to: number, value?: string): TextPiece {
  const words = wordsIn(piece), dress = (run: Run, on: boolean): Run => { const next = { ...run, [key]: value ?? true }; if (on && key !== 'font' && key !== 'color') delete next[key]; return next }
  if (!words) return { ...piece, runs: [dress(piece.runs[0], Boolean(piece.runs[0][key]))] }
  if (from === 0 && to === words.length && (key === 'font' || key === 'color') && value) return fitHeight({ ...piece, [key]: value, runs: joinRuns(piece.runs.map((run) => { const next = { ...run }; delete next[key]; return next })) })
  const [before, marked, after] = cutRuns(piece.runs, from, to), on = hasLook(piece, key, from, to)
  return rewritten(piece, joinRuns([...before, ...marked.map((run) => dress(run, on)), ...after]))
}
/** Another look for the whole text. */
export const restyled = (piece: TextPiece, look: Partial<TextPiece>): TextPiece => fitHeight({ ...piece, ...look })
/** The size the member set: of free words, or the largest one in a place of the design. */
export const letterSize = (piece: TextPiece) => (piece.fit ? piece.max : piece.size) ?? 40
export const resized = (piece: TextPiece, size: number): TextPiece => (piece.fit ? { ...piece, max: size } : fitHeight({ ...piece, size }))
export const isTooLong = (piece: TextPiece): boolean => Boolean(piece.fit) && !isBlank(piece) && layoutText(piece).cut

export function recolored(piece: Piece, color: string): Piece {
  if (piece.kind === 'text') return { ...piece, color, runs: joinRuns(piece.runs.map((run) => ({ ...run, color: undefined }))) }
  return piece.kind === 'mark' ? { ...piece, color } : piece
}

// ---- Stickers and the stamp

export function stickerAt(name: string, at: { x: number; y: number }): MarkPiece {
  const { w, group } = MARKS[name], most = name === 'dust' ? W : group === 'Light' ? 760 : group === 'Keepsakes' ? 300 : 340
  return markAt(name, name === 'dust' ? W / 2 : at.x, name === 'dust' ? H / 2 : at.y, Math.min(most, w * 1.6))
}

export const paperColor = ({ paper, colors }: CardLayout) => (paper === 'light' ? '#101010' : colors[0])
export const ownStamp = (facts: CardFacts, layout: CardLayout): StampPiece => {
  const { x, y } = freeSpot(layout, 380)
  return stampAt(facts, x, y, 380, isDark(paperColor(layout)) ? { ground: 'always' } : {})
}
export const isOnPaper = ({ ground }: StampPiece, layout: CardLayout) => ground === 'always' || (ground === 'dark' && isDark(layout.colors[0]))

// ---- Colours and designs

export const withColors = (layout: CardLayout, colors: Palette, own: boolean): CardLayout => {
  const next: CardLayout = { ...layout, colors: [...colors], ownColors: true }
  if (!own) delete next.ownColors
  return next
}

/** Another design for "Surprise me", with one of its colour sets. It has places for the photos there are, and comes once before any comes again. */
export function surprise(layout: CardLayout, photos: number, seen: readonly string[], chance: () => number = Math.random): { design: string; colors: Palette; seen: string[] } {
  const fits = DESIGNS.filter(({ id, photos: places }) => id !== layout.design && (!photos || (places > 0 && places <= photos + 1)))
  const fresh = fits.filter(({ id }) => !seen.includes(id)), list = fresh.length ? fresh : fits, design = list[Math.floor(chance() * list.length)] ?? DESIGNS[0]
  return { design: design.id, colors: design.palettes[Math.floor(chance() * design.palettes.length)], seen: fresh.length ? [...seen, design.id] : [design.id] }
}

/** For n photos, the designs with the best number of places first. */
export function designsFor(n: number) {
  const far = (places: number, at: number) => (n === 0 ? at * 0.1 : places === n ? 0 : places === 0 ? 9 : places < n ? (n - places) * 0.5 : 2 + places - n)
  return DESIGNS.map((design, at) => ({ design, far: far(design.photos, at) })).sort((a, b) => a.far - b.far).map(({ design }) => design)
}
export function photosNote(id: string, n: number): string {
  const { photos = 0, forWords } = designOf(id) ?? {}
  if (!photos) return 'No photo needed'
  if (!n && forWords) return 'Room for words'
  if (!n || photos === n) return `${photos} ${photos === 1 ? 'photo' : 'photos'}`
  return photos < n ? `${photos} of your ${n} photos` : `${n} of ${photos} photos`
}
