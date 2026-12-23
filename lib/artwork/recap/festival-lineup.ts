// Recap artwork (MAINT-08.4, MAINT-14, FT-0373), "My Festival Lineup": billed as a festival in the period's Recap palette (colors.ts).
// Three bands that never overlap in size: headliners, support, local support, each artist in the highest billing they had in the
// period. Inside a band the number of times seen makes the steps. Popularity only orders names inside a step; it never sizes one.
import type { LineupPosition } from '@/lib/entities'
import { drawBlock, setType, wrap, write, type Pen } from '../text'
import type { ArtworkFormat } from '../formats'
import type { LineupColors } from './colors'
import type { BilledArtist, RecapArtworkInput } from './input'
import {
  bottomOf, brand, fit, measure, number, owner, PAD, periodLine, rankLine, rect, soFar, upper, widthOf, type Report,
} from './kit'

/** The page around the bill. `spread` is the most extra air a short bill puts between two bands. */
const TYPE = {
  square: { head: 22, divider: 38, spread: 34, who: 30, year: 108, edge: 12 },
  portrait: { head: 24, divider: 44, spread: 56, who: 34, year: 128, edge: 18 },
  story: { head: 26, divider: 50, spread: 100, who: 38, year: 144, edge: 20 },
} as const
type Type = (typeof TYPE)[keyof typeof TYPE]

const HEADINGS: Record<LineupPosition, string> = { Headliner: 'Headliners', Support: 'Support', Local: 'Local support' }
const BANDS = ['Headliner', 'Support', 'Local'] as const

/** [smallest, largest] size of each band. A band's smallest is always larger than the next band's largest. `lead` is for a crowded page. */
const SIZES = {
  square: { Headliner: [42, 190], Support: [32, 40], Local: [28, 30], lead: 92 },
  portrait: { Headliner: [44, 230], Support: [34, 42], Local: [28, 32], lead: 112 },
  story: { Headliner: [48, 280], Support: [36, 46], Local: [30, 34], lead: 140 },
} as const
const SET = {
  Headliner: { weight: 900, leading: 1.09, rise: (size: number, tight: boolean) => size * (tight ? 1.125 : 1.25) },
  Support: { weight: 700, leading: 1.25, rise: (size: number) => size + 4 },
  Local: { weight: 500, leading: 1.28, rise: (size: number) => size + 2 },
} as const
/** The most seen headliners stand one to a line when they are this few. */
const STACK = 3
/** Space between two steps of one band. */
const STEP_GAP = 4

type Limits = Record<LineupPosition, number>
/** Everyone on the page: the ways to try, in order. First with every step of attendance, then with fewer. */
const WAYS: ReadonlyArray<{ limits: Limits; stacked?: boolean; tight?: boolean }> = [
  { limits: { Headliner: 4, Support: 3, Local: 2 }, stacked: true },
  { limits: { Headliner: 4, Support: 3, Local: 2 } },
  { limits: { Headliner: 4, Support: 3, Local: 2 }, tight: true },
  { limits: { Headliner: 4, Support: 2, Local: 1 }, tight: true },
  { limits: { Headliner: 3, Support: 2, Local: 2 }, stacked: true },
  { limits: { Headliner: 3, Support: 2, Local: 1 }, tight: true },
  { limits: { Headliner: 3, Support: 2, Local: 1 } },
  { limits: { Headliner: 2, Support: 2, Local: 1 } },
  { limits: { Headliner: 2, Support: 1, Local: 1 } },
]

/** On a bill of more names than this, "×N" is kept for the most seen of each band, so the marks do not fill the page. */
const DENSE = 40
const DENSE_MARKS = 8

/** The least number of times seen that is printed beside a name in this band. A count is marked for everyone who has it or for no one. */
export function markedFrom(artists: readonly BilledArtist[], dense: boolean): number {
  if (!dense) return 2
  let from = Infinity
  artists.forEach((artist, i) => {
    if (artist.count > 1 && i < DENSE_MARKS && artist.count !== artists[DENSE_MARKS]?.count) from = artist.count
  })
  return from
}

