// Clocks of a package (V2.2.5): what the venue's clock says, as "2027-06-13T00:30". Pure.
import { setInstants } from '@/lib/show-editor/set-times'
import { showClockOf, showLocalToUTC } from '@/lib/time'

type Zone = string | null | undefined
const HOUR = 3_600_000

export const localInstant = (local: string, zone: Zone): Date => showLocalToUTC(local.slice(0, 10), local.slice(11), zone)
export const localText = (instant: string | Date, zone: Zone): string => { const { date, time } = showClockOf(instant, zone); return `${date}T${time}` }

/** When the clocks change, one hour does not exist and another one comes twice. */
export function clockProblem(local: string, zone: Zone): 'missing' | 'twice' | null {
  const at = localInstant(local, zone)
  if (Number.isNaN(at.getTime())) return null
  if (localText(at, zone) !== local) return 'missing'
  return [-HOUR, HOUR].some((shift) => localText(new Date(at.getTime() + shift), zone) === local) ? 'twice' : null
}

/** Whether an entry lies where the timetable of a show may reach: a day before its start to a day and a half after. */
export const withinShow = (at: Date, start: Date) => at.getTime() >= start.getTime() - 24 * HOUR && at.getTime() <= start.getTime() + 36 * HOUR

/** Long before the show: usually the day before midnight was written for a set after midnight. */
export const wellBefore = (at: Date, start: Date) => at.getTime() < start.getTime() - 3 * HOUR

/** The same clocks in the night of the show, as the show form reads them; null when they cannot be read. */
export function onShowNight(show: { date: string; time: string }, set: { starts: string; ends: string }, zone: Zone): { starts: string; ends: string } | null {
  const start = showLocalToUTC(show.date, show.time, zone)
  if (Number.isNaN(start.getTime()) || !set.starts) return null
  const found = setInstants(start.toISOString(), { start: set.starts.slice(11), end: set.ends.slice(11) }, zone)
  return found.starts_at ? { starts: localText(found.starts_at, zone), ends: found.ends_at ? localText(found.ends_at, zone) : '' } : null
}
