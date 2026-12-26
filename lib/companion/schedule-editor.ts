import { editorDays, endAfter, fromEditorTime, toEditorTime, type LineupEntry, type ScheduleItem, type ScheduleKind } from '@/lib/companion/schedule'

/*
 * What the timetable editor works out for the member (V2.1.3, FT-0330), so they only type times: the day of an entry from its
 * clock time, how long it runs, the start the previous entry's end suggests, and which entries overlap. Pure rules; the form is
 * components/companion/ScheduleEditorDialog.tsx. Times are exact to the minute: nothing here rounds, snaps or offers fixed
 * lengths, because a set can run 1:45 to 2:31.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const time = (value: string) => new Date(value).getTime()
/** The venue's zone, always passed (null when it has none); see clockOf. */
type Zone = string | null | undefined

/** An entry listed more than this long gets a "check the end time" note (a mistyped AM or PM). */
export const LONG_ENTRY_MINUTES = 6 * 60
/** Doors are suggested this long before the show starts. */
export const DOORS_LEAD_MINUTES = 60

export interface EditorRow {
  key: string
  id?: string
  kind: ScheduleKind
  entryId: string
  label: string
  stage: string
  day: string
  start: string
  end: string
  /** The day follows the start time until the member chooses one themselves. */
  dayAuto: boolean
}

/**
 * The day an entry at this clock time is on when nothing says otherwise: the first of the editor's three days (the day before the
 * show, its day, the next day) that is not more than 8 hours before the show starts. For an 8:00 PM show, 7:00 PM and 11:30 PM are
 * the show day and 12:30 AM or 2:31 AM is the next morning; for a 1:00 PM festival day, 12:00 PM gates are the same day.
 */
export function dayForClock(showStart: string, clock: string, zone: Zone): string | null {
  for (const day of editorDays(showStart, zone)) {
    const at = fromEditorTime(day, clock, zone)
    if (at && time(at) >= time(showStart) - 8 * HOUR) return day
  }
  return null
}

/** The start and end instants of a row, or null where they are not (yet) valid. An end at or before the start is the next day. */
export function rowInstants(row: Pick<EditorRow, 'day' | 'start' | 'end'>, zone: Zone): { start: string | null; end: string | null } {
  const start = fromEditorTime(row.day, row.start, zone)
  const end = start && row.end ? endAfter(start, row.day, row.end, zone) : null
  return { start, end }
}

/** Whole minutes between a row's start and end, or null without both. */
export function rowMinutes(row: Pick<EditorRow, 'day' | 'start' | 'end'>, zone: Zone): number | null {
  const { start, end } = rowInstants(row, zone)
  return start && end ? Math.round((time(end) - time(start)) / MINUTE) : null
}

