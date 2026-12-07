// Recap artwork (MAINT-08.4), "Year in Numbers": an editorial spread. A colour block carries the year, the show count
// leads the figures, then the shape of the year, who was seen most and where. Export colours ignore the app theme.
import { drawBlock, drawFlow, fitFlow, setType, write, type Pen } from '../text'
import type { ArtworkFormat } from '../formats'
import { MONTH_NAMES } from '../../recap-stats'
import type { RecapArtworkInput } from './input'
import {
  bottomOf, brand, fit, measure, number, owner, PAD, plural, rect, SHORT_MONTHS, soFar, upper, widthOf, type Report,
} from './kit'

/** One edition per year, so a year always exports the same way. Every text pair is 4.5:1 or better. */
export const EDITIONS = [
  { id: 'vermilion', paper: '#f4f1ea', ink: '#161311', accent: '#bf2c0c', muted: '#57524a', onBand: '#ff9674' },
  { id: 'cobalt', paper: '#eef1f6', ink: '#0e1322', accent: '#1d3ccc', muted: '#4a5368', onBand: '#9fb2ff' },
  { id: 'night', paper: '#131312', ink: '#f3efe6', accent: '#ffb52e', muted: '#b4ada0', onBand: '#7a4200' },
] as const
export type Edition = (typeof EDITIONS)[number]
export const editionFor = (year: number): Edition => EDITIONS[year % EDITIONS.length]

/** Each size's own proportions. A story is set larger, not stretched. */
const SIZES = {
  square: {
    kicker: 32, year: 170, big: 124, side: 58, sideName: 30, gap: 14, chartMin: 140, chartMax: 200, month: 22, value: 22,
    rows: 4, rowMin: 44, rowMax: 52, first: 32, name: 28, count: 24, venue: 44, venueTie: 34, venueLines: 2, flow: 34,
  },
  portrait: {
    kicker: 34, year: 242, big: 166, side: 70, sideName: 32, gap: 20, chartMin: 170, chartMax: 300, month: 24, value: 24,
    rows: 5, rowMin: 46, rowMax: 62, first: 36, name: 32, count: 26, venue: 48, venueTie: 38, venueLines: 3, flow: 40,
  },
  story: {
    kicker: 38, year: 240, big: 160, side: 74, sideName: 36, gap: 24, chartMin: 220, chartMax: 380, month: 28, value: 30,
    rows: 6, rowMin: 54, rowMax: 76, first: 44, name: 38, count: 30, venue: 54, venueTie: 44, venueLines: 4, flow: 48,
  },
} as const
type Size = (typeof SIZES)[keyof typeof SIZES]

/** Below this a month chart says nothing, so the names get the space instead. */
const CHART_FROM = 3

interface Box { x: number; y: number; w: number; h: number }

const label = (pen: Pen, text: string, x: number, y: number, color: string, width: number) =>
  drawBlock(pen, fit(pen, upper(text), { width, weight: 900, max: 24, min: 24, tracking: 0.12 }), x, y, color)

/**
 * Tied venues side by side in the band's own number of lines. When names are so long that not even one would fit
 * beside the count of the rest, the band grows by a line at a time rather than print a count with no venue.
 */
function venueTieFlow(pen: Pen, names: string[], width: number, size: Size) {
  let lines: number = size.venueLines
  for (;;) {
    const flow = fitFlow(pen, names, {
      width, weight: 900, max: size.venueTie, min: 28, maxHeight: lines * 28 * 1.3 + 1, leading: 1.3,
      noun: 'venues', more: (omitted) => `+${number(omitted)} more ${plural(omitted, 'venue')}`,
    })
    if (flow.omitted < names.length || lines >= size.venueLines + 3) return flow
    lines++
  }
}

/**
 * The venue band across the foot. It runs to the edge, except on a story, where it ends just below its words so that
 * the space left for the platform's controls does not become a slab of colour.
 */
