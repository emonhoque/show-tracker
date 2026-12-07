// Recap artwork (MAINT-08.4), "My Festival Lineup": the member's year billed as a festival. Billing is attendance
// frequency and nothing else. Artists seen equally often share a tier, a size and a colour, and names are omitted only
// from the bottom of the bill, always counted.
import { drawBlock, fitBlock, setType, wrap, write, type Block, type Pen } from '../text'
import type { ArtworkFormat } from '../formats'
import type { ArtworkArtist, RecapArtworkInput } from './input'
import {
  bottomOf, brand, fit, measure, number, owner, PAD, rect, soFar, upper, widthOf, type Report,
} from './kit'

/** One colorway per year. `hi` fills the masthead; every text pair is 4.5:1 or better. */
export const FESTIVAL_WAYS = [
  { id: 'plum', ground: '#2a0b3a', hi: '#ffb21c', lo: '#fff4e6', alt: '#ff8fb6', on: '#2a0b3a' },
  { id: 'lagoon', ground: '#05313a', hi: '#4af0c4', lo: '#f1fffb', alt: '#ffd166', on: '#05313a' },
  { id: 'cream', ground: '#f5ead3', hi: '#b5220b', lo: '#1a140f', alt: '#1740b8', on: '#fff6e6' },
  { id: 'midnight', ground: '#0f1133', hi: '#cbff3f', lo: '#ffffff', alt: '#9db2ff', on: '#0f1133' },
] as const
export type FestivalWay = (typeof FESTIVAL_WAYS)[number]
export const festivalFor = (year: number): FestivalWay => FESTIVAL_WAYS[year % FESTIVAL_WAYS.length]

/**
 * Each size's own type. `max` and `min` are the five billing tiers, top first; the last `min` is the smallest a name
 * is ever set, and neighbouring minimums stay at least 4 px apart so that it holds. `spread` is the most extra air
 * a short bill puts between two tiers.
 */
const TYPE = {
  square: { max: [180, 68, 50, 40, 32], min: [52, 42, 36, 32, 28], headline: 96, head: 22, divider: 38, leading: 1.36, spread: 24, who: 30, year: 108, edge: 12 },
  portrait: { max: [224, 90, 66, 48, 38], min: [60, 46, 40, 34, 30], headline: 124, head: 24, divider: 44, leading: 1.4, spread: 40, who: 34, year: 128, edge: 18 },
  story: { max: [290, 124, 84, 60, 44], min: [72, 48, 40, 34, 30], headline: 132, head: 26, divider: 50, leading: 1.5, spread: 72, who: 38, year: 144, edge: 20 },
} as const
type Type = (typeof TYPE)[keyof typeof TYPE]

const STACK_UP_TO = 4
const STACK_GAP = 14
const FOOTNOTE = 58
const SHORT_BILL = 12

export interface Tier { artists: ArtworkArtist[]; high: number; low: number }

/**
 * One tier for each number of times seen, up to `limit` tiers. A longer run of counts is gathered by joining
 * neighbours below the top, smallest first. One count is never split, and the top tier is exactly the most-seen
 * count, so nobody shares top billing with someone seen less.
 */
export function billingTiers(lineup: readonly ArtworkArtist[], limit = 5): Tier[] {
  const groups: ArtworkArtist[][] = []
  for (const artist of lineup) {
    const last = groups.at(-1)
    if (last && last[0].count === artist.count) last.push(artist)
    else groups.push([artist])
  }
  while (groups.length > Math.max(2, limit)) {
    let at = 1
    for (let i = 2; i < groups.length - 1; i++) {
      if (groups[i].length + groups[i + 1].length <= groups[at].length + groups[at + 1].length) at = i
    }
    groups.splice(at, 2, [...groups[at], ...groups[at + 1]])
  }
  return groups.map((artists) => ({ artists, high: artists[0].count, low: artists[artists.length - 1].count }))
}

export function timesLabel(high: number, low: number, tiers: number): string {
  if (high === 1) return tiers === 1 ? 'Once each' : 'Seen once'
  if (high === low) return high === 2 ? 'Seen twice' : `Seen ${number(high)} times`
  return `Seen ${number(low)} to ${number(high)} times`
}

interface Row { names: string[]; widths: number[]; used: number }
interface TierSet { blocks: Block[]; rows: Row[]; weight: number; size: number; line: number; height: number; shown: number }

const separation = (size: number) => size * 0.95

const rowOf = (names: string[], widths: number[], size: number): Row =>
  ({ names, widths, used: widths.reduce((sum, width) => sum + width, 0) + separation(size) * (names.length - 1) })