/** "46 min", "75 min", "2 h 10 min": the length shown beside a row's times. Always exact. */
export function lengthText(minutes: number): string {
  if (minutes < 120) return `${minutes} min`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`
}

/** "Next day" or "Day before" for a row not on the show's own day; null on the show day. */
export function dayNote(showStart: string, day: string, zone: Zone): string | null {
  const [before, , after] = editorDays(showStart, zone)
  if (day === before) return 'Day before'
  if (day === after) return 'Next day'
  return null
}

/** The clock ("21:45") the previous rows' last end suggests for a row's start, or null: the nearest row above that has an end. */
export function suggestedStart(rows: readonly EditorRow[], index: number, zone: Zone): { clock: string; day: string } | null {
  for (let i = index - 1; i >= 0; i--) {
    const { end } = rowInstants(rows[i], zone)
    if (end) { const parts = toEditorTime(end, zone); return { clock: parts.time, day: parts.day } }
  }
  return null
}

/** Doors' default start: an hour before the show. */
export function doorsStart(showStart: string, zone: Zone): { clock: string; day: string } {
  const parts = toEditorTime(new Date(time(showStart) - DOORS_LEAD_MINUTES * MINUTE).toISOString(), zone)
  return { clock: parts.time, day: parts.day }
}

/** What each row may warn about, by key: a length that looks like a slip, and sets on the same stage that run into each other. */
export function rowWarnings(rows: readonly EditorRow[], zone: Zone): Map<string, string[]> {
  const warnings = new Map<string, string[]>()
  const note = (key: string, text: string) => warnings.set(key, [...(warnings.get(key) ?? []), text])
  const timed = rows.map((row) => ({ row, ...rowInstants(row, zone) }))
  for (const { row, start, end } of timed) {
    if (start && end && row.kind !== 'doors' && (time(end) - time(start)) / MINUTE > LONG_ENTRY_MINUTES) note(row.key, 'That runs over 6 hours. Check the end time (AM or PM).')
  }
  for (let a = 0; a < timed.length; a++) {
    for (let b = a + 1; b < timed.length; b++) {
      const [x, y] = [timed[a], timed[b]]
      if (x.row.kind !== 'set' || y.row.kind !== 'set' || !x.start || !x.end || !y.start || !y.end) continue
      if (x.row.stage.trim().toLowerCase() !== y.row.stage.trim().toLowerCase()) continue
      if (time(x.start) < time(y.end) && time(y.start) < time(x.end)) {
        note(x.row.key, `Overlaps ${y.row.label || 'another set'}.`)
        note(y.row.key, `Overlaps ${x.row.label || 'another set'}.`)
      }
    }
  }
  return warnings
}

let counter = 0
export const newRowKey = () => `row-${++counter}`

/** A stored entry as a row. Its day follows its start time only if it already agrees with the rule, so nothing moves on opening. */
export function rowOf(item: ScheduleItem, showStart: string, zone: Zone): EditorRow {
  const start = toEditorTime(item.starts_at, zone)
  return {
    key: item.id, id: item.id, kind: item.kind, entryId: item.entry_id ?? '', label: item.label, stage: item.stage ?? '',
    day: start.day, start: start.time, end: item.ends_at ? toEditorTime(item.ends_at, zone).time : '', dayAuto: dayForClock(showStart, start.time, zone) === start.day,
  }
}

/**
 * The rows the editor opens with: the stored entries in time order, or one empty set when there are none, so a timetable is filled in
 * from the top down in running order. Nothing is prefilled from the lineup (the lineup's own order is billing, not time); the lineup's
 * artists are offered one tap away on an empty row instead (unplacedArtists).
 */
export function openingRows(items: readonly ScheduleItem[], showStart: string, zone: Zone): EditorRow[] {
  const rows = [...items].sort((a, b) => time(a.starts_at) - time(b.starts_at) || a.label.localeCompare(b.label)).map((item) => rowOf(item, showStart, zone))
  if (rows.length === 0) rows.push(blankSet(showStart, zone))
  return rows
}

/** An empty set row. */
export function blankSet(showStart: string, zone: Zone): EditorRow {
  return { key: newRowKey(), kind: 'set', entryId: '', label: '', stage: '', day: editorDays(showStart, zone)[1], start: '', end: '', dayAuto: true }
}

/** The lineup artists no row has yet, in running-order guess (opener first: billing reversed), for the one-tap names on an empty row. */
export function unplacedArtists(lineup: readonly LineupEntry[], rows: readonly Pick<EditorRow, 'entryId' | 'label'>[]): LineupEntry[] {
  const used = new Set(rows.map((row) => row.entryId).filter(Boolean))
  const named = new Set(rows.map((row) => row.label.trim().toLowerCase()).filter(Boolean))
  return [...lineup].sort((a, b) => b.slot - a.slot).filter((entry) => !used.has(entry.id) && !named.has(entry.billed_name.trim().toLowerCase()))
}

/** Whether a row carries nothing to save: no times, and it was never saved. */
export const isEmptyRow = (row: EditorRow) => !row.id && !row.start && !row.end

/**
 * The lineup artist a typed name means: an exact match (any capitalisation) with an artist no other row has, so typing "glass pilots"
 * links the row to the artist (artwork, plans) without anyone choosing from a list. null when nothing matches.
 */
export function lineupMatch(lineup: readonly LineupEntry[], rows: readonly Pick<EditorRow, 'key' | 'entryId'>[], key: string, text: string): LineupEntry | null {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return null
  const used = new Set(rows.filter((row) => row.key !== key).map((row) => row.entryId).filter(Boolean))
  return lineup.find((entry) => !used.has(entry.id) && entry.billed_name.trim().toLowerCase() === wanted) ?? null
}
