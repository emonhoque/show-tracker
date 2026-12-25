// Canvas text measurement, wrapping and fitting for the show artwork. Every block reports the height it
// occupies, from the measured ascent and descent of its own lines, so layouts can stack without overlap.

import { unnamedCountLabel } from '@/lib/attendee-names'
import { brandMarkSize, drawTallyMark } from '@/lib/brand/tally'

export interface Pen {
  ctx: CanvasRenderingContext2D
  /** CSS font-family list. */
  family: string
  /** The member leaves the product name off what they export (FT-0388): the mark alone is drawn where the group would be. */
  noBrandName?: boolean
}

export type Align = 'left' | 'center'

export function setType({ ctx, family }: Pen, weight: number, size: number, tracking = 0) {
  ctx.font = `${weight} ${size}px ${family}`
  // Where canvas letterSpacing is unsupported the layout still holds: measuring ignores it too.
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(tracking * size).toFixed(2)}px`
}

export function write({ ctx }: Pen, text: string, x: number, baseline: number, color: string, align: Align = 'left') {
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, baseline)
}

/**
 * How much wider `writeBrand` sets `text` than `write` would, in the type already set: the mark and the gap after it.
 * A layout that keeps a fixed width for the name beside other text adds this, so the mark does not eat into the gap.
 */
export function brandMarkRoom(pen: Pen, text: string): number {
  const mark = brandMarkSize(pen.ctx.measureText(text).actualBoundingBoxAscent)
  return mark.width + mark.gap
}

/**
 * The product name with the Tally mark before it, both in `color` (DEC-500 D-7), in the type already set. `x` is the left
 * edge, centre or right edge of the whole group, so a right-aligned name ends where it did without the mark.
 */
export function writeBrand(pen: Pen, text: string, x: number, baseline: number, color: string, align: Align | 'right' = 'left') {
  const metrics = pen.ctx.measureText(text)
  const mark = brandMarkSize(metrics.actualBoundingBoxAscent)
  if (pen.noBrandName) {
    const at = align === 'left' ? x : align === 'center' ? x - mark.width / 2 : x - mark.width
    drawTallyMark(pen.ctx, at, baseline - metrics.actualBoundingBoxAscent / 2, mark.scale, color)
    return
  }
  const width = mark.width + mark.gap + metrics.width
  const left = align === 'left' ? x : align === 'center' ? x - width / 2 : x - width
  drawTallyMark(pen.ctx, left, baseline - metrics.actualBoundingBoxAscent / 2, mark.scale, color)
  write(pen, text, left + mark.width + mark.gap, baseline, color)
}

const segmenter = new Intl.Segmenter()
const graphemes = (word: string) => Array.from(segmenter.segment(word), (part) => part.segment)
const widthOf = (pen: Pen, text: string) => pen.ctx.measureText(text).width

/** Word wrap that never exceeds `width`: a single word wider than the box is split between characters. */
export function wrap(pen: Pen, text: string, width: number): { lines: string[]; broke: boolean } {
  const lines: string[] = []
  let line = ''
  let broke = false
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const test = line ? `${line} ${word}` : word
    if (widthOf(pen, test) <= width) { line = test; continue }
    if (line) lines.push(line)
    line = word
    if (widthOf(pen, word) <= width) continue
    broke = true
    let rest = graphemes(word)
    while (rest.length > 1 && widthOf(pen, rest.join('')) > width) {
      let cut = rest.length - 1
      while (cut > 1 && widthOf(pen, rest.slice(0, cut).join('')) > width) cut--
      lines.push(rest.slice(0, cut).join(''))
      rest = rest.slice(cut)
    }
    line = rest.join('')
  }
  if (line) lines.push(line)
  return { lines, broke }
}

export interface Block {
  lines: string[]
  /** Baseline of each line, measured from the top of the block. */
  baselines: number[]
  size: number
  weight: number
  tracking: number
  height: number
  truncated: boolean
}

export interface BlockOptions {
  width: number
  weight: number
  max: number
  min: number
  /** Below `min`, shrink this far only to avoid splitting a word. */
  floor?: number
  maxLines?: number
  maxHeight?: number
  /** False keeps every line even past `maxLines` (names that must never be cut). */
  truncate?: boolean
  leading?: number
  tracking?: number
  balance?: boolean
}

function measureBlock(pen: Pen, lines: string[], size: number, leading: number) {
  const half = Math.max(0, (leading - 1) * size) / 2
  const metrics = lines.map((line) => {
    const m = pen.ctx.measureText(line)
    return { ascent: m.actualBoundingBoxAscent ?? size * 0.76, descent: m.actualBoundingBoxDescent ?? size * 0.22 }
  })
  const baselines: number[] = []
  metrics.forEach(({ ascent }, i) => {
    baselines.push(i === 0
      ? half + Math.max(ascent, size * 0.76)
      : baselines[i - 1] + Math.max(size * leading, metrics[i - 1].descent + ascent + size * 0.08))
  })
  const last = lines.length - 1
  return { baselines, height: lines.length ? baselines[last] + Math.max(metrics[last].descent, size * 0.22) + half : 0 }
}

/** Largest size from `max` to `min` at which the text fits without splitting a word. */
export function fitBlock(pen: Pen, text: string, options: BlockOptions): Block {
  const { width, weight, max, min, floor = min, maxLines = Infinity, maxHeight = Infinity, truncate = true,
    leading = 1.06, tracking = 0, balance = true } = options
  const at = (size: number, boxWidth = width) => {
    setType(pen, weight, size, tracking)
    const wrapped = wrap(pen, text, boxWidth)
    return { ...wrapped, size, ...measureBlock(pen, wrapped.lines, size, leading) }
  }
  const block = (from: ReturnType<typeof at>, truncated = false): Block =>
    ({ lines: from.lines, baselines: from.baselines, height: from.height, size: from.size, weight, tracking, truncated })

  for (let size = Math.max(max, min); size >= min; size -= 2) {
    const trial = at(size)
    if (trial.broke || trial.lines.length > maxLines || trial.height > maxHeight) continue
    if (!balance || trial.lines.length < 2) return block(trial)
    // Even out the line lengths without adding a line.
    let low = width * 0.4
    let high = width
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2
      const narrower = at(size, middle)
      if (!narrower.broke && narrower.lines.length <= trial.lines.length) high = middle
      else low = middle
    }
    return block(at(size, high))
  }

  let size = min
  let last = at(size)
  while (last.broke && size - 2 >= floor) last = at(size -= 2)
  if (!truncate || last.lines.length <= maxLines) return block(last)

  const lines = last.lines.slice(0, maxLines)
  let tail = graphemes(lines[maxLines - 1])
  while (tail.length > 1 && widthOf(pen, `${tail.join('')}…`) > width) tail = tail.slice(0, -1)
  lines[maxLines - 1] = `${tail.join('').trimEnd()}…`
  return block({ ...last, lines, ...measureBlock(pen, lines, size, leading) }, true)
}

/** Draws a block and returns its bottom edge. */
export function drawBlock(pen: Pen, block: Block, x: number, top: number, color: string, align: Align = 'left') {
  setType(pen, block.weight, block.size, block.tracking)
  block.lines.forEach((line, i) => write(pen, line, x, top + block.baselines[i], color, align))
  return top + block.height
}

/** `strong` items (headliners in an inline lineup, MAINT-22) are set in the flow's `strongWeight`. */
interface FlowItem { text: string; width: number; lead?: boolean; strong?: boolean }

export interface Flow {
  rows: { items: FlowItem[]; width: number }[]
  size: number
  weight: number
  /** The weight of `strong` items; the same as `weight` when there are none. */
  strongWeight: number
  lineHeight: number
  height: number
  /** Names left out; the last item then says how many. */
  omitted: number
}

export interface FlowOptions {
  width: number
  weight: number
  max: number
  min: number
  maxHeight: number
  /** A short label set before the first name, such as "Local support". */
  lead?: string
  leading?: number
  /** Never omit a name: shrink as far as needed instead. */
  keepAll?: boolean
  /** Used when not even one name fits: "+4 support acts". */
  noun?: string
  /** The closing count when some names are left out; "+4 more" by default. */
  more?: (omitted: number) => string
  /**
   * MAINT-22 (22F): the first `strong` names are set in `strongWeight` (headliners leading an inline lineup) and are
   * never left out: when even they and a count do not fit at `min`, the whole line shrinks instead.
   */
  strong?: number
  strongWeight?: number
}

const flowGap = (size: number) => size * 0.9
const leadGap = (size: number) => size * 0.4

/**
 * Names into rows, in order and as many to a row as fit: the one packing of every picture. A name wider than the row
 * is given to `split`, which sets it on rows of its own; it is never cut. `gap` is the space after a name when another follows.
 */
export function packRows<Item, Placed extends { width: number }, Row>(items: readonly Item[], width: number, { place, gap, split, row, single = false }: {
  place: (item: Item) => Placed
  gap: (previous: Placed) => number
  split: (item: Placed) => Row[]
  row: (items: Placed[], used: number) => Row
  /** One name to a row. */
  single?: boolean
}): Row[] {
  const rows: Row[] = []
  let current: Placed[] = []
  let used = 0
  const close = () => {
    if (current.length) rows.push(row(current, used))
    current = []
    used = 0
  }
  for (const item of items) {
    const placed = place(item)
    if (placed.width > width) {
      close()
      rows.push(...split(placed))
      continue
    }
    const space = () => (current.length ? gap(current[current.length - 1]) : 0)
    if (current.length && (single || used + space() + placed.width > width)) close()
    used += space() + placed.width
    current.push(placed)
  }
  close()
  return rows
}

function arrange(pen: Pen, items: Omit<FlowItem, 'width'>[], width: number, size: number, weight: number, strongWeight = weight): Flow['rows'] {
  const measured = (item: Omit<FlowItem, 'width'>): FlowItem => {
    setType(pen, item.strong ? strongWeight : weight, size)
    return { ...item, width: widthOf(pen, item.text) }
  }
  return packRows(items, width, {
    place: measured,
    gap: (previous) => (previous.lead ? leadGap(size) : flowGap(size)),
    split: (item) => wrap(pen, item.text, width).lines.map((text) => {
      const line = measured({ ...item, text })
      return { items: [line], width: line.width }
    }),
    row: (placed, used) => ({ items: placed, width: used }),
  })
}

/** Names flowing in rows. Names that cannot fit are counted in a visible "+N more", never dropped silently. */
export function fitFlow(pen: Pen, names: string[], options: FlowOptions): Flow {
  const { width, weight, max, min, maxHeight, lead, leading = 1.35, keepAll = false, noun = 'more', more = (omitted: number) => `+${omitted} more` } = options
  const strong = Math.min(names.length, Math.max(0, options.strong ?? 0))
  const strongWeight = options.strongWeight ?? weight
  const label = lead ? [{ text: lead, lead: true }] : []
  const result = (rows: Flow['rows'], size: number, omitted = 0): Flow =>
    ({ rows, size, weight, strongWeight, lineHeight: size * leading, height: rows.length * size * leading, omitted })
  const at = (list: Omit<FlowItem, 'width'>[], size: number) => arrange(pen, list, width, size, weight, strongWeight)
  const items = (list: string[]) => list.map((text, i) => ({ text, ...(i < strong ? { strong: true } : {}) }))
  if (!names.length) return result([], min)

  const all = [...label, ...items(names)]
  const floor = keepAll ? 8 : min
  let rows: Flow['rows'] = []
  let size = Math.max(max, min)
  for (; size >= floor; size -= 2) {
    rows = at(all, size)
    if (rows.length * size * leading <= maxHeight) return result(rows, size)
  }
  if (keepAll) return result(rows, size + 2)

  const maxRows = Math.max(1, Math.floor(maxHeight / (min * leading)))
  for (let count = names.length - 1; count >= Math.max(1, strong); count--) {
    rows = at([...label, ...items(names.slice(0, count)), { text: more(names.length - count) }], min)
    if (rows.length <= maxRows) return result(rows, min, names.length - count)
  }
  if (strong) {
    // The strong names are never dropped: they and the count shrink together until they fit.
    const kept = [...label, ...items(names.slice(0, strong)), ...(strong < names.length ? [{ text: more(names.length - strong) }] : [])]
    for (size = min - 2; size > 8; size -= 2) {
      rows = at(kept, size)
      if (rows.length * size * leading <= maxHeight) break
    }
    return result(at(kept, Math.max(8, size)), Math.max(8, size), names.length - strong)
  }
  return result(at([{ text: `+${names.length} ${noun}` }], min), min, names.length)
}

/**
 * The optional line naming who is going or went (FT-0305): a label, then the names, then the count of everyone not named
 * ("+N more", or "N members" when nobody is named). Set at one fixed size and never left out, so a layout can reserve its exact height before it fits anything else.
 * An empty flow (no height) when there are no names.
 */
export function fitAttendees(pen: Pen, attendees: { label: string; names: string[]; more: number } | null, width: number, size: number): Flow {
  const rest = attendees ? unnamedCountLabel(attendees) : null
  const names = attendees ? [...attendees.names, ...(rest ? [rest] : [])] : []
  return fitFlow(pen, names, { width, weight: 400, max: size, min: size, lead: attendees?.label, keepAll: true, maxHeight: Infinity })
}

/** Draws a flow and returns its bottom edge. `x` is the left edge, or the centre when centred. */
export function drawFlow(pen: Pen, flow: Flow, x: number, top: number,
  colors: { text: string; dot: string; lead?: string; strong?: string }, align: Align = 'left') {
  if (!flow.rows.length) return top
  flow.rows.forEach((row, index) => {
    const baseline = top + index * flow.lineHeight + (flow.lineHeight - flow.size) / 2 + flow.size * 0.8
    let left = align === 'center' ? x - row.width / 2 : x
    row.items.forEach((item, i) => {
      if (i) {
        if (row.items[i - 1].lead) left += leadGap(flow.size)
        else {
          pen.ctx.fillStyle = colors.dot
          pen.ctx.beginPath()
          pen.ctx.arc(left + flowGap(flow.size) / 2, baseline - flow.size * 0.3, Math.max(3, flow.size * 0.085), 0, Math.PI * 2)
          pen.ctx.fill()
          left += flowGap(flow.size)
        }
      }
      setType(pen, item.strong ? flow.strongWeight : flow.weight, flow.size)
      write(pen, item.text, left, baseline, item.lead ? (colors.lead ?? colors.text) : item.strong ? (colors.strong ?? colors.text) : colors.text)
      left += item.width
    })
  })
  return top + flow.height
}

const words = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en-US').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)

function containsRun(haystack: string[], needle: string[]) {
  return needle.length > 0 && haystack.some((_, start) => needle.every((word, i) => haystack[start + i] === word))
}

/** Every name appears, as whole words, in the title. */
export function titleNamesAll(title: string, names: string[]): boolean {
  const inTitle = words(title)
  return names.length > 0 && names.every((name) => containsRun(inTitle, words(name)))
}

/** The title is only the names and the words that join them ("A", "A x B"). */
export function titleAddsNothing(title: string, names: string[]): boolean {
  if (!titleNamesAll(title, names)) return false
  const covered = new Set([...names.flatMap(words), 'and', 'x', 'with', 'vs', 'b2b', 'plus'])
  return words(title).every((word) => covered.has(word))
}

/** "Artist: Tour name" under a billing that already says "Artist" reads as "Tour name". */
export function titleRemainder(title: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`^${escaped}\\s*(?::|\\||\\s[–—-]\\s)\\s*(.+)$`, 'iu').exec(title)
  return match ? match[1].trim() : title
}