function venueBand(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition) {
  const size = SIZES[format.id]
  const story = format.id === 'story'
  const bottom = bottomOf(format)
  const venues = input.topVenues
  const count = venues[0]?.count ?? 0
  const once = count === 1
  const width = format.width - PAD * 2 - 240
  // A tie is listed by name, as many as the band holds, and the rest counted; a venue is never picked out of it.
  const several = venues.length > 1
  // "Most visited" says nothing when every venue was visited once.
  const heading = once ? (several ? 'One visit each' : 'Venue')
    : `Most visited  ·  ${number(count)} visits${several ? ' each' : ''}`
  const name = venues.length === 1
    ? fit(pen, upper(venues[0].name), { width, weight: 900, max: size.venue, min: 30, floor: 24, lines: 3, tracking: -0.01, leading: 1.02 })
    : null
  const tie = several ? venueTieFlow(pen, venues.map((venue) => venue.name), width, size) : null
  const kicker = venues.length ? fit(pen, upper(heading), { width, weight: 900, max: 24, min: 24, tracking: 0.08, lines: 2 }) : null
  const textHeight = kicker ? kicker.height + 8 + (name ?? tie!).height : 30
  const inner = story ? 34 : 24
  const top = bottom - textHeight - inner - 6
  const end = story ? bottom + 28 : format.height
  rect(pen, 0, top, format.width, end - top, way.ink)
  if (kicker) {
    const y = drawBlock(pen, kicker, PAD, top + inner, way.onBand)
    if (name) drawBlock(pen, name, PAD, y + 8, way.paper)
    else drawFlow(pen, tie!, PAD, y + 8, { text: way.paper, dot: way.onBand })
  }
  brand(pen, format.width - PAD, bottom - 6, way.paper)
  // A story closes the page with the masthead's colour at the very edge.
  if (story) rect(pen, 0, format.height - 40, format.width, 40, way.accent)
  return top
}

/** The accent block with whose year it is and the year itself. Returns its bottom edge. */
function masthead(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition) {
  const size = SIZES[format.id]
  const width = format.width - PAD * 2
  const kicker = fit(pen, upper(`${owner(input)} year in live music`), { width, weight: 900, max: size.kicker, min: 26, floor: 24, lines: 2, tracking: 0.08 })
  const period = input.complete ? null : fit(pen, upper(soFar(input)), { width, weight: 700, max: 24, min: 24, tracking: 0.1 })
  const natural = (width / measure(pen, String(input.year), 900, 100, -0.045)) * 100
  const yearSize = Math.floor(Math.min(natural, size.year))
  const year = fit(pen, String(input.year), { width: width + 8, weight: 900, max: yearSize, min: yearSize, tracking: -0.045, leading: 0.82 })
  const height = kicker.height + 18 + year.height + (period ? period.height + 14 : 0)
  const bottom = format.safeTop + height + 28
  rect(pen, 0, 0, format.width, bottom, way.accent)
  let y = drawBlock(pen, kicker, PAD, format.safeTop, way.paper)
  y = drawBlock(pen, year, PAD - 6, y + 18, way.paper)
  if (period) drawBlock(pen, period, PAD, y + 14, way.paper)
  return bottom
}