/** Names in order, as many to a row as fit. A name wider than the column takes rows of its own and is never cut. */
function rowsOf(pen: Pen, names: readonly string[], weight: number, size: number, width: number, widthsOf: Widths): Row[] {
  setType(pen, weight, size)
  const measured = (name: string) => {
    const key = `${weight} ${size} ${name}`
    return widthsOf.get(key) ?? widthsOf.set(key, pen.ctx.measureText(name).width).get(key)!
  }
  const rows: Row[] = []
  let current: string[] = []
  let widths: number[] = []
  let used = 0
  const close = () => {
    if (current.length) rows.push(rowOf(current, widths, size))
    current = []
    widths = []
    used = 0
  }
  for (const name of names) {
    const own = measured(name)
    if (own > width) {
      close()
      for (const line of wrap(pen, name, width).lines) rows.push(rowOf([line], [pen.ctx.measureText(line).width], size))
      continue
    }
    if (current.length && used + separation(size) + own > width) close()
    used += (current.length ? separation(size) : 0) + own
    current.push(name)
    widths.push(own)
  }
  close()
  return rows
}

/** The same names in the same number of rows, with the row lengths evened out as on a printed bill. */
function balance(rows: Row[], size: number, width: number): Row[] {
  if (rows.length < 2) return rows
  const names = rows.flatMap((row) => row.names)
  const widths = rows.flatMap((row) => row.widths)
  const n = names.length
  // cost[r][i]: the least unevenness with names from i on set in r rows.
  const cost = Array.from({ length: rows.length + 1 }, () => new Array<number>(n + 1).fill(Infinity))
  const next = Array.from({ length: rows.length + 1 }, () => new Array<number>(n + 1).fill(-1))
  cost[0][n] = 0
  for (let r = 1; r <= rows.length; r++) {
    for (let i = n - 1; i >= 0; i--) {
      let used = -separation(size)
      for (let j = i; j < n; j++) {
        used += widths[j] + separation(size)
        if (used > width && j > i) break
        const value = (width - used) ** 2 + cost[r - 1][j + 1]
        if (value < cost[r][i]) { cost[r][i] = value; next[r][i] = j + 1 }
      }
    }
  }
  // A name wrapped over several rows cannot be rearranged.
  if (!Number.isFinite(cost[rows.length][0])) return rows
  const result: Row[] = []
  for (let r = rows.length, i = 0; r > 0; r--) {
    const end = next[r][i]
    result.push(rowOf(names.slice(i, end), widths.slice(i, end), size))
    i = end
  }
  return result
}

/** The largest size at which each stacked name sets well. Searched once per render. */
type Largest = Map<string, number>
type Widths = Map<string, number>

const stacked = (name: string, max: number, min: number) => ({
  width: 0, weight: 900, max, min, floor: Math.min(28, min), maxLines: name.length > 30 ? 5 : name.length > 14 ? 2 : 1,
  leading: 0.94, tracking: -0.025, balance: false,
})

interface Billing { pen: Pen; format: ArtworkFormat; type: Type; width: number; largest: Largest; widths: Widths }

/**
 * A tier at a given size. A few headliners, and on a story a few second-billed names, are stacked one to a line;
 * everything else is set in rows. `maxHeight` keeps as many names from the top as fit.
 */
function setTier(billing: Billing, artists: readonly ArtworkArtist[], tier: number, size: number, maxHeight = Infinity): TierSet {
  const { pen, format, type, width, largest } = billing
  const names = artists.map((artist) => upper(artist.name))
  const weight = tier < 3 ? 900 : 700
  const stack = names.length <= STACK_UP_TO && (tier === 0 || (tier === 1 && format.id === 'story'))
  if (stack) {
    const best = (name: string) => {
      const known = largest.get(name)
      if (known) return known
      const word = Math.max(...name.split(' ').map((part) => measure(pen, part, 900, 100, -0.025)))
      const from = Math.max(type.min[0], Math.min(Math.round(type.max[0] * 1.1), Math.floor(width / word * 50) * 2))
      const found = fitBlock(pen, name, { ...stacked(name, from, type.min[0]), width }).size
      largest.set(name, found)
      return found
    }
    // Each name takes the size the longest allows, so equals look equal.
    const shared = Math.min(size, ...names.map(best))
    // A name too long to stack at this tier's own size is set in rows instead, so its tier is not shrunk.
    if (shared >= Math.min(size, type.min[tier])) {
      const blocks = names.map((name) => fitBlock(pen, name, { ...stacked(name, shared, shared), width }))
      const height = blocks.reduce((sum, block) => sum + block.height + STACK_GAP, -STACK_GAP)
      if (height <= maxHeight) return { blocks, rows: [], weight, size: shared, line: 0, height, shown: names.length }
    }
  }
  const line = size * (tier < 2 ? 1.18 : type.leading)
  const at = (count: number) => rowsOf(pen, names.slice(0, count), weight, size, width, billing.widths)
  let rows = at(names.length)
  let shown = names.length
  if (rows.length * line > maxHeight) {
    let low = 0
    let high = names.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (at(middle).length * line <= maxHeight) low = middle
      else high = middle - 1
    }
    shown = low
    rows = low ? at(low) : []
  }
  return { blocks: [], rows, weight, size, line, height: rows.length * line, shown }
}

