import { wordsIn, type ColorName, type Run, type TextPiece } from '../document'
import { canvasOf, hash, lift, noise, penOf, rnd, scaleOf, shade, type Pen } from './canvas'
import { isDark } from './color'
import { lay } from './paper'

// Words on a card: fonts, line breaking and drawing. A text is a list of runs, and every run may have its own font, colour and emphasis.

export interface Face {
  id: string
  name: string
  weight: number
  /** Weight of bold words. */
  bold: number
  /** CSS width of the font, where it is not the normal one. */
  width?: string
  /** Line height and height of a capital, in units of the size. */
  lh: number
  cap: number
  /** Letter spacing, in units of the size. */
  spacing?: number
  /** Has an italic of its own. */
  italic?: true
}

export const FACES: readonly Face[] = [
  { id: 'clean', name: 'Clean', weight: 500, bold: 800, lh: 1.32, cap: 0.7 },
  { id: 'wide', name: 'Wide', weight: 800, bold: 800, width: 'expanded', lh: 1.02, cap: 0.7, spacing: -0.02 },
  { id: 'narrow', name: 'Narrow', weight: 800, bold: 800, width: 'extra-condensed', lh: 1.02, cap: 0.7 },
  { id: 'anton', name: 'Poster', weight: 400, bold: 400, lh: 1.08, cap: 0.86 },
  { id: 'syne', name: 'Club', weight: 800, bold: 800, lh: 1.02, cap: 0.7, spacing: -0.02 },
  { id: 'display', name: 'Display', weight: 400, bold: 400, lh: 0.98, cap: 0.7, spacing: -0.015, italic: true },
  { id: 'book', name: 'Book', weight: 430, bold: 700, lh: 1.36, cap: 0.66, italic: true },
  { id: 'typed', name: 'Typed', weight: 400, bold: 700, lh: 1.3, cap: 0.6 },
  { id: 'mono', name: 'Label', weight: 400, bold: 400, lh: 1.42, cap: 0.7 },
  { id: 'pen', name: 'Pen', weight: 400, bold: 400, lh: 0.92, cap: 0.56 },
  { id: 'marker', name: 'Marker', weight: 400, bold: 400, lh: 1.04, cap: 0.68 },
]
/** Faces of the festival posters and the ticket stubs alone: a card does not offer them, and only a drawing that uses one loads it (components/studio/posterFonts.ts). */
const POSTER_FACES: readonly Face[] = [
  { id: 'stencil', name: 'Stencil', weight: 800, bold: 800, lh: 1.02, cap: 0.8 },
  { id: 'melt', name: 'Melt', weight: 400, bold: 400, lh: 1.02, cap: 0.75 },
  { id: 'warm', name: 'Warm', weight: 400, bold: 400, lh: 1.04, cap: 0.68 },
  { id: 'techno', name: 'Techno', weight: 400, bold: 400, lh: 1.1, cap: 0.75 },
  { id: 'groove', name: 'Groove', weight: 400, bold: 400, lh: 1.04, cap: 0.7 },
  { id: 'tubes', name: 'Tubes', weight: 400, bold: 400, lh: 1.1, cap: 0.81 },
  { id: 'gothic', name: 'Gothic', weight: 400, bold: 400, lh: 1, cap: 0.75 },
  { id: 'deco', name: 'Deco', weight: 400, bold: 400, lh: 1.06, cap: 0.75 },
  { id: 'orbit', name: 'Orbit', weight: 700, bold: 700, lh: 1.04, cap: 0.74 },
  { id: 'bloom', name: 'Bloom', weight: 400, bold: 400, lh: 1.04, cap: 0.7 },
  { id: 'receipt', name: 'Receipt', weight: 400, bold: 400, lh: 0.92, cap: 0.56 },
  { id: 'block', name: 'Block', weight: 400, bold: 400, lh: 1.02, cap: 0.75 },
  { id: 'soft', name: 'Soft', weight: 600, bold: 600, lh: 1.04, cap: 0.7 },
]
export const isPosterFace = (id: string) => POSTER_FACES.some((face) => face.id === id)
const faces = new Map([...FACES, ...POSTER_FACES].map((face) => [face.id, face]))
export const faceOf = (id: string): Face => faces.get(id) ?? FACES[0]

