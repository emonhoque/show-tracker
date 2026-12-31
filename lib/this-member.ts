/*
 * What this browser keeps of a member outside the stores that name their account: the shows ticked in "Fill in your history", where a
 * list was scrolled to, which page "Back" leads to and "I'm Here" on a show day. It is one member's, so it goes when
 * their session ends and when another member is found signed in on this device (lib/member-session.ts).
 */

/** The ticks survive opening a show and coming back (that tab only; nothing is sent anywhere). */
export const HISTORY_TICKS_KEY = 'show-tracker-history-ticks'
export const LIST_STATE_PREFIX = 'show-tracker-list:'
export const ORIGINS_KEY = 'show-tracker-return-origins'
export const LIVE_STORAGE_PREFIX = 'st-live-mode:'
/** Which shows asked about guests: written until 2.3.3 and still there on devices that had it. */
const OLD_GUEST_QUESTION_KEY = 'show-tracker.guest-question'
/** In localStorage: whose session this browser has. In sessionStorage: whose marks this tab holds. */
export const MEMBER_KEY = 'show-tracker.member'

function drop(area: 'localStorage' | 'sessionStorage', ours: (key: string) => boolean) {
  try {
    const store = window[area]
    for (const key of Array.from({ length: store.length }, (_, i) => store.key(i))) if (key !== null && ours(key)) store.removeItem(key)
  } catch { /* nothing is stored where storage is blocked */ }
}

/** This tab's part, which no other tab can clear. */
export function clearTabMarks(): void {
  drop('sessionStorage', (key) => key === HISTORY_TICKS_KEY || key === ORIGINS_KEY || key === MEMBER_KEY || key.startsWith(LIST_STATE_PREFIX))
}

export function clearMemberMarks(): void {
  clearTabMarks()
  drop('localStorage', (key) => key === OLD_GUEST_QUESTION_KEY || key.startsWith(LIVE_STORAGE_PREFIX))
  drop('localStorage', (key) => key === MEMBER_KEY) // last: it tells the other tabs
}
