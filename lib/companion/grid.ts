import { performanceEnd, sortSchedule, type ScheduleItem } from '@/lib/companion/schedule'

/*
 * The geometry of a festival day's stage grid (FT-0174). On a wide screen (layoutGrid) time runs left to right, every stage is a lane, and a set is as wide
 * as it is long. Pure, so the same timetable always lays out the same way. Sets that overlap on one stage (it happens when
 * a timetable is entered by hand) share a lane by stacking into rows instead of hiding one another. Nothing is invented:
 * a set with no published end is drawn one hour long, as the schedule rules already treat it.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export interface GridCell {
  item: ScheduleItem
  /** Pixels from the left edge of the time area. */
  left: number
  width: number
  /** Row inside its lane, from 0. */
  row: number
  /** The set has no published end. */
  openEnded: boolean
  /** Narrower than the standard minimum cell width (a short set squeezed before another): uses a compact tile layout. */
  short: boolean
}

export interface GridLane {
  /** The stage name; null for a timetable that names no stage. */
  stage: string | null
  rows: number
  cells: GridCell[]
}

export interface Grid {
  /** The first and last whole hour on the axis, as instants (ms). */
  from: number
  to: number
  width: number
  hours: number[]
  /** The shortened stretches, and what they take of the width together. */
  gaps: GridGap[]
  gapPixels: number
  lanes: GridLane[]
  /** Pixels from the left edge for an instant, or null when it is outside the axis. */
  at: (instant: number) => number | null
}

/** The database takes entries from 24 hours before a show to 36 after it, each up to 24 hours long: no day has more whole hours than this. */
const MAX_HOURS = 24 + 36 + 24
/** The whole hours of the axis. Entries left behind on another date (the show was moved) stretch the axis, but not without end. */
function hoursBetween(from: number, to: number): number[] {
  return Array.from({ length: Math.min(MAX_HOURS + 1, Math.max(0, Math.ceil((to - from) / HOUR))) }, (_, index) => from + index * HOUR)
}

export const PX_PER_MINUTE = 2.4
export const MIN_CELL_WIDTH = 96
/** Minimum width for a short set immediately followed by another set on the wide grid so its name and time never clip. */
export const MIN_SQUEEZED_WIDTH = 94

// ---- Long empty stretches (V2.3.2) ----------------------------------------------------------------------------------------------

/** A stretch in which nothing at all is on is drawn short from this length on. */
export const GAP_MINUTES = 60
/** What a shortened stretch takes, whatever its length: room for the words that say how long it is. */
const GAP_WIDTH = 76
const GAP_HEIGHT = 40

export interface IdleTime { from: number; to: number }
/** A shortened stretch as it is drawn: where its band starts and how much of the axis the band takes. */
export interface GridGap extends IdleTime { at: number; size: number }

/**
 * The stretches of a day in which nothing is on: on no stage, and no other entry either (fireworks, a raffle). Doors are a moment, and
 * they end a stretch too. Read from the whole day, so choosing one stage or the own plan never hides that others play meanwhile.
 */
export function idleTimes(items: readonly ScheduleItem[], minutes = GAP_MINUTES): IdleTime[] {
  const timed = items.filter((item) => item.kind !== 'doors')
  const spans = items.map((item) => {
    const start = Date.parse(item.starts_at)
    return { start, end: item.kind === 'doors' ? start : performanceEnd(timed, item) }
  }).sort((a, b) => a.start - b.start)
  const idle: IdleTime[] = []
  let busyUntil = spans[0]?.end ?? 0
  for (const span of spans) {
    if (span.start - busyUntil >= minutes * MINUTE) idle.push({ from: busyUntil, to: span.start })
    busyUntil = Math.max(busyUntil, span.end)
  }
  return idle
}

/**
 * Intervals whose following set on the same stage starts too soon for `minSize` at `pxPerMinute`, so the time axis gives them
 * enough room to stay readable without overlapping the next set or splitting back-to-back sets across tracks.
 */
