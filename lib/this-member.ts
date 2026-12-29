import { GUEST_QUESTION_KEY } from '@/lib/show-guests'

/*
 * What this browser keeps of a member outside the stores that name their account: the shows ticked in "Fill in your history", where
 * a list was scrolled to, "I'm Here" on a show day, and which shows already asked about guests. It is one member's, so it goes when they
 * sign out and when another member is found signed in on this device (a session can also end without a sign-out).
 *
 * All tabs share one session. A tab that still shows the last member after another one signed in would show what is not theirs and save its
 * next change as the new member, so it is loaded again. Signing out alone reloads nothing: the server refuses what such a tab sends.
 */

/** The ticks survive opening a show and coming back (that tab only; nothing is sent anywhere). */
export const HISTORY_TICKS_KEY = 'show-tracker-history-ticks'
export const LIST_STATE_PREFIX = 'show-tracker-list:'
export const LIVE_STORAGE_PREFIX = 'st-live-mode:'
const MEMBER_KEY = 'show-tracker.member'

function drop(area: 'localStorage' | 'sessionStorage', ours: (key: string) => boolean) {
  try {
    const store = window[area]
    for (const key of Array.from({ length: store.length }, (_, i) => store.key(i))) if (key !== null && ours(key)) store.removeItem(key)
  } catch { /* nothing is stored where storage is blocked */ }
}

export function clearMemberMarks(): void {
  drop('sessionStorage', (key) => key === HISTORY_TICKS_KEY || key.startsWith(LIST_STATE_PREFIX))
  drop('localStorage', (key) => key === GUEST_QUESTION_KEY || key === MEMBER_KEY || key.startsWith(LIVE_STORAGE_PREFIX))
}

const lastMember = (): string | null => { try { return window.localStorage.getItem(MEMBER_KEY) } catch { return null } }

/** For the member a page was made for: takes over from the last one, and loads the page again once another one is signed in. Returns the cleanup. */
export function watchMember(id: string | null): () => void {
  if (!id) return () => {}
  const last = lastMember()
  if (last !== null && last !== id) clearMemberMarks()
  try { window.localStorage.setItem(MEMBER_KEY, id) } catch { return () => {} }
  // A page in the background, or put back by the browser, may have missed the event: it looks when it is seen again.
  const check = () => {
    const now = lastMember()
    if (now !== null && now !== id && document.visibilityState === 'visible') window.location.reload()
  }
  const stored = (event: StorageEvent) => { if (event.key === MEMBER_KEY) check() }
  window.addEventListener('storage', stored)
  window.addEventListener('pageshow', check)
  document.addEventListener('visibilitychange', check)
  return () => {
    window.removeEventListener('storage', stored)
    window.removeEventListener('pageshow', check)
    document.removeEventListener('visibilitychange', check)
  }
}