/** One step for each number of times seen; past `limit` the least seen are gathered first. */
export function stepsOf(artists: readonly BilledArtist[], limit: number): BilledArtist[][] {
  const steps: BilledArtist[][] = []
  for (const artist of artists) {
    const last = steps.at(-1)
    if (last && last[0].count === artist.count) last.push(artist)
    else steps.push([artist])
  }
  while (steps.length > limit) {
    const least = steps.pop()!
    steps[steps.length - 1] = [...steps[steps.length - 1], ...least]
  }
  return steps
}

/** The size of step `i` of `n` (0 is the most seen) at a point `scale` between the tightest page (0) and the roomiest (1). */
function stepSize(band: LineupPosition, [low, high]: readonly [number, number], i: number, n: number, scale: number, tight: boolean): number {
  let least = low
  for (let k = n - 1; k > i; k--) least = SET[band].rise(least, tight)
  // Only the most seen headliners grow to poster size; the steps under them open up far less.
  const most = band === 'Headliner' ? (i ? least * 1.5 : high) : high - i * 4
  return Math.round(Math.min(high, least + Math.max(0, most - least) * scale) / 2) * 2
}

interface Label { text: string; count: string; rest?: boolean }
interface Name extends Label { width: number }
interface Row { names: Name[]; used: number; fixed?: boolean }
interface StepSet {
  band: LineupPosition
  first: boolean
  size: number
  line: number
  rows: Row[]
  height: number
  high: number
  low: number
  shown: number
  omitted: number
}

const separation = (size: number) => size * 0.86
const trackingAt = (size: number) => (size > 70 ? -0.025 : 0)
/** "×N": small, raised and in the page's quiet colour, so the name is read first. */
const markSize = (size: number) => Math.max(22, Math.min(44, Math.round(size * 0.3)))
const markGap = (size: number) => Math.max(4, size * 0.07)

interface Bill { pen: Pen; format: ArtworkFormat; width: number; marked: Limits; widths: Map<string, number> }

/** A width scales with its size, so each text is measured once per weight, at 100 px, however many sizes are tried. */
function across({ pen, widths }: Bill, text: string, weight: number, size: number): number {
  const tracking = trackingAt(size)
  const key = `${weight} ${tracking} ${text}`
  let at100 = widths.get(key)
  if (at100 === undefined) widths.set(key, at100 = measure(pen, text, weight, 100, tracking))
  return at100 * size / 100
}
const markRoom = (bill: Bill, count: string, size: number) =>
  (count ? across(bill, count, 500, markSize(size)) + markGap(size) : 0)

const rowOf = (names: Name[], size: number): Row =>
  ({ names, used: names.reduce((sum, name) => sum + name.width, 0) + separation(size) * (names.length - 1) })

/** Names in order, as many to a row as fit, or one to a row. A name wider than the page takes rows of its own and is never cut. */
function rowsOf(bill: Bill, names: readonly Label[], weight: number, size: number, single: boolean): Row[] {
  const rows: Row[] = []
  let current: Name[] = []
  let used = 0
  const close = () => {
    if (current.length) rows.push(rowOf(current, size))
    current = []
    used = 0
  }
  for (const { text, count, rest } of names) {
    const mark = markRoom(bill, count, size)
    const width = across(bill, text, weight, size) + mark
    if (width > bill.width) {
      close()
      setType(bill.pen, weight, size, trackingAt(size))
      const { lines } = wrap(bill.pen, text, bill.width - mark)
      lines.forEach((line, i) => {
        const last = i === lines.length - 1
        rows.push({ ...rowOf([{ text: line, count: last ? count : '', width: across(bill, line, weight, size) + (last ? mark : 0) }], size), fixed: true })
      })
      continue
    }
    if (current.length && (single || used + separation(size) + width > bill.width)) close()
    used += (current.length ? separation(size) : 0) + width
    current.push({ text, count, rest, width })
  }
  close()
  return rows
}