/** Sizes for `count` tiers at a point between each tier's smallest (0) and largest (1). */
function sizesAt(type: Type, scale: number, count: number): number[] {
  const sizes: number[] = []
  for (let t = 0; t < count; t++) {
    const wanted = Math.round((type.min[t] + (type.max[t] - type.min[t]) * scale) / 2) * 2
    // Strictly smaller than the tier above, so billing can always be read from size.
    sizes.push(t ? Math.min(wanted, sizes[t - 1] - 4) : wanted)
  }
  return sizes
}

interface Plan { tiers: Tier[]; sets: TierSet[]; shown: number; omitted: ArtworkArtist[]; height: number }

/** Always smaller than the tier actually set above it. */
const below = (size: number, above?: TierSet) => (above ? Math.min(size, above.size - 4) : size)

function plan(billing: Billing, lineup: readonly ArtworkArtist[], room: number): Plan {
  const { type } = billing
  // Every tier carries its heading.
  const height = (sets: TierSet[]) => sets.reduce((sum, set) => sum + set.height + type.divider, 0)
  const choices = [5, 4, 3, 2].map((limit) => billingTiers(lineup, limit))
    .filter((tiers, i, all) => !i || tiers.length !== all[i - 1].length)

  /** Everyone, with the top tier never below `floor`; null when that does not fit. */
  const whole = (tiers: Tier[], floor: number): Plan | null => {
    const at = (step: number): Plan | null => {
      const sizes = sizesAt(type, step / 25, tiers.length)
      sizes[0] = Math.max(sizes[0], floor)
      // A single tier of many names may go down to the smallest billing size.
      if (tiers.length === 1) sizes[0] = Math.max(floor, Math.round((type.min[4] + (type.max[0] - type.min[4]) * (step / 25)) / 2) * 2)
      const sets: TierSet[] = []
      tiers.forEach((tier, t) => sets.push(setTier(billing, tier.artists, t, below(sizes[t], sets[t - 1]))))
      return height(sets) <= room ? { tiers, sets, shown: lineup.length, omitted: [], height: height(sets) } : null
    }
    let best = at(0)
    if (!best) return null
    for (let low = 1, high = 25; low <= high;) {
      const middle = Math.ceil((low + high) / 2)
      const fitted = at(middle)
      if (fitted) { best = fitted; low = middle + 1 }
      else high = middle - 1
    }
    return best
  }
  /** Fills from the top and stops at the first tier that has to be cut. */
  const cut = (tiers: Tier[], floor: number, scale: number): Plan => {
    // The upper tiers keep some presence; the lowest is set at its smallest to hold as many names as it can.
    const sizes = sizesAt(type, scale, tiers.length)
    if (tiers.length > 1) sizes[tiers.length - 1] = Math.min(type.min[4], sizes[tiers.length - 2] - 4)
    else sizes[0] = type.min[4]
    sizes[0] = Math.max(sizes[0], floor)
    const sets: TierSet[] = []
    let shown = 0
    for (let t = 0; t < tiers.length; t++) {
      const left = room - FOOTNOTE - height(sets) - type.divider
      const set = setTier(billing, tiers[t].artists, t, below(sizes[t], sets[t - 1]), Math.max(0, left))
      if (!set.shown || set.height > left) break
      sets.push(set)
      shown += set.shown
      if (set.shown < tiers[t].artists.length) break
    }
    return { tiers, sets, shown, omitted: lineup.slice(shown), height: height(sets) + FOOTNOTE }
  }

  /** One tier per count with the sizes packed close, down to the smallest a name is ever set. */
  const close = (tiers: Tier[]): Plan | null => {
    const sets: TierSet[] = []
    tiers.forEach((tier, t) => {
      const size = type.min[4] + 4 * (tiers.length - 1 - t)
      sets.push(setTier(billing, tier.artists, t, below(t ? size : Math.max(size, type.min[1]), sets[t - 1])))
    })
    return height(sets) <= room ? { tiers, sets, shown: lineup.length, omitted: [], height: height(sets) } : null
  }

  // A few headliners stay large: the foot of a long bill is counted off before the top of it shrinks.
  const floor = lineup.length > 20 && choices[0].length > 1 && choices[0][0].artists.length <= STACK_UP_TO ? type.headline : 0
  for (const tiers of choices) {
    // A short bill is not a crowded one: very long names close up its sizes before any counts are gathered.
    const all = whole(tiers, floor) ?? (tiers === choices[0] && lineup.length <= SHORT_BILL ? close(tiers) : null)
    if (all) return all
  }
  // Too many names for the page: the bill is filled from the top and the rest counted. The most distinct tiers
  // that reach at least four headings win, at the largest upper type that costs few names.
  for (const tiers of choices) {
    const options = [0.3, 0.15, 0].map((scale) => cut(tiers, floor, scale)).filter((option) => option.sets.length >= Math.min(4, tiers.length))
    const most = Math.max(0, ...options.map((option) => option.shown))
    const chosen = options.find((option) => option.shown >= most * 0.85)
    if (chosen) return chosen
  }
  const last = choices[choices.length - 1]
  return whole(last, 0) ?? cut(last, 0, 0)
}

