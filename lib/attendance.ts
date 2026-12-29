import { goesAhead, type ShowLifecycle } from '@/lib/show-lifecycle'

/**
 * The one definition of attendance (DEC-117, B-44).
 *
 * A show counts as attended when its stored start timestamp is before the current time and the
 * member's own RSVP is Going. There is no separate attendance record: the RSVP row is the source of
 * truth, and Maybe and Not Going never count, whenever they were set. A show becomes past the moment
 * its stored start instant passes (B-48), not at the end of its day.
 *
 * A postponed or cancelled show was never attended, whatever its date and the member's answer say (FT-0293). The answer stays; it only
 * counts for nothing until the show takes place.
 *
 * Every attendance-dependent figure (Home, My Shows, Recap, spending averages, badges) uses these
 * helpers or the equivalent query filter (`status = going`, `date_time < now` and `lifecycle_status is null`).
 */

export type RsvpStatus = 'going' | 'maybe' | 'not_going'

/** True once the stored start instant is before `now`. Only the clock: for whether a show took place, ask `tookPlace`. */
export function hasShowStarted(showDateTime: string | Date, now: Date = new Date()): boolean {
  return new Date(showDateTime).getTime() < now.getTime()
}

/** True for a show that has started and was neither postponed nor cancelled. */
export const tookPlace = (show: ShowLifecycle, now: Date = new Date()): boolean => goesAhead(show) && hasShowStarted(show.date_time, now)

/** True for a show that is still to come on the date it says. */
export const isAhead = (show: ShowLifecycle, now: Date = new Date()): boolean => goesAhead(show) && !hasShowStarted(show.date_time, now)

/** True for a show that took place and that the member is Going to. `status` is the member's own RSVP, or null without one. */
export function isAttended(show: ShowLifecycle, status: string | null | undefined, now: Date = new Date()): boolean {
  return status === 'going' && tookPlace(show, now)
}