/** Shows first and largest; artists and venues beside it. Returns the bottom edge. */
function figures(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition, top: number) {
  const size = SIZES[format.id]
  const [shows, ...rest] = input.totals
  const width = format.width - PAD * 2
  const big = fit(pen, shows.value, { width: 470, weight: 900, max: size.big, min: 110, tracking: -0.05, leading: 0.86 })
  const bigLabel = fit(pen, upper(shows.label), { width: 440, weight: 900, max: 30, min: 24, tracking: 0.12 })
  const leftHeight = big.height + 8 + bigLabel.height
  const split = PAD + Math.max(widthOf(pen, big), widthOf(pen, bigLabel), 220) + 56
  const sideWidth = format.width - PAD - split
  const rows = rest.map((stat) => {
    const value = fit(pen, stat.value, { width: sideWidth * 0.5, weight: 900, max: size.side, min: 48, tracking: -0.03, leading: 0.92 })
    const valueWidth = widthOf(pen, value)
    const name = fit(pen, stat.label, { width: sideWidth - valueWidth - 18, weight: 700, max: size.sideName, min: 26, floor: 24, lines: 2 })
    const note = stat.note ? fit(pen, stat.note, { width: sideWidth, weight: 500, max: 24, min: 24, lines: 2 }) : null
    return { value, valueWidth, name, note, height: Math.max(value.height, name.height) + (note ? note.height + 4 : 0) }
  })
  const sideGap = format.id === 'square' ? 18 : 22
  const sideHeight = rows.reduce((sum, row) => sum + row.height + sideGap, -sideGap)
  const height = Math.max(leftHeight, sideHeight)
  let y = drawBlock(pen, big, PAD - 4, top + (height - leftHeight) / 2, way.ink)
  drawBlock(pen, bigLabel, PAD, y + 8, way.accent)
  if (rows.length) rect(pen, split - 30, top, 2, height, way.muted)
  y = top + (height - sideHeight) / 2
  for (const row of rows) {
    const line = Math.max(row.value.height, row.name.height)
    drawBlock(pen, row.value, split, y + (line - row.value.height), way.ink)
    drawBlock(pen, row.name, split + row.valueWidth + 18, y + (line - row.name.height), way.muted)
    if (row.note) drawBlock(pen, row.note, split, y + line + 4, way.muted)
    y += row.height + sideGap
  }
  const rule = top + height + size.gap
  rect(pen, PAD, rule, width, 4, way.ink)
  return rule + 4
}

/** Shows by month: one series, every busy month labelled with its count, the busiest in the accent. */
function monthChart(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition, box: Box) {
  const { ctx } = pen
  const { x, y, w, h } = box
  const size = SIZES[format.id]
  const peak = Math.max(1, ...input.monthly)
  // When many months share the peak there is no busiest month to point at.
  const marked = input.monthly.filter((count) => count === peak).length <= 3
  const gap = 16
  const bar = (w - gap * 11) / 12
  const labelRoom = size.month + 14
  const valueRoom = size.value + 12
  const baseline = y + h - labelRoom
  const tallest = h - labelRoom - valueRoom
  input.monthly.forEach((count, i) => {
    const left = x + i * (bar + gap)
    const reached = i < input.monthsCovered
    // The baseline stops at the current month: months still to come are not zero.
    if (reached) rect(pen, left, baseline, bar, 3, way.ink)
    else for (let dot = 0; dot < 3; dot++) rect(pen, left + (bar - 4) * (dot / 2), baseline, 4, 3, way.muted)
    if (count > 0) {
      // Scaled from at least three, so a year of single-show months does not read as a solid block.
      const height = Math.max(6, (count / Math.max(3, peak)) * tallest)
      const top = marked && count === peak
      ctx.fillStyle = top ? way.accent : way.ink
      ctx.beginPath()
      ctx.roundRect(left, baseline - height, bar, height, [4, 4, 0, 0])
      ctx.fill()
      setType(pen, 900, size.value)
      write(pen, number(count), left + bar / 2, baseline - height - 10, top ? way.accent : way.ink, 'center')
    }
    setType(pen, 700, size.month)
    write(pen, SHORT_MONTHS[i], left + bar / 2, baseline + size.month + 8, way.muted, 'center')
  })
}

const HEADING = 40
/** The line under the list that counts the rest of a group of equal counts. */
const REMAINDER = 38

type Lineup = RecapArtworkInput['lineup']

/** Artists left off a list of `rows` who were seen as often as the last one on it. */
export function unlistedAtSameCount(lineup: Lineup, rows: number): number {
  if (rows <= 0 || rows >= lineup.length) return 0
  const count = lineup[rows - 1].count
  let end = rows
  while (end < lineup.length && lineup[end].count === count) end++
  return end - rows
}

/**
 * How many artists to list one per row, in the shared order, in `space` pixels. A group of equal counts may be listed
 * in part (the rest is counted below it), except the first: when not everyone sharing first place has a row, the
 * answer is 0 and that group is set side by side instead.
 */