/** The CSS family of each face; whoever loads fonts names them, because that is done by Next.js on the page. */
let families: Partial<Record<string, string>> = {}
export function setFamilies(named: Partial<Record<string, string>>) {
  families = { ...families, ...named }
  forgetMeasures()
}
export const fontOf = (id: string, size: number, bold?: boolean, italic?: boolean): string => {
  const face = faceOf(id), clean = families.clean ?? 'sans-serif', family = families[face.id]
  return `${italic ? 'italic ' : ''}${face.width ? `${face.width} ` : ''}${bold ? face.bold : face.weight} ${size}px ${family && family !== clean ? `${family}, ` : ''}${clean}, sans-serif`
}

// ---- Measuring

let meter: Pen | null = null
const widths = new Map<string, number>()
const layouts = new Map<string, TextLayout>()
/** After a font arrived: what was measured with another one is measured again. */
export function forgetMeasures() {
  widths.clear()
  layouts.clear()
}
let late = 0
const waiting = new Set<() => void>()
/** A font arrived after pictures were drawn without it: they are drawn again. */
export function letteringCame() {
  forgetMeasures()
  late++
  for (const tell of waiting) tell()
}
export const lateLettering = () => late
export function onLateLettering(tell: () => void) { waiting.add(tell); return () => { waiting.delete(tell) } }

/** Width of a text at size 1. */
export function widthOf(text: string, font: string, bold?: boolean, italic?: boolean): number {
  const key = `${font}${bold ? 1 : 0}${italic ? 1 : 0}|${text}`
  let width = widths.get(key)
  if (width === undefined) {
    meter ??= penOf(canvasOf(8, 8))
    meter.font = fontOf(font, 100, bold, italic)
    width = meter.measureText(text).width / 100 + (faceOf(font).spacing ?? 0) * [...text].length
    if (widths.size > 9000) widths.clear()
    widths.set(key, width)
  }
  return width
}

// ---- Runs

const LOOKS = ['font', 'color', 'b', 'i', 'hl'] as const
export type RunLook = Omit<Run, 't'>
export function lookOfRun(run: Partial<Run>): RunLook {
  const look: Record<string, unknown> = {}
  for (const key of LOOKS) if (run[key]) look[key] = run[key]
  return look
}
const sameLook = (a: Run, b: Run) => LOOKS.every((key) => (a[key] || 0) === (b[key] || 0))

/** The same words with as few runs as possible; there is always one. */
export function joinRuns(runs: readonly Run[]): Run[] {
  const joined: Run[] = []
  for (const run of runs) {
    if (!run.t) continue
    const last = joined.at(-1)
    if (last && sameLook(last, run)) last.t += run.t
    else joined.push({ t: run.t, ...lookOfRun(run) })
  }
  return joined.length ? joined : [{ t: '', ...lookOfRun(runs[0] ?? {}) }]
}

/** The runs before, between and after two places in the words. */
export function cutRuns(runs: readonly Run[], from: number, to: number): [Run[], Run[], Run[]] {
  const parts: [Run[], Run[], Run[]] = [[], [], []]
  let start = 0
  for (const run of runs) {
    const end = start + run.t.length
    ;([[0, from], [from, to], [to, Infinity]] as const).forEach(([low, high], part) => {
      const p = Math.max(start, low), q = Math.min(end, high)
      if (q > p) parts[part].push({ ...lookOfRun(run), t: run.t.slice(p - start, q - start) })
    })
    start = end
  }
  return parts
}

