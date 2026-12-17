// Optional guest attendance (FT-0315): a Going member may say how many guests they are bringing. A count only, never a person:
// guests have no name, account or RSVP, and they are never attendance (statistics, achievements, leaderboards and Recap read
// the RSVP rows and never this). The rules live in the database (migration 20261219130000); this file holds what the screens share.

/** The most guests one member can add. The database enforces the same limit. */
export const MAX_GUESTS = 5

/** How long after a show starts its guest counts can still change; afterwards they are read-only. Mirrors the database rule. */
export const GUEST_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000

/** Guest counts can change from the moment the member is Going until 24 hours after the show starts. */
export const canEditGuests = (dateTime: string, now = Date.now()) => now - Date.parse(dateTime) <= GUEST_EDIT_WINDOW_MS

/** "+2", shown beside a member's name; empty for none. */
export const guestMark = (guests: number | undefined | null) => (guests && guests > 0 ? `+${guests}` : '')

/** "1 guest" or "3 guests". */
export const guestsText = (guests: number) => `${guests} ${guests === 1 ? 'guest' : 'guests'}`

/** The total guests the Going members of a show are bringing. */
export function totalGuests(going: ReadonlyArray<{ guests?: number }>): number {
  return going.reduce((sum, member) => sum + (member.guests ?? 0), 0)
}