/** The same names in the same number of rows, with the row lengths evened out as on a printed bill. */
function balance(rows: Row[], size: number, width: number): Row[] {
  // The lines of a name set over several rows stay where they are, and nothing joins them.
  const at = rows.findIndex((row) => row.fixed)
  if (at >= 0) return [...balance(rows.slice(0, at), size, width), rows[at], ...balance(rows.slice(at + 1), size, width)]
  if (rows.length < 2) return rows
  const names = rows.flatMap((row) => row.names)
  const n = names.length
  // cost[r][i]: the least unevenness with names from i on set in r rows.
  const cost = Array.from({ length: rows.length + 1 }, () => new Array<number>(n + 1).fill(Infinity))
  const next = Array.from({ length: rows.length + 1 }, () => new Array<number>(n + 1).fill(-1))
  cost[0][n] = 0
  for (let r = 1; r <= rows.length; r++) {
    for (let i = n - 1; i >= 0; i--) {
      let used = -separation(size)
      for (let j = i; j < n; j++) {
        used += names[j].width + separation(size)
        if (used > width) break
        const value = (width - used) ** 2 + cost[r - 1][j + 1]
        if (value < cost[r][i]) { cost[r][i] = value; next[r][i] = j + 1 }
      }
    }
  }
  const result: Row[] = []
  for (let r = rows.length, i = 0; r > 0; r--) {
    const end = next[r][i]
    result.push(rowOf(names.slice(i, end), size))
    i = end
  }
  return result
}

/** The largest number from `low` to `high` that passes, when `low` does and larger ones pass until they stop. */
function largest(low: number, high: number, passes: (value: number) => boolean): number {
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (passes(middle)) low = middle
    else high = middle - 1
  }
  return low
}

/** One step at one size. `maxHeight` keeps as many names from the top as fit and closes with the count of the rest. */
function setStep(bill: Bill, artists: readonly BilledArtist[], band: LineupPosition, size: number, first: boolean, { single = false, maxHeight = Infinity } = {}): StepSet {
  const { weight, leading } = SET[band]
  const line = size * leading
  const names: Label[] = artists.map((artist) => ({ text: upper(artist.name), count: artist.count >= bill.marked[band] ? `×${number(artist.count)}` : '' }))
  const make = (keep: number) => rowsOf(bill, keep === names.length ? names : [...names.slice(0, keep), { text: moreLabel(names.length - keep), count: '', rest: true }], weight, size, single)
  let shown = names.length
  let rows = make(shown)
  if (rows.length * line > maxHeight) {
    const most = Math.floor(maxHeight / line)
    shown = largest(0, names.length - 1, (keep) => make(keep).length <= most)
    rows = most > 0 ? make(shown) : []
  }
  return { band, first, size, line, rows, height: rows.length * line, high: artists[0].count, low: artists.at(-1)!.count, shown, omitted: names.length - shown }
}

export const moreLabel = (count: number) => `+${number(count)} more`