/** The runs after their plain words were edited in a field: what is new takes the look of the letter before it. */
export function retext(runs: readonly Run[], next: string): Run[] {
  const old = wordsIn({ runs: runs as Run[] })
  let a = 0, z = 0
  while (a < old.length && a < next.length && old[a] === next[a]) a++
  while (z < old.length - a && z < next.length - a && old[old.length - 1 - z] === next[next.length - 1 - z]) z++
  const [before, gone, after] = cutRuns(runs, a, old.length - z), near = before.at(-1) ?? gone[0] ?? runs[0] ?? {}
  return next ? joinRuns([...before, { ...lookOfRun(near), t: next.slice(a, next.length - z) }, ...after]) : [{ t: '', ...lookOfRun(runs[0] ?? {}) }]
}

// ---- Lines

interface Bit { t: string; font: string; run: Run; w: number }
interface Word { bits: Bit[]; w: number; /** The run its space belongs to. */ gap?: Run; more?: true }
interface Line { words: Word[]; w: number }
interface Lines { list: Line[]; broke: boolean }

function paragraphs(piece: TextPiece, runs: readonly Run[]): Word[][] {
  const all: Word[][] = [[]]
  let word: Word | null = null
  const end = () => { if (word) all.at(-1)!.push(word); word = null }
  for (const run of runs) for (const part of (piece.caps ? run.t.toLocaleUpperCase('en-US') : run.t).split(/(\n|[^\S\n]+)/)) {
    if (!part) continue
    if (part === '\n') { end(); all.push([]); continue }
    if (/^\s+$/.test(part)) { end(); const last = all.at(-1)!.at(-1); if (last) last.gap = run; continue }
    word ??= { bits: [], w: 0 }
    const font = run.font ?? piece.font, w = widthOf(part, font, run.b, run.i)
    word.bits.push({ t: part, font, run, w })
    word.w += w
  }
  end()
  return all
}

/** Lines of at most `room(line)`, in units of the font size. A word too long for its line is broken by letters. */
function wrap(piece: TextPiece, text: Word[][], room: (line: number) => number): Lines {
  const list: Line[] = []
  let broke = false
  for (const words of text) {
    if (!words.length) { list.push({ words: [], w: 0 }); continue }
    let line: Word[] = [], used = 0
    const push = () => { list.push({ words: line, w: used }); line = []; used = 0 }
    for (let word of words) {
      const last = line.at(-1)
      let gap = last ? spaceAfter(piece, last) : 0
      if (last && used + gap + word.w > room(list.length) + 0.001) { push(); gap = 0 }
      while (word.w > room(list.length) + 0.001 && word.bits.length === 1 && word.bits[0].t.length > 1) {
        const bit = word.bits[0], piecesOf = (t: string): Word => { const w = widthOf(t, bit.font, bit.run.b, bit.run.i); return { bits: [{ ...bit, t, w }], w } }
        let n = bit.t.length - 1
        while (n > 1 && widthOf(bit.t.slice(0, n), bit.font, bit.run.b, bit.run.i) > room(list.length)) n--
        broke = true
        line = [piecesOf(bit.t.slice(0, n))]
        used = line[0].w
        push()
        word = { ...piecesOf(bit.t.slice(n)), gap: word.gap }
      }
      line.push(word)
      used += gap + word.w
    }
    push()
  }
  return { list, broke }
}
const spaceAfter = (piece: TextPiece, word: Word) => widthOf(' ', word.gap?.font ?? piece.font, word.gap?.b)

