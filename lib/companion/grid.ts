import { sortSchedule, type ScheduleItem } from '@/lib/companion/schedule'

/*
 * The geometry of a festival day's stage grid (FT-0174). On a wide screen (layoutGrid) time runs left to right, every stage is a lane, and a set is as wide
 * as it is long. Pure, so the same timetable always lays out the same way. Sets that overlap on one stage (it happens when
 * a timetable is entered by hand) share a lane by stacking into rows instead of hiding one another. Nothing is invented:
 * a set with no published end is drawn one hour long, as the schedule rules already treat it.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const OPEN_ENDED_MINUTES = 60

export interface GridCell {
  item: ScheduleItem
  /** Pixels from the left edge of the time area. */
  left: number
  width: number
  /** Row inside its lane, from 0. */
  row: number
  /** The set has no published end. */
  openEnded: boolean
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
  lanes: GridLane[]
  /** Pixels from the left edge for an instant, or null when it is outside the axis. */
  at: (instant: number) => number | null
}

export const PX_PER_MINUTE = 2.4
export const MIN_CELL_WIDTH = 96

const endOf = (item: ScheduleItem) => (item.ends_at ? Date.parse(item.ends_at) : Date.parse(item.starts_at) + OPEN_ENDED_MINUTES * MINUTE)

/**
 * @param items  the day's sets and other entries (doors are not drawn in a lane: they are a moment, not a performance)
 * @param stages the lanes to draw, in order (null entries for no stage); sets of another stage are left out
 */
export function layoutGrid(items: readonly ScheduleItem[], stages: ReadonlyArray<string | null>, pxPerMinute = PX_PER_MINUTE): Grid {
  const timed = items.filter((item) => item.kind !== 'doors')
  const starts = timed.map((item) => Date.parse(item.starts_at))
  const ends = timed.map(endOf)
  const from = starts.length ? Math.floor(Math.min(...starts) / HOUR) * HOUR : 0
  const to = ends.length ? Math.ceil(Math.max(...ends) / HOUR) * HOUR : from
  const px = (instant: number) => ((instant - from) / MINUTE) * pxPerMinute
  const hours: number[] = []
  for (let hour = from; hour < to; hour += HOUR) hours.push(hour)

  const lanes: GridLane[] = stages.map((stage) => {
    const own = sortSchedule(timed.filter((item) => (item.stage ?? null) === stage))
    const rowEnds: number[] = []
    const cells = own.map((item): GridCell => {
      const start = px(Date.parse(item.starts_at))
      const width = Math.max(MIN_CELL_WIDTH, px(endOf(item)) - start)
      // The first row whose last cell has finished by this left edge; otherwise a new row.
      let row = rowEnds.findIndex((right) => right <= start)
      if (row === -1) row = rowEnds.length
      rowEnds[row] = start + width
      return { item, left: start, width, row, openEnded: !item.ends_at }
    })
    return { stage, rows: Math.max(1, rowEnds.length), cells }
  })

  const width = Math.max(px(to), lanes.reduce((widest, lane) => Math.max(widest, ...lane.cells.map((cell) => cell.left + cell.width)), 0))
  return { from, to, width, hours, lanes, at: (instant) => (instant < from || instant > to ? null : px(instant)) }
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
  lanes: TallLane[]
  /** Pixels from the top edge for an instant, or null when it is outside the axis. */
  at: (instant: number) => number | null
}

/** Time running down the page (a phone): one stage per column, a set as tall as it is long. */
export const TALL_PX_PER_MINUTE = 1.6
/** Tall enough for a name on two lines, the time and the plan mark. */
export const MIN_CELL_HEIGHT = 102


/**
 * @param items  the day's sets and other entries (doors are not drawn in a column: they are a moment, not a performance)
 * @param stages the stage columns to draw, in order (null entries for no stage); sets of another stage are left out
 */
export function layoutTallGrid(items: readonly ScheduleItem[], stages: ReadonlyArray<string | null>, pxPerMinute = TALL_PX_PER_MINUTE): TallGrid {
  const timed = items.filter((item) => item.kind !== 'doors')
  const starts = timed.map((item) => Date.parse(item.starts_at))
  const ends = timed.map(endOf)
  const from = starts.length ? Math.floor(Math.min(...starts) / HOUR) * HOUR : 0
  const to = ends.length ? Math.ceil(Math.max(...ends) / HOUR) * HOUR : from
  const px = (instant: number) => ((instant - from) / MINUTE) * pxPerMinute
  const hours: number[] = []
  for (let hour = from; hour < to; hour += HOUR) hours.push(hour)

  const lanes: TallLane[] = stages.map((stage) => {
    const own = sortSchedule(timed.filter((item) => (item.stage ?? null) === stage))
    const columnEnds: number[] = []
    const cells = own.map((item): TallCell => {
      const top = px(Date.parse(item.starts_at))
      const height = Math.max(MIN_CELL_HEIGHT, px(endOf(item)) - top)
      // The first column whose last cell has finished by this top edge; otherwise a new column.
      let column = columnEnds.findIndex((bottom) => bottom <= top)
      if (column === -1) column = columnEnds.length
      columnEnds[column] = top + height
      return { item, top, height, column, openEnded: !item.ends_at }
    })
    return { stage, columns: Math.max(1, columnEnds.length), cells }
  })

  const height = Math.max(px(to), lanes.reduce((tallest, lane) => Math.max(tallest, ...lane.cells.map((cell) => cell.top + cell.height)), 0))
  return { from, to, height, hours, lanes, at: (instant) => (instant < from || instant > to ? null : px(instant)) }
}
