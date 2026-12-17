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

// ---- "Bringing any guests?" (the follow-up to the ticket question) --------------------------------------------------------
// Asked once per show per browser, never again after the member answered Yes or No or dismissed it. The memory is this browser's
// only (localStorage), like the installation invitation's (lib/install/preferences.ts): no account record, no migration, and a
// guest count is never created by answering No or by dismissing. Storage that cannot be read or written means the question is
// not asked, because it could otherwise repeat on every Going.

export const GUEST_QUESTION_KEY = 'show-tracker.guest-question'
const GUEST_QUESTION_LIMIT = 200

type Readable = Pick<Storage, 'getItem'>
type Writable = Pick<Storage, 'setItem'>

function answeredShows(storage: Readable): string[] | null {
  try {
    const raw = storage.getItem(GUEST_QUESTION_KEY)
    if (raw === null) return []
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return null
  }
}

/** Whether the question must not be asked for this show: answered or dismissed before, or the memory cannot be read. */
export function guestQuestionSettled(storage: Readable | null, showId: string): boolean {
  if (!storage) return true
  const shows = answeredShows(storage)
  return shows === null || shows.includes(showId)
}

/** Remembers that the question was answered or dismissed for this show (the 200 most recent shows). False when it cannot be kept. */
export function settleGuestQuestion(storage: (Readable & Writable) | null, showId: string): boolean {
  if (!storage) return false
  const shows = answeredShows(storage)
  if (shows === null) return false
  try {
    storage.setItem(GUEST_QUESTION_KEY, JSON.stringify([...shows.filter((id) => id !== showId), showId].slice(-GUEST_QUESTION_LIMIT)))
    return true
  } catch {
    return false
  }
}

/** This browser's storage, or null where it is blocked. */
export function browserStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}