const MOST_WORDS = 9
/** Lines that each fill the width, like a printed bill: of all ways to break the words, the one closest to the height that is free. */
export function blockLines(text: string, font: string, w: number, h: number, bold?: boolean, italic?: boolean): { t: string; size: number }[] {
  const words = text.trim().split(/\s+/)
  while (words.length > MOST_WORDS) { // the two shortest neighbours stay together
    let at = 0
    for (let i = 1; i < words.length - 1; i++) if (words[i].length + words[i + 1].length < words[at].length + words[at + 1].length) at = i
    words.splice(at, 2, `${words[at]} ${words[at + 1]}`)
  }
  const n = words.length, step = faceOf(font).cap + 0.13
  let best = { score: -1, lines: [] as { t: string; size: number }[] }
  for (let breaks = 0; breaks < 2 ** (n - 1); breaks++) {
    const groups: string[][] = [[]]
    words.forEach((word, j) => { groups.at(-1)!.push(word); if (j < n - 1 && (breaks >> j) & 1) groups.push([]) })
    const lines = groups.map((group) => { const t = group.join(' '); return { t, size: w / widthOf(t, font, bold, italic) } })
    const sizes = lines.map(({ size }) => size), high = sizes.reduce((sum, size) => sum + size * step, 0), fit = Math.min(1, h / high)
    const least = Math.min(...sizes) * fit, even = least / (Math.max(...sizes) * fit)
    const score = fit * Math.min(1, high / h) * (0.55 + 0.45 * Math.min(1, least / (h * 0.16))) * (0.7 + 0.3 * Math.min(1, even * 1.8))
    if (score > best.score) best = { score, lines: lines.map(({ t, size }) => ({ t, size: size * fit })) }
  }
  return best.lines
}

// ---- Layout

export interface SetBit { t: string; font: string; run: Run; x: number; /** Baseline. */ y: number; size: number; w: number; /** The large first letter. */ first?: true }
export interface TextLayout {
  bits: SetBit[]
  /** Height the words take. */
  h: number
  size: number
  lines: { x: number; y: number; w: number; size: number }[]
  /** Not all words have room. */
  cut: boolean
}

/** Where every part of a text goes, from the upper left corner of its box. */
export function layoutText(piece: TextPiece): TextLayout {
  const { runs, font, size, max, min, w, h, fit, align, va, caps, cols, drop, lh } = piece
  const key = JSON.stringify([runs, font, size, max, min, w, h, fit, align, va, caps, cols, drop, lh])
  let layout = layouts.get(key)
  if (!layout) {
    if (layouts.size > 600) layouts.clear()
    layout = fit === 'block' && wordsIn(piece).trim() ? layoutBlock(piece) : layoutLines(piece)
    layouts.set(key, layout)
  }
  return layout
}

const across = (align: TextPiece['align'], room: number, w: number) => (align === 'center' ? (room - w) / 2 : align === 'right' ? room - w : 0)

function layoutBlock(piece: TextPiece): TextLayout {
  const cap = faceOf(piece.font).cap, words = wordsIn(piece), [run] = piece.runs
  const set = blockLines(piece.caps ? words.toLocaleUpperCase('en-US') : words.replace(/\n/g, ' '), piece.font, piece.w, piece.h, run.b, run.i)
  const high = set.reduce((sum, { size }) => sum + size * (cap + 0.13), 0) - set.at(-1)!.size * 0.13
  let y = piece.va === 't' ? 0 : piece.va === 'm' ? (piece.h - high) / 2 : piece.h - high
  const bits = set.map(({ t, size }): SetBit => {
    const w = widthOf(t, piece.font, run.b, run.i) * size
    y += size * cap
    const bit = { t, font: piece.font, run, x: across(piece.align, piece.w, w), y, size, w }
    y += size * 0.13
    return bit
  })
  return { bits, h: piece.h, size: set[0].size, lines: bits.map(({ x, y, w, size }) => ({ x, y, w, size })), cut: false }
}