export const omittedLabel = (count: number) => `+${number(count)} more ${count === 1 ? 'artist' : 'artists'}`

/** A rule on each side of a short label: the festival poster's day heading, here a frequency. */
function divider(pen: Pen, type: Type, text: string, centre: number, top: number, width: number, way: FestivalWay) {
  const block = fit(pen, upper(text), { width: width - 160, weight: 900, max: type.head, min: type.head, tracking: 0.16 })
  const textWidth = measure(pen, block.lines[0], 900, block.size, 0.16)
  const mid = top + type.divider / 2
  const side = (width - textWidth) / 2 - 24
  rect(pen, centre - width / 2, mid - 1, side, 3, way.alt)
  rect(pen, centre + width / 2 - side, mid - 1, side, 3, way.alt)
  drawBlock(pen, block, centre, mid - block.height / 2, way.alt, 'center')
}

/** A compact title block, so the bill itself gets the page. */
function masthead(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: FestivalWay) {
  const type = TYPE[format.id]
  const width = format.width - PAD * 2
  const centre = format.width / 2
  const who = fit(pen, upper(`${owner(input)} lineup`), { width, weight: 900, max: type.who, min: 28, floor: 24, lines: 2, tracking: 0.12 })
  const year = fit(pen, String(input.year), { width, weight: 900, max: type.year, min: 90, tracking: -0.035, leading: 0.82 })
  const period = input.complete ? null : fit(pen, upper(soFar(input)), { width, weight: 700, max: 24, min: 24, tracking: 0.1 })
  const bottom = format.safeTop + who.height + 8 + year.height + (period ? period.height + 10 : 0) + 20
  rect(pen, 0, 0, format.width, bottom, way.hi)
  let y = drawBlock(pen, who, centre, format.safeTop, way.on, 'center')
  y = drawBlock(pen, year, centre, y + 8, way.on, 'center')
  if (period) drawBlock(pen, period, centre, y + 10, way.on, 'center')
  return bottom
}