function plan(bill: Bill, artists: readonly BilledArtist[], room: number): StepSet[] {
  const { format, width } = bill
  const sizes = SIZES[format.id]
  const bands = BANDS.map((band) => ({ band, artists: artists.filter((artist) => artist.billing === band) })).filter((entry) => entry.artists.length)

  const compose = (scale: number, { limits, stacked = false, tight = false }: (typeof WAYS)[number]): StepSet[] => {
    const sets: StepSet[] = []
    for (const { band, artists: billed } of bands) {
      const [smallest] = sizes[band]
      const steps = stepsOf(billed, limits[band])
      steps.forEach((step, i) => {
        let size = stepSize(band, sizes[band], i, steps.length, scale, tight)
        const single = stacked && band === 'Headliner' && i === 0 && step.length <= STACK
        if (single) {
          // Equals stay equal and no word is split. Two or three names keep to one line each, so that a wrapped name is not read as two
          // acts; only a name too long for that breaks between its words.
          const free = width - (step[0].count >= bill.marked.Headliner ? across(bill, `×${number(step[0].count)}`, 500, 44) + 20 : 0)
          const fits = (parts: string[]) => Math.floor(free / Math.max(...parts.map((part) => across(bill, part, 900, 100))) * 50) * 2
          const names = step.map((artist) => upper(artist.name))
          const whole = names.length > 1 ? fits(names) : 0
          size = Math.max(smallest, Math.min(size, whole >= sizes.lead * 0.6 ? whole : fits(names.flatMap((name) => name.split(' ')))))
        } else if (band === 'Headliner') size = Math.min(size, Math.round(sizes.lead * (i ? 0.4 : 0.5)) * 2)
        // Clearly smaller than the step above it, whatever that was set at.
        if (i) size = Math.max(smallest, Math.min(size, Math.round(sets.at(-1)!.size / (band === 'Headliner' ? (tight ? 1.1 : 1.2) : 1.04) / 2) * 2))
        sets.push(setStep(bill, step, band, size, i === 0, { single }))
      })
    }
    return sets
  }
  for (const way of WAYS) {
    const at = (point: number) => compose((point / 20) ** 1.4, way)
    const fitting = (point: number) => heightOf(at(point), format) <= room
    if (fitting(0)) return at(largest(0, 20, fitting))
  }

  // Too many for the page. The most seen headliners stay large, every band keeps its place, and each counts its own rest.
  const small = (band: LineupPosition) => sizes[band][0]
  const row = (band: LineupPosition) => small(band) * SET[band].leading
  const free = room - bands.reduce((sum, { band }) => sum + headOf(band, format) + STEP_GAP, 0)
  const need = { Headliner: 0, Support: 0, Local: 0 }
  for (const { band, artists: billed } of bands) need[band] = setStep(bill, billed, band, small(band), true).height
  const local = Math.min(need.Local, Math.max(row('Local') * 2, free * 0.14))
  const support = Math.min(need.Support, Math.max(row('Support') * 3, free * 0.36))
  const sets: StepSet[] = []
  let left = free
  const add = (set: StepSet) => {
    sets.push(set)
    left -= set.height + (set.first ? 0 : STEP_GAP)
  }
  for (const { band, artists: billed } of bands) {
    const steps = stepsOf(billed, 2)
    let rest = billed
    if (band === 'Headliner') {
      // Headliners are the last to be left out: they may take room from support, down to its three rows.
      const least = Math.min(need.Support, row('Support') * 3)
      const allowed = Math.max(free - local - support, Math.min(free * 0.62, free - local - least, need.Headliner * 1.3))
      if (steps.length > 1 && steps[0].length <= STACK) {
        const after = setStep(bill, steps[1], band, small(band), false).height + STEP_GAP
        const words = steps[0].flatMap((artist) => upper(artist.name).split(' '))
        const tries: StepSet[] = []
        for (let size: number = sizes.lead; size >= small(band) * 1.25; size -= 4) {
          if (words.some((word) => across(bill, word, 900, size) > width - 60)) continue
          for (const single of [true, false]) tries.push(setStep(bill, steps[0], band, size, true, { single }))
        }
        // The largest that still leaves room for every other headliner; when none does, the largest that fits at all.
        const lead = tries.find((set) => set.height <= allowed * 0.5 && set.height + after <= allowed) ?? tries.find((set) => set.height <= allowed * 0.45)
        if (lead) { add(lead); rest = steps[1] }
      }
      add(setStep(bill, rest, band, small(band), rest === billed, { maxHeight: allowed - (free - left) }))
    } else {
      if (band === 'Support' && steps.length > 1 && steps[0].length <= STACK) {
        const lead = setStep(bill, steps[0], band, sizes[band][1], true)
        if (lead.height + row(band) * 2 <= left - local) { add(lead); rest = steps[1] }
      }
      add(setStep(bill, rest, band, small(band), rest === billed, { maxHeight: band === 'Support' ? left - local : left }))
    }
  }
  return sets
}

/** Headliners need no heading: they head the page. */
const headOf = (band: LineupPosition, format: ArtworkFormat) => (band === 'Headliner' ? 0 : TYPE[format.id].divider)
const heightOf = (sets: readonly StepSet[], format: ArtworkFormat) =>
  sets.reduce((sum, set) => sum + set.height + (set.first ? headOf(set.band, format) : STEP_GAP), 0)

/** A rule on each side of a short label: the festival poster's day heading, here a billing. */
function divider(pen: Pen, type: Type, text: string, centre: number, top: number, width: number, way: LineupColors) {
  const block = fit(pen, upper(text), { width: width - 160, weight: 900, max: type.head, min: type.head, tracking: 0.16 })
  const textWidth = measure(pen, block.lines[0], 900, block.size, 0.16)
  const mid = top + type.divider / 2
  const side = (width - textWidth) / 2 - 24
  rect(pen, centre - width / 2, mid - 1, side, 3, way.alt)
  rect(pen, centre + width / 2 - side, mid - 1, side, 3, way.alt)
  drawBlock(pen, block, centre, mid - block.height / 2, way.alt, 'center')
}