function squeezedSpans(
  timed: readonly ScheduleItem[],
  stages: ReadonlyArray<string | null>,
  pxPerMinute: number,
  minSize: number,
): Array<{ from: number; to: number; minPx: number }> {
  const spans: Array<{ from: number; to: number; minPx: number }> = []
  const endOf = (item: ScheduleItem) => performanceEnd(timed, item)
  for (const stage of stages) {
    const own = sortSchedule(timed.filter((item) => (item.stage ?? null) === stage))
    const trackEnds: number[] = []
    const times = own.map((item) => ({ start: Date.parse(item.starts_at), end: endOf(item) }))
    const tracks = times.map(({ start, end }) => {
      let track = trackEnds.findIndex((trackEnd) => trackEnd <= start)
      if (track === -1) track = trackEnds.length
      trackEnds[track] = end
      return track
    })
    for (let i = 0; i < times.length; i++) {
      const next = times.findIndex((_, at) => at > i && tracks[at] === tracks[i])
      if (next === -1) continue
      const spanEnd = Math.min(times[i].end, times[next].start)
      if (spanEnd <= times[i].start) continue
      if (((times[next].start - times[i].start) / MINUTE) * pxPerMinute < minSize) {
        spans.push({ from: times[i].start, to: spanEnd, minPx: minSize })
      }
    }
  }
  return spans
}

/**
 * The axis of either grid: pixels for an instant. Outside shortened stretches and squeezed short sets every minute takes the same
 * room, so sets keep their proportions; inside one the time still runs evenly, so the clock line passes through it. A short set
 * drawn larger than it lasts keeps its room: the band starts after it. A stretch the band would not make shorter stays as it is.
 */
function timeAxis(
  timed: readonly ScheduleItem[],
  from: number,
  to: number,
  pxPerMinute: number,
  minSize: number,
  bandSize: number,
  idle: readonly IdleTime[],
  expansions: ReadonlyArray<{ from: number; to: number; minPx: number }> = [],
) {
  const of = (span: number) => (span / MINUTE) * pxPerMinute
  const inBoundsGaps = idle.filter((gap) => gap.from >= from && gap.to <= to)
  const clippedExpansions = expansions
    .map((e) => ({ from: Math.max(from, e.from), to: Math.min(to, e.to), minPx: e.minPx }))
    .filter((e) => e.to > e.from)
    .sort((a, b) => (a.to - a.from) - (b.to - b.from))

  const points = [...new Set([
    from,
    to,
    ...inBoundsGaps.flatMap((g) => [g.from, g.to]),
    ...clippedExpansions.flatMap((e) => [e.from, e.to]),
  ])].sort((a, b) => a - b)

  const segments = points.slice(0, -1).map((a, idx) => {
    const b = points[idx + 1]
    const isGap = inBoundsGaps.some((g) => a >= g.from && b <= g.to)
    return { from: a, to: b, isGap, px: of(b - a) }
  })

  for (const exp of clippedExpansions) {
    const covered = segments.filter((seg) => !seg.isGap && seg.from >= exp.from && seg.to <= exp.to)
    const cur = covered.reduce((sum, seg) => sum + seg.px, 0)
    if (cur > 0 && cur < exp.minPx) {
      const factor = exp.minPx / cur
      for (const seg of covered) seg.px *= factor
    }
  }

  const pxAtPoint = (target: number) => {
    let at = 0
    for (const seg of segments) {
      if (target <= seg.from) break
      if (target < seg.to) return at + ((target - seg.from) / (seg.to - seg.from)) * seg.px
      at += seg.px
    }
    return at
  }

  const keptGaps: Array<{ from: number; to: number; overhang: number; whole: number }> = []
  for (const gap of inBoundsGaps) {
    const gapStartPx = pxAtPoint(gap.from)
    const overhang = Math.max(0, ...timed.filter((item) => Date.parse(item.starts_at) < gap.from).map((item) => minSize - (gapStartPx - pxAtPoint(Date.parse(item.starts_at)))))
    const whole = overhang + bandSize
    if (whole < of(gap.to - gap.from)) {
      keptGaps.push({ ...gap, overhang, whole })
      for (const seg of segments) {
        if (seg.from >= gap.from && seg.to <= gap.to) {
          seg.px = (whole * (seg.to - seg.from)) / (gap.to - gap.from)
        }
      }
    }
  }

  const px = (instant: number) => {
    if (instant <= from) return 0
    let at = 0
    for (const seg of segments) {
      if (instant < seg.to) return at + ((instant - seg.from) / (seg.to - seg.from)) * seg.px
      at += seg.px
    }
    return at
  }
  return {
    px,
    gaps: keptGaps.map((gap): GridGap => ({ from: gap.from, to: gap.to, at: px(gap.from) + gap.overhang, size: bandSize })),
    gapPixels: keptGaps.reduce((sum, gap) => sum + gap.whole, 0),
    /** The whole hours to name: one inside a shortened stretch would stand where no hour is. */
    isNamed: (hour: number) => !keptGaps.some((gap) => hour > gap.from && hour < gap.to),
  }
}