/** Totals under a rule, then the brand. One line each, except on a story, which has the height for two. */
function footer(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: FestivalWay) {
  const stats = input.totals
  const width = format.width - PAD * 2
  const column = width / stats.length
  const story = format.id === 'story'
  // Side by side, a long word ("BILLED NAMES") can need more than an equal share. Then each column is as wide as
  // its own figure and word, with the spare width shared out.
  const words = story ? [] : stats.map((stat) => measure(pen, upper(stat.label), 900, 24, 0.1))
  let columns = stats.map(() => column)
  const crowded = words.some((word) => word > column * 0.62)
  if (crowded) {
    const natural = stats.map((stat, i) => measure(pen, stat.value, 900, 48, -0.03) + 12 + words[i])
    const spare = (width - natural.reduce((sum, one) => sum + one, 0)) / stats.length
    columns = natural.map((one) => one + spare)
  }
  const blocks = stats.map((stat, i) => {
    const label = fit(pen, upper(stat.label), { width: story ? column - 24 : crowded ? words[i] + 1 : column * 0.62, weight: 900, max: 24, min: 24, tracking: 0.1 })
    const labelWidth = widthOf(pen, label)
    const value = fit(pen, stat.value, { width: story ? column - 24 : columns[i] - labelWidth - (crowded ? 12 : 36), weight: 900, max: story ? 76 : 48, min: 34, tracking: -0.03, leading: 1 })
    const note = stat.note ? fit(pen, stat.note, { width: columns[i] - 20, weight: 700, max: 24, min: 22, lines: 2, leading: 1.15 }) : null
    return { value, valueWidth: widthOf(pen, value), label, labelWidth, note }
  })
  const main = Math.max(...blocks.map((b) => (story ? b.value.height + 4 + b.label.height : b.value.height)))
  const height = main + Math.max(0, ...blocks.map((b) => (b.note ? b.note.height + 6 : 0)))
  const bottom = bottomOf(format)
  const top = bottom - 30 - 14 - height - 24
  rect(pen, PAD, top, width, 6, way.hi)
  let edge = PAD
  blocks.forEach((block, i) => {
    const x = edge + columns[i] / 2
    const y = top + 22
    if (story) {
      const below = drawBlock(pen, block.value, x, y, way.lo, 'center')
      drawBlock(pen, block.label, x, below + 4, way.hi, 'center')
    } else {
      // The figure and its word on one baseline.
      const left = x - (block.valueWidth + 12 + block.labelWidth) / 2
      const baseline = y + block.value.baselines[0]
      drawBlock(pen, block.value, left, y, way.lo)
      drawBlock(pen, block.label, left + block.valueWidth + 12, baseline - block.label.baselines[0], way.hi)
    }
    if (block.note) drawBlock(pen, block.note, x, y + main + 6, way.lo, 'center')
    if (i) rect(pen, edge - 1, y, 2, height, way.hi)
    edge += columns[i]
  })
  brand(pen, format.width / 2, bottom - 6, way.lo, 'center')
  // A story closes with the title block's colour at the very edge.
  if (story) rect(pen, 0, format.height - 40, format.width, 40, way.hi)
  return top
}

export function drawFestivalLineup(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat): Report {
  const way = festivalFor(input.year)
  const { ctx } = pen
  const type = TYPE[format.id]
  const width = format.width - PAD * 2
  const centre = format.width / 2
  rect(pen, 0, 0, format.width, format.height, way.ground)
  const footTop = footer(pen, input, format, way)
  const headBottom = masthead(pen, input, format, way)
  const top = headBottom + type.edge
  const room = footTop - type.edge - top

  const billing: Billing = { pen, format, type, width, largest: new Map(), widths: new Map() }
  const { tiers, sets, shown, omitted, height } = plan(billing, input.lineup, room)
  // A short bill is aired out between its tiers rather than left bunched at one end.
  const air = sets.length > 1 ? Math.min(type.spread, Math.max(0, room - height) / sets.length) : 0
  let y = top + Math.max(0, (room - height - air * Math.max(0, sets.length - 1)) / 2)
  const colors = [way.lo, way.hi, way.lo, way.hi, way.lo]
  sets.forEach((set, t) => {
    const tier = tiers[t]
    if (t) y += air
    // The label covers the whole tier, including any of its names counted below.
    divider(pen, type, timesLabel(tier.high, tier.low, tiers.length), centre, y, width, way)
    y += type.divider
    // One colour per tier: a change of colour inside a tier would suggest a difference that is not there.
    const color = colors[t]
    for (const block of set.blocks) y = drawBlock(pen, block, centre, y, color, 'center') + STACK_GAP
    if (set.blocks.length) y -= STACK_GAP
    for (const row of balance(set.rows, set.size, width)) {
      const baseline = y + (set.line - set.size) / 2 + set.size * 0.8
      let x = centre - row.used / 2
      setType(pen, set.weight, set.size)
      row.names.forEach((name, i) => {
        if (i) {
          ctx.fillStyle = way.alt
          ctx.beginPath()
          ctx.arc(x + separation(set.size) / 2, baseline - set.size * 0.34, Math.max(3.5, set.size * 0.1), 0, Math.PI * 2)
          ctx.fill()
          x += separation(set.size)
        }
        write(pen, name, x, baseline, color)
        x += row.widths[i]
      })
      y += set.line
    }
  })
  if (omitted.length) {
    const text = fit(pen, omittedLabel(omitted.length), { width, weight: 700, max: 28, min: 24 })
    drawBlock(pen, text, centre, y + 18, way.alt, 'center')
  }
  if (!input.lineup.length) {
    setType(pen, 700, 30)
    write(pen, 'No artists recorded', centre, top + room / 2, way.lo, 'center')
  }
  return {
    artistsShown: shown,
    artistsOmitted: omitted.length,
    tiers: sets.map((set, t) => ({ high: tiers[t].high, low: tiers[t].low, size: set.size, shown: set.shown })),
  }
}
