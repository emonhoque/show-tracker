import { z } from 'zod'
import type { ShowFields } from '@/lib/show-entities'
import { showClockOf } from '@/lib/time'

// What Edit Show had loaded when it was opened, sent back with the save. A detail the member did not change is left out of the save, so what
// somebody else changed meanwhile stays; public.save_show_checked refuses to replace one that both changed.

const text = z.string().max(20_000).nullable().optional()
export const openedShowSchema = z.object({
  title: text, notes: text, google_photos_url: text, series_id: text,
  date_time: z.string().datetime({ offset: true }).optional(), time_local: z.string().max(20).optional(), venue_id: text, venue: text, city: text,
})
export type OpenedShow = z.infer<typeof openedShowSchema>

const ALONE = ['title', 'notes', 'google_photos_url', 'series_id'] as const
/** One decision: a start is read in the time zone of its place. */
const START_AND_PLACE = ['date_time', 'time_local', 'venue_id', 'venue', 'city'] as const
const same = (a: string | null | undefined, b: string | null | undefined) => (a || null) === (b || null)

/**
 * The details of `fields` that differ from the opened show. `typed` is the day and clock of the form in the time zone of the chosen place.
 * With `keepStart` the start and the place stay in the save whenever they were sent: set times are counted from them, so they must still hold.
 */
export function changedShowFields(fields: ShowFields, opened: OpenedShow | undefined, typed: { date: string; time: string; zone: string | null }, keepStart: boolean): ShowFields {
  if (!opened) return fields
  const changed = { ...fields }
  for (const key of ALONE) if (Object.hasOwn(opened, key) && same(fields[key], opened[key])) delete changed[key]
  const samePlace = fields.venue_id || opened.venue_id ? same(fields.venue_id, opened.venue_id) : same(fields.venue, opened.venue) && same(fields.city, opened.city)
  const sameStart = opened.date_time !== undefined && opened.time_local !== undefined
    && typed.date === showClockOf(opened.date_time, typed.zone).date && typed.time.padStart(5, '0') === opened.time_local.slice(0, 5)
  if (samePlace && sameStart && !keepStart) for (const key of START_AND_PLACE) delete changed[key]
  return changed
}