/**
 * Packs one stage's sets along the time axis. A track (a row on a wide screen, a side-by-side column on a phone) is shared by sets
 * that do not truly overlap in time; two sets that run into each other take two tracks. A set shorter than `minSize` is drawn
 * larger so its name stays readable, but only into free space: it never grows past the start of the next set on its track, so back-to-back
 * sets are never pushed apart or sideways just because one is short.
 */
function pack(spans: ReadonlyArray<{ start: number; end: number }>, minSize: number): Array<{ track: number; size: number }> {
  const trackEnds: number[] = []
  const tracks = spans.map(({ start, end }) => {
    let track = trackEnds.findIndex((trackEnd) => trackEnd <= start)
    if (track === -1) track = trackEnds.length
    trackEnds[track] = end
    return track
  })
  return spans.map((span, index) => {
    const actual = span.end - span.start
    let size = Math.max(minSize, actual)
    const next = spans.findIndex((other, at) => at > index && tracks[at] === tracks[index])
    if (next !== -1) size = Math.min(size, Math.max(actual, spans[next].start - span.start))
    return { track: tracks[index], size }
  })
}

/**
 * @param items  the day's sets and other entries (doors are not drawn in a lane: they are a moment, not a performance)
 * @param stages the lanes to draw, in order (null entries for no stage); sets of another stage are left out
 * @param idle   the stretches to draw short (idleTimes of the whole day); none draws every hour in full
 */
export function layoutGrid(items: readonly ScheduleItem[], stages: ReadonlyArray<string | null>, pxPerMinute = PX_PER_MINUTE, idle: readonly IdleTime[] = []): Grid {
  const timed = items.filter((item) => item.kind !== 'doors')
  // A set with no published end runs to the next set on its stage (an hour when it is the last), as the live board does.
  const endOf = (item: ScheduleItem) => performanceEnd(timed, item)
  const starts = timed.map((item) => Date.parse(item.starts_at))
  const ends = timed.map(endOf)
  const from = starts.length ? Math.floor(Math.min(...starts) / HOUR) * HOUR : 0
  const to = ends.length ? Math.ceil(Math.max(...ends) / HOUR) * HOUR : from
  const expansions = squeezedSpans(timed, stages, pxPerMinute, MIN_SQUEEZED_WIDTH)
  const { px, gaps, gapPixels, isNamed } = timeAxis(timed, from, to, pxPerMinute, MIN_CELL_WIDTH, GAP_WIDTH, idle, expansions)
  const hours = hoursBetween(from, to).filter(isNamed)

  const lanes: GridLane[] = stages.map((stage) => {
    const own = sortSchedule(timed.filter((item) => (item.stage ?? null) === stage))
    const placed = pack(own.map((item) => ({ start: px(Date.parse(item.starts_at)), end: px(endOf(item)) })), MIN_CELL_WIDTH)
    const cells = own.map((item, index): GridCell => ({
      item,
      left: px(Date.parse(item.starts_at)),
      width: placed[index].size,
      row: placed[index].track,
      openEnded: !item.ends_at,
      short: placed[index].size < MIN_CELL_WIDTH,
    }))
    return { stage, rows: Math.max(1, ...placed.map((cell) => cell.track + 1)), cells }
  })

  const width = Math.max(px(to), lanes.reduce((widest, lane) => Math.max(widest, ...lane.cells.map((cell) => cell.left + cell.width)), 0))
  return { from, to, width, hours, gaps, gapPixels, lanes, at: (instant) => (instant < from || instant > to ? null : px(instant)) }
}

// ---- A phone: time runs down the page, like the concert timetable (V2.1.3) ------------------------------------------------