const DROP_LINES = 3, COLUMN_GAP = 40
function layoutLines(piece: TextPiece): TextLayout {
  const face = faceOf(piece.font), lh = piece.lh ?? face.lh, cols = piece.cols ?? 1, column = (piece.w - COLUMN_GAP * (cols - 1)) / cols
  let runs: readonly Run[] = piece.runs, first: Run | null = null
  if (piece.drop && wordsIn(piece).length > 60) {
    const [letter, , rest] = cutRuns(runs, 1, 1)
    first = letter[0]
    if (rest.length) runs = rest
  }
  const text = paragraphs(piece, runs), capOfFirst = faceOf('display').cap
  const firstSize = (size: number) => (size * lh * (DROP_LINES - 1) + size * face.cap) / capOfFirst
  const attempt = (size: number) => {
    const step = size * lh, rows = Math.max(1, Math.floor((piece.h + size * (lh - 1) * 0.9) / step))
    const indent = first ? widthOf(first.t.toUpperCase(), 'display') * firstSize(size) + size * 0.35 : 0
    const lines = wrap(piece, text, (n) => (n < DROP_LINES ? column - indent : column) / size)
    return { size, step, rows, lines, indent, fits: !lines.broke && lines.list.length <= rows * cols && lines.list.every(({ w }) => w * size <= column + 1) }
  }
  let found = attempt(piece.fit ? piece.max ?? 40 : piece.size ?? 40)
  if (!piece.fit) found.rows = Infinity
  else if (!found.fits) {
    let low = Math.min(piece.min ?? 17, piece.max ?? 40), high = piece.max ?? 40
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2, tried = attempt(middle)
      if (tried.fits) { low = middle; found = tried } else high = middle
    }
    if (!found.fits) found = attempt(low)
  }
  const { size, step, rows, lines: { list }, indent } = found, shown = list.slice(0, rows * cols), cut = list.length > shown.length
  const perColumn = cols > 1 ? Math.max(Math.min(rows, Math.ceil(shown.length / cols)), first ? DROP_LINES : 0) : shown.length
  const high = perColumn * step - size * (lh - 1), va = piece.va ?? 't'
  const top = !piece.fit || va === 't' ? 0 : va === 'm' ? (piece.h - high) / 2 : piece.h - high, baseline = top + size * (0.5 + face.cap / 2)
  const lastWord = shown.at(-1)?.words.at(-1)
  const bits: SetBit[] = [], lines: TextLayout['lines'] = []
  if (first) bits.push({ t: first.t.toUpperCase(), font: 'display', run: first, x: 0, y: baseline + step * (DROP_LINES - 1), size: firstSize(size), w: indent, first: true })
  shown.forEach((line, n) => {
    const at = cols > 1 ? Math.floor(n / perColumn) : 0, inset = n < DROP_LINES ? indent : 0, w = line.w * size, y = baseline + (n - at * perColumn) * step
    let x = at * (column + COLUMN_GAP) + inset + across(piece.align, column - inset, w)
    lines.push({ x, y, w, size })
    for (const word of line.words) {
      for (const bit of word.bits) { bits.push({ t: bit.t, font: bit.font, run: bit.run, x, y, size, w: bit.w * size }); x += bit.w * size }
      if (cut && word === lastWord) bits.push({ t: '…', font: piece.font, run: word.bits.at(-1)!.run, x, y, size, w: size * 0.8 })
      if (word !== line.words.at(-1)) {
        const gap = spaceAfter(piece, word) * size
        if (word.gap?.hl && word.bits.at(-1)!.run.hl === word.gap.hl) bits.at(-1)!.w += gap // the marker does not stop between two words
        x += gap
      }
    }
  })
  return { bits, h: piece.fit ? piece.h : Math.max(1, list.length) * step - size * (lh - 1), size, lines, cut }
}

// ---- Drawing

export type Colors = (name: ColorName) => string

/** One stretch of letters at its baseline, with the spacing of its face. */
export function drawRun(x: Pen, text: string, font: string, left: number, y: number, size: number, bold?: boolean, italic?: boolean) {
  x.font = fontOf(font, size, bold, italic)
  const spacing = faceOf(font).spacing
  if (!spacing) { x.fillText(text, left, y); return }
  if ('letterSpacing' in x) {
    x.letterSpacing = `${(spacing * size).toFixed(2)}px`
    x.fillText(text, left, y)
    x.letterSpacing = '0px'
    return
  }
  const pen = x as Pen // browsers without letterSpacing set each letter
  for (const letter of text) { pen.fillText(letter, left, y); left += pen.measureText(letter).width + spacing * size }
}