function listedRows(lineup: Lineup, maxRows: number, space: number, rowHeight: number): number {
  let rows = Math.min(maxRows, lineup.length)
  while (rows > 0 && rows * rowHeight + (unlistedAtSameCount(lineup, rows) ? REMAINDER : 0) > space) rows--
  const first = lineup.filter((artist) => artist.count === lineup[0]?.count).length
  return rows < first ? 0 : rows
}

/**
 * What the artist section will really list when the chart is at its smallest, and the height that takes at the
 * tightest row. The chart gets the rest: a tall chart never costs the list a row, and no height is held for rows that
 * a tie keeps empty.
 */
function listPlan(pen: Pen, lineup: Lineup, size: Size, room: number, width: number): { rows: number; height: number } {
  const rows = lineup.length && lineup[0].count > 1 ? listedRows(lineup, size.rows, room - HEADING - 4, size.rowMin) : 0
  // A name too long for one line needs a second, so its row is counted taller.
  const long = lineup.slice(0, rows).filter((artist) => measure(pen, artist.name, 700, 24) > width - size.count * 7).length
  const remainder = unlistedAtSameCount(lineup, rows) ? REMAINDER : 0
  if (rows) return { rows, height: HEADING + rows * size.rowMin + long * 14 + remainder + 4 }
  return { rows, height: lineup.length > 12 ? HEADING + size.rows * size.rowMin : HEADING + 160 }
}

/**
 * Most seen, in the Recap's order, one artist a row with the number of shows and no rank. A group of equal counts that
 * runs past the last row is counted under it. When even first place cannot all have rows, that group is set side by
 * side, so that no one in it reads as placed above another.
 */
function mostSeen(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition, box: Box, maxRows: number): Report {
  const { x, y, w, h } = box
  const size = SIZES[format.id]
  const lineup = input.lineup
  if (!lineup.length) return { artistsShown: 0, artistsOmitted: 0 }
  const space = h - HEADING - 2
  const top = lineup[0].count
  const shown = top > 1 ? listedRows(lineup, maxRows, space, size.rowMin) : 0
  // Repeat visits make a list with counts; a year of single sightings is a list of names.
  if (shown === 0) {
    const group = lineup.filter((artist) => artist.count === top)
    const title = top === 1 ? (lineup.length === 1 ? 'Seen live' : 'Seen live  ·  once each')
      : `Most seen  ·  ${number(top)} shows each`
    const head = label(pen, title, x, y, way.accent, w)
    const room = y + h - head - 14
    const flow = fitFlow(pen, group.map((artist) => artist.name), {
      width: w, weight: 900, max: group.length <= 4 ? size.flow + 16 : size.flow, min: 28, maxHeight: room, leading: 1.3,
      noun: 'artists', more: (omitted) => `+${number(omitted)} more ${plural(omitted, 'artist')}`,
    })
    drawFlow(pen, flow, x, head + 14, { text: way.ink, dot: way.accent })
    const printed = group.length - flow.omitted
    return { artistsShown: printed, artistsOmitted: lineup.length - printed }
  }

  const remainder = unlistedAtSameCount(lineup, shown)
  const foot = remainder ? REMAINDER : 0
  const long = lineup.slice(0, shown).filter((artist) => measure(pen, artist.name, 700, 24) > w - size.count * 7).length
  const rowHeight = Math.max(size.rowMin, Math.min(size.rowMax, Math.floor((space - foot - long * 14) / shown)))
  let at = label(pen, 'Most seen', x, y, way.accent, w) + 12
  const listed = lineup.slice(0, shown)
  listed.forEach((artist, index) => {
    const first = artist.count === top
    const count = `${number(artist.count)} ${plural(artist.count, 'show')}`
    const countWidth = measure(pen, count, 700, size.count)
    const nameWidth = w - countWidth - 28
    const weight = first ? 900 : 700
    let name = fit(pen, artist.name, { width: nameWidth, weight, max: first ? size.first : size.name, min: 24 })
    // A long name takes a second line in its row before anything is cut.
    if (name.truncated) {
      const two = fit(pen, artist.name, { width: nameWidth, weight, max: 24, min: 22, lines: 2, leading: 1.02 })
      if (at + two.height + 8 + (listed.length - index - 1) * rowHeight + foot <= y + h) name = two
    }
    // A two-line name makes its own row taller, so the rules never cross it.
    const row = Math.max(rowHeight, Math.ceil(name.height) + 8)
    rect(pen, x, at, w, 2, way.muted)
    const mid = at + 2 + (row - 2 - name.height) / 2
    drawBlock(pen, name, x, mid, way.ink)
    const baseline = mid + name.baselines[0]
    setType(pen, 700, size.count)
    write(pen, count, x + w - countWidth, baseline, first ? way.accent : way.muted)
    at += row
  })
  rect(pen, x, at, w, 2, way.muted)
  if (remainder) {
    const each = lineup[shown - 1].count
    const text = `+${number(remainder)} more ${plural(remainder, 'artist')} at ${number(each)} ${plural(each, 'show')}`
    drawBlock(pen, fit(pen, text, { width: w, weight: 700, max: 24, min: 24 }), x, at + 12, way.muted)
  }
  return { artistsShown: shown, artistsOmitted: lineup.length - shown }
}

