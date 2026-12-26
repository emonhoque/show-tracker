// The set times a show form edits (V2.2.5): one start and end per artist, typed as the venue's clock and kept in the show's timetable.
// Doors, stages and every other timetable entry belong to the timetable editor; nothing here touches them.
import { endAfter, fromEditorTime, toEditorTime } from '@/lib/companion/schedule'
import { dayForClock } from '@/lib/companion/schedule-editor'

type Zone = string | null | undefined

/** A set as the timetable holds it. */
export interface StoredSet { item_id: string; starts_at: string; ends_at: string | null }
export interface SetClock { start: string; end: string }

/**
 * The instants of a typed set. The day follows the clock as in the timetable editor: half past midnight belongs to the night of the show.
 * An end at or before the start is the next day. `starts_at` is null when the start is missing or cannot be read.
 */
export function setInstants(showStart: string, clock: SetClock, zone: Zone): { starts_at: string | null; ends_at: string | null } {
  const day = clock.start ? dayForClock(showStart, clock.start, zone) : null
  const starts_at = day ? fromEditorTime(day, clock.start, zone) : null
  return { starts_at, ends_at: starts_at && clock.end ? endAfter(starts_at, day!, clock.end, zone) : null }
}

/**
 * The clocks of a stored set, or null when the form cannot show it without changing it: a set on another day than its clock says, for
 * example. Such a set stays with the timetable editor.
 */
export function clocksOf(set: StoredSet, showStart: string, zone: Zone): SetClock | null {
  const clock = { start: toEditorTime(set.starts_at, zone).time, end: set.ends_at ? toEditorTime(set.ends_at, zone).time : '' }
  const back = setInstants(showStart, clock, zone)
  const same = (a: string | null, b: string | null) => (a && b ? Date.parse(a) === Date.parse(b) : a === b)
  return same(back.starts_at, set.starts_at) && same(back.ends_at, set.ends_at) ? clock : null
}

/** One changed set as the form sends it: clocks, not instants, so that the server reads them in the zone the show is saved with. */
export interface SetTimeInput {
  /** The artist's place in the lineup as sent. */
  slot: number
  entry_id: string | null
  item_id: string | null
  was: { starts_at: string; ends_at: string | null } | null
  start: string
  end: string
}