/** A torn edge around a box. */
export function tornPath(x: Pen, w: number, h: number, seed: number, amp = 5) {
  const r = rnd(seed), g = noise(rnd(seed + 1), 64), n = 60
  const edge = (t: number, side: number) => (g(t * 9, side) - 0.5) * amp * 2 + (r() - 0.5) * amp * 0.5
  const wide = w - 2 * amp, high = h - 2 * amp
  x.beginPath()
  for (let i = 0; i <= n; i++) x.lineTo(amp + wide * (i / n), amp + edge(i / n, 1))
  for (let i = 1; i <= n; i++) x.lineTo(w - amp + edge(i / n, 7), amp + high * (i / n))
  for (let i = 1; i <= n; i++) x.lineTo(w - amp - wide * (i / n), h - amp + edge(i / n, 13))
  for (let i = 1; i < n; i++) x.lineTo(amp + edge(i / n, 19), h - amp - high * (i / n))
  x.closePath()
}

/** Draws a text from the upper left corner of its box. `hints` also shows what an empty place is for. */
export function drawText(x: Pen, piece: TextPiece, col: Colors, hints = false) {
  if (piece.cut) return
  const empty = !wordsIn(piece).trim() && piece.hint !== undefined
  if (empty && !hints) return
  const text: TextPiece = empty ? { ...piece, drop: undefined, runs: [{ ...lookOfRun(piece.runs[0]), t: piece.hint! }] } : piece
  const base = col(piece.color ?? 'ink')
  if (piece.arc && !empty) return drawArc(x, text, base)
  const layout = layoutText(text)
  x.save()
  if (empty) x.globalAlpha *= 0.42
  x.textBaseline = 'alphabetic'
  x.textAlign = 'left'
  if (piece.fx === 'label') drawLabels(x, layout, base, hash(wordsIn(text)))
  else if (piece.fx === 'paper') drawStrips(x, layout, base, faceOf(piece.font).cap)
  if (piece.fx !== 'label') for (const bit of layout.bits) if (bit.run.hl) drawHighlight(x, bit, col(bit.run.hl))
  if (piece.fx === 'shadow') {
    x.shadowColor = '#000000a0'
    x.shadowBlur = Math.max(8, layout.size * 0.16) * scaleOf(x)
    x.shadowOffsetY = 2 * scaleOf(x)
  }
  const onPaper = piece.fx === 'label' || piece.fx === 'paper'
  for (const bit of layout.bits) {
    x.fillStyle = onPaper ? (isDark(base) ? '#ffffff' : '#141210') : bit.first ? col('accent') : bit.run.color ? col(bit.run.color) : base
    drawRun(x, bit.t, bit.font, bit.x, bit.y, bit.size, bit.run.b, bit.run.i)
  }
  x.restore()
}

/** Every line on a strip of an embossed label. */
function drawLabels(x: Pen, layout: TextLayout, color: string, seed: number) {
  layout.lines.forEach((line, i) => {
    if (!line.w) return
    const p = line.size * 0.32, y = line.y - line.size * 0.86, h = line.size * 1.14, r = rnd(seed + i), left = line.x - p, right = line.x + line.w + p
    lift(x, 5, 2, '#00000055', () => {
      x.fillStyle = color
      x.beginPath()
      x.moveTo(left, y); x.lineTo(right, y)
      for (let k = 0; k <= 6; k++) x.lineTo(right - r() * 3, y + (h * k) / 6)
      x.lineTo(left, y + h)
      for (let k = 6; k >= 0; k--) x.lineTo(left + r() * 3, y + (h * k) / 6)
      x.fill()
    })
    x.fillStyle = shade(x, [0, y], [0, y + h], [[0, '#ffffff2e'], [0.12, '#ffffff08'], [0.9, '#00000008'], [1, '#00000038']])
    x.fillRect(left, y, line.w + p * 2, h)
  })
}