/** A handful of artists, set large. Used only when there is too little for a chart. */
function seenLive(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, way: Edition, { x, y, w, h }: Box): Report {
  const top = label(pen, 'Seen live', x, y, way.accent, w) + 18
  const room = y + h - top
  const set = (max: number) => input.lineup.map((artist) => fit(pen, upper(artist.name), {
    width: w, weight: 900, max, min: 40, floor: 22, lines: 3, tracking: -0.02, leading: 0.98,
  }))
  const total = (blocks: ReturnType<typeof set>) => blocks.reduce((sum, block) => sum + block.height + 10, -10)
  let max = format.id === 'story' ? 220 : 160
  let blocks = set(max)
  while (total(blocks) > room && max > 40) blocks = set(max -= 6)
  let at = top
  for (const block of blocks) at = drawBlock(pen, block, x, at, way.ink) + 10
  return { artistsShown: input.lineup.length, artistsOmitted: 0 }
}

export function drawYearNumbers(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat): Report {
  const way = editionFor(input.year)
  const size = SIZES[format.id]
  rect(pen, 0, 0, format.width, format.height, way.paper)
  const bandTop = venueBand(pen, input, format, way)
  const headBottom = masthead(pen, input, format, way)
  const y = figures(pen, input, format, way, headBottom + size.gap)
  const width = format.width - PAD * 2
  const room = bandTop - y

  if (input.shows < CHART_FROM) {
    const months = input.monthly.flatMap((count, i) => (count ? [MONTH_NAMES[i]] : []))
    const when = label(pen, `In ${months.join(' and ')}`, PAD, y + size.gap + 6, way.muted, width)
    const box = { x: PAD, y: when + 28, w: width, h: bandTop - size.gap - when - 28 }
    return input.lineup.length > 0 && input.lineup.length <= 4 ? seenLive(pen, input, format, way, box) : mostSeen(pen, input, format, way, box, 4)
  }

  const heading = 32
  const foot = size.gap * 0.6
  const list = listPlan(pen, input.lineup, size, room - size.gap * 2 - foot - heading - size.chartMin, width)
  const free = room - size.gap * 2 - foot - heading - list.height
  const chartHeight = Math.max(size.chartMin, Math.min(size.chartMax, free))
  // Past the chart's own limit, spare height opens the rows first and then the two gaps.
  const spare = Math.max(0, free - chartHeight)
  const rows = Math.min(spare, list.rows * (size.rowMax - size.rowMin))
  const gap = size.gap + (spare - rows) / 2
  label(pen, 'Shows by month', PAD, y + gap, way.accent, width)
  monthChart(pen, input, format, way, { x: PAD, y: y + gap + heading, w: width, h: chartHeight })
  const listTop = y + gap + heading + chartHeight + gap
  return mostSeen(pen, input, format, way, { x: PAD, y: listTop, w: width, h: bandTop - foot - listTop }, size.rows)
}