export interface TallCell {
  item: ScheduleItem
  /** Pixels from the top edge of the time area. */
  top: number
  height: number
  /** Side-by-side position inside its stage column, from 0 (more than one only for sets that overlap on one stage). */
  column: number
  /** The set has no published end. */
  openEnded: boolean
  /** Too short for the plan and who-is-going row: the tile shows its name and time only. */
  short: boolean
}

export interface TallLane {
  /** The stage name; null for a timetable that names no stage. */
  stage: string | null
  /** How many sets run side by side at the most. */
  columns: number
  cells: TallCell[]
}

export interface TallGrid {
  /** The first and last whole hour on the axis, as instants (ms). */
  from: number
  to: number
  height: number
  hours: number[]
  gaps: GridGap[]
  gapPixels: number
  lanes: TallLane[]
  /** Pixels from the top edge for an instant, or null when it is outside the axis. */
  at: (instant: number) => number | null
}

/** Time running down the page (a phone): one stage per column, a set as tall as it is long. */
export const TALL_PX_PER_MINUTE = 1.8
/** Tall enough for a name on two lines, the time and who is going. */
export const MIN_CELL_HEIGHT = 84
/** Minimum height for a short set immediately followed by another set on the phone grid so its name and time stay readable without overflowing. */
export const MIN_SQUEEZED_HEIGHT = 56
/** A set squeezed below this (a short set with another right after it) shows its name and time only. */
export const SHORT_CELL_HEIGHT = 76
/** The stage line of a tile, and what stands around it: the paddings, the time, a line of the name and the row of people and marks. */
const STAGE_LINE = 17
const TILE_FRAME = 18
const TIME_LINE = 18
const NAME_LINE = 15
const HEAD_MIN = 22
const FOOT_LINE = 22

/** Whether a set this tall has room to name its stage under the time, for a name on `nameLines` lines and with or without its last row. */
export const stageFits = (height: number, nameLines: number, foot: boolean) =>
  height >= TILE_FRAME + Math.max(HEAD_MIN, nameLines * NAME_LINE) + TIME_LINE + STAGE_LINE + (foot ? FOOT_LINE : 0)


/**
 * @param items  the day's sets and other entries (doors are not drawn in a column: they are a moment, not a performance)
 * @param stages the stage columns to draw, in order (null entries for no stage); sets of another stage are left out
 */
export function layoutTallGrid(items: readonly ScheduleItem[], stages: ReadonlyArray<string | null>, pxPerMinute = TALL_PX_PER_MINUTE, idle: readonly IdleTime[] = []): TallGrid {
  const timed = items.filter((item) => item.kind !== 'doors')
  const endOf = (item: ScheduleItem) => performanceEnd(timed, item)
  const starts = timed.map((item) => Date.parse(item.starts_at))
  const ends = timed.map(endOf)
  const from = starts.length ? Math.floor(Math.min(...starts) / HOUR) * HOUR : 0
  const to = ends.length ? Math.ceil(Math.max(...ends) / HOUR) * HOUR : from
  const expansions = squeezedSpans(timed, stages, pxPerMinute, MIN_SQUEEZED_HEIGHT)
  const { px, gaps, gapPixels, isNamed } = timeAxis(timed, from, to, pxPerMinute, MIN_CELL_HEIGHT, GAP_HEIGHT, idle, expansions)
  const hours = hoursBetween(from, to).filter(isNamed)

  const lanes: TallLane[] = stages.map((stage) => {
    const own = sortSchedule(timed.filter((item) => (item.stage ?? null) === stage))
    const placed = pack(own.map((item) => ({ start: px(Date.parse(item.starts_at)), end: px(endOf(item)) })), MIN_CELL_HEIGHT)
    const cells = own.map((item, index): TallCell => ({
      item, top: px(Date.parse(item.starts_at)), height: placed[index].size, column: placed[index].track, openEnded: !item.ends_at, short: placed[index].size < SHORT_CELL_HEIGHT,
    }))
    return { stage, columns: Math.max(1, ...placed.map((cell) => cell.track + 1)), cells }
  })

  const height = Math.max(px(to), lanes.reduce((tallest, lane) => Math.max(tallest, ...lane.cells.map((cell) => cell.top + cell.height)), 0))
  return { from, to, height, hours, gaps, gapPixels, lanes, at: (instant) => (instant < from || instant > to ? null : px(instant)) }
}