/** Every line cut out of paper. */
function drawStrips(x: Pen, layout: TextLayout, color: string, cap: number) {
  layout.lines.forEach((line, i) => {
    if (!line.w) return
    const p = line.size * 0.16, w = line.w + 2 * p, h = line.size * cap + p * 1.44
    x.save()
    x.translate(line.x - p, line.y - line.size * cap - p * 0.72)
    x.rotate((i % 2 ? 1 : -1) * 0.008)
    lift(x, 9, 4, '#00000058', () => { tornPath(x, w, h, 31 + i, 3); x.fillStyle = color; x.fill() })
    tornPath(x, w, h, 31 + i, 3)
    x.clip()
    lay(x, 'cotton', 0.7, Math.max(w, 300), Math.max(h, 300))
    x.restore()
  })
}

function drawHighlight(x: Pen, bit: SetBit, color: string) {
  const r = rnd(hash(bit.t)), y = bit.y - bit.size * 0.62
  x.save()
  x.fillStyle = color
  x.globalAlpha *= 0.85
  x.beginPath()
  x.moveTo(bit.x - 3, y + r() * 5)
  x.lineTo(bit.x + bit.w + 3, y - r() * 4)
  x.lineTo(bit.x + bit.w + 2, bit.y + bit.size * 0.17)
  x.lineTo(bit.x - 2, bit.y + bit.size * 0.2 - r() * 4)
  x.fill()
  x.restore()
}

/** One line on a circle; `flip` sets it along the lower half, still read from left to right. */
function drawArc(x: Pen, piece: TextPiece, color: string) {
  const { r, flip, span } = piece.arc!, words = wordsIn(piece), letters = [...(piece.caps ? words.toLocaleUpperCase('en-US') : words)]
  const units = letters.map((letter) => widthOf(letter, piece.font) + 0.06), all = units.reduce((a, b) => a + b, 0), size = Math.min(piece.max ?? 40, (span * r) / all)
  const turn = flip ? -1 : 1, down = (flip ? r : -r) + (size * faceOf(piece.font).cap) / 2
  let angle = (-turn * (all * size)) / r / 2
  x.save()
  x.translate(piece.w / 2, piece.h / 2)
  x.fillStyle = color
  x.font = fontOf(piece.font, size)
  x.textAlign = 'center'
  letters.forEach((letter, i) => {
    const half = (units[i] * size) / r / 2
    angle += turn * half
    x.save()
    x.rotate(angle)
    x.translate(0, down)
    x.fillText(letter, 0, 0)
    x.restore()
    angle += turn * half
  })
  x.restore()
}

/** The words on a narrow band: one line, or the lines that fill it best. */
export function drawBandName(x: Pen, name: string, left: number, middle: number, w: number, h: number) {
  const text = name.toLocaleUpperCase('en-US'), size = Math.min(h, w / widthOf(text, 'narrow'))
  if (size > h * 0.5) return drawRun(x, text, 'narrow', left, middle + size * 0.35, size)
  const lines = blockLines(text, 'narrow', w, h)
  let y = middle - lines.reduce((sum, line) => sum + line.size * 0.83, 0) / 2
  for (const line of lines) { y += line.size * 0.7; drawRun(x, line.t, 'narrow', left, y, line.size); y += line.size * 0.13 }
}

/** Words that fill a box line by line, from its top; for the things that print the show's name. */
export function drawBlock(x: Pen, name: string, font: string, left: number, top: number, w: number, h: number) {
  let y = top
  for (const line of blockLines(name.toLocaleUpperCase('en-US'), font, w, h)) { y += line.size * faceOf(font).cap; drawRun(x, line.t, font, left, y, line.size); y += line.size * 0.13 }
}

