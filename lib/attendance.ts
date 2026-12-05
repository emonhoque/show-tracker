/**
 * The one definition of attendance (DEC-117, B-44).
 *
 * A show counts as attended when its stored start timestamp is before the current time and the
 * member's own RSVP is Going. There is no separate attendance record: the RSVP row is the source of
 * truth, and Maybe and Not Going never count, whenever they were set. A show becomes past the moment
 * its stored start instant passes (B-48), not at the end of its day.
 *
 * Every attendance-dependent figure (Home, My Shows, Recap, spending averages, badges) uses these
 * helpers or the equivalent query filter (`status = going` and `date_time < now`).
 */

export type RsvpStatus = 'going' | 'maybe' | 'not_going'

/** True once the stored start instant is before `now`. */
export function hasShowStarted(showDateTime: string | Date, now: Date = new Date()): boolean {
  return new Date(showDateTime).getTime() < now.getTime()
}

/** True for a past show the member is Going to. `status` is the member's own RSVP, or null without one. */
export function isAttended(showDateTime: string | Date, status: string | null | undefined, now: Date = new Date()): boolean {
  return status === 'going' && hasShowStarted(showDateTime, now)
}