/** A compact title block, so the bill itself gets the page. */
function masthead(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: LineupColors) {
  const type = TYPE[format.id]
  const width = format.width - PAD * 2
  const centre = format.width / 2
  const allTime = input.year === 'all'
  const who = fit(pen, upper(`${owner(input)} lineup`), { width, weight: 900, max: type.who, min: 28, floor: 24, lines: 2, tracking: 0.12 })
  const year = fit(pen, allTime ? 'ALL TIME' : String(input.year), { width, weight: 900, max: type.year, min: 90, tracking: -0.035, leading: 0.82 })
  const periodText = allTime ? periodLine(input) : input.complete ? '' : soFar(input)
  const period = periodText ? fit(pen, upper(periodText), { width, weight: 700, max: 24, min: 24, tracking: 0.1 }) : null
  const rankText = rankLine(input)
  const rank = rankText ? fit(pen, upper(rankText), { width, weight: 700, max: 24, min: 24, tracking: 0.1, lines: 2 }) : null
  const bottom = format.safeTop + who.height + 8 + year.height + (period ? period.height + 10 : 0) + (rank ? rank.height + 10 : 0) + 20
  rect(pen, 0, 0, format.width, bottom, way.hi)
  let y = drawBlock(pen, who, centre, format.safeTop, way.on, 'center')
  y = drawBlock(pen, year, centre, y + 8, way.on, 'center')
  if (period) y = drawBlock(pen, period, centre, y + 10, way.on, 'center')
  if (rank) drawBlock(pen, rank, centre, y + 10, way.on, 'center')
  return bottom
}

/** Totals under a rule, then the brand. One line each, except on a story, which has the height for two. */
function footer(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: LineupColors) {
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

export function drawFestivalLineup(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: LineupColors): Report {
  const { ctx } = pen
  const type = TYPE[format.id]
  const width = format.width - PAD * 2
  const centre = format.width / 2
  rect(pen, 0, 0, format.width, format.height, way.ground)
  const footTop = footer(pen, input, format, way)
  const headBottom = masthead(pen, input, format, way)
  const top = headBottom + type.edge
  const room = footTop - type.edge - top

  const artists = input.festivalBill
  const marks = (band: LineupPosition) => markedFrom(artists.filter((artist) => artist.billing === band), artists.length > DENSE)
  const bill: Bill = { pen, format, width, marked: { Headliner: marks('Headliner'), Support: marks('Support'), Local: marks('Local') }, widths: new Map() }
  const sets = plan(bill, artists, room)
  // A short bill is aired out between its bands rather than left bunched at one end.
  const spare = Math.max(0, room - heightOf(sets, format))
  const breaks = sets.filter((set, i) => i && set.first).length
  const air = Math.min(type.spread, spare / (breaks + 1))
  let y = top + (spare - air * breaks) / 2
  const colors = { Headliner: way.lo, Support: way.hi, Local: way.alt }
  sets.forEach((set, index) => {
    if (index) y += set.first ? air : STEP_GAP
    if (set.first && headOf(set.band, format)) {
      divider(pen, type, HEADINGS[set.band], centre, y, width, way)
      y += type.divider
    }
    const { size } = set
    for (const row of balance(set.rows, size, width)) {
      const baseline = y + (set.line - size) / 2 + size * 0.83
      let x = centre - row.used / 2
      row.names.forEach((name, i) => {
        if (i) {
          ctx.fillStyle = way.alt
          ctx.beginPath()
          ctx.arc(x + separation(size) / 2, baseline - size * 0.34, Math.max(3.5, size * 0.085), 0, Math.PI * 2)
          ctx.fill()
          x += separation(size)
        }
        setType(pen, SET[set.band].weight, size, trackingAt(size))
        write(pen, name.text, x, baseline, name.rest ? way.alt : colors[set.band])
        if (name.count) {
          const small = markSize(size)
          setType(pen, 500, small)
          write(pen, name.count, x + name.width - across(bill, name.count, 500, small), baseline - (size - small) * 0.72, way.alt)
        }
        x += name.width
      })
      y += set.line
    }
  })
  if (!artists.length) {
    setType(pen, 700, 30)
    write(pen, 'No artists recorded', centre, top + room / 2, way.lo, 'center')
  }
  const shown = sets.reduce((sum, set) => sum + set.shown, 0)
  return {
    artistsShown: shown,
    artistsOmitted: artists.length - shown,
    tiers: sets.map(({ band, high, low, size, shown: printed }) => ({ band, high, low, size, shown: printed })),
  }
}
