import { clearAllPassportSeen } from '@/lib/passport-seen'
import { clearAllRecentlyViewed } from '@/lib/recent-search'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'
import { MEMBER_KEY, clearMemberMarks, clearTabMarks } from '@/lib/this-member'
import { HELD_HEADER, heldPath } from '@/lib/account-state'
import { leaveForGood } from '@/lib/unsaved-work'

/*
 * All tabs of a browser share one session, so they end together. The browser keeps whose session it is (MEMBER_KEY) and every page knows
 * whom it was made for:
 *   - signed out: nobody. Every tab goes to the sign-in page at once;
 *   - another member signed in: every tab of the last one is loaded again;
 *   - the server answers 401, because the session ended by itself: as signed out;
 *   - the server says that the member is suspended or leaving: the same, but to the page of that state.
 * Going is always a new document, so nothing of the last member stays in memory, and it is not held up by "unsaved changes": before a
 * sign-out the member was asked (lib/sign-out-client.ts), and without a session what is on the screen is nobody's to see.
 * Unfinished journal cards have rules of their own (lib/journal/drafts.ts). Other devices are not touched.
 */

/** Whom each document was made for. One tab has one; it is kept by window so that nothing else needs to know. */
const madeFor = new WeakMap<Window, string>()
/** Pages that cannot compare, because the browser blocks storage: only the server's check stops them (lib/page-member.ts). */
const alone = new WeakSet<Window>()
const lastMember = (): string | null => { try { return window.localStorage.getItem(MEMBER_KEY) } catch { return null } }

/** What this browser keeps of a member: gone, and the other tabs learn that the session is over. */
export function forgetMember(): void {
  clearAllRecentlyViewed()
  clearAllPassportSeen() // FT-0202
  discardAllSettingsDrafts() // FT-0263: unsaved Settings text goes with the session
  clearMemberMarks()
}

function leave(go: (location: Location) => void) {
  leaveForGood()
  clearTabMarks()
  // The next page can take a while on a slow connection; what is shown now may not be seen that long.
  document.documentElement?.style?.setProperty('visibility', 'hidden')
  go(window.location)
}
export const goToSignIn = () => leave((location) => location.replace('/auth/login'))

/** The server says this session is over. On a page of a member it is left; a signed-out page only forgets. */
export function sessionEnded(): void {
  forgetMember()
  if (madeFor.has(window)) goToSignIn()
}

/** The server says this page's member is suspended or leaving. On the page that says so nothing happens: it still has to sign them out. */
export function memberHeld(state: string | null): void {
  const path = heldPath(state)
  if (!path || window.location.pathname === path) return
  forgetMember()
  if (madeFor.has(window)) leave((location) => location.replace(path))
}

/** On a signed-out page where the last session ended without a sign-out: once the server confirms it, as signed out. An outage answers 503. */
export async function checkSessionEnded(): Promise<void> {
  if (lastMember() === null) return
  const answer = await fetch('/api/profile', { cache: 'no-store' }).catch(() => null)
  if (answer?.status === 401 || answer?.headers.has(HELD_HEADER)) sessionEnded()
}

/** False once this page's member is not the one signed in here: nothing may be sent for them any more, or read into their page. */
export function pageIsCurrent(): boolean {
  const mine = madeFor.get(window)
  return mine === undefined || alone.has(window) || mine === lastMember()
}

/** The member this page was made for, which each of its requests names. */
export const pageMember = (): string | null => madeFor.get(window) ?? null

/** The server refused a request because another member is signed in by now, which this tab had not heard. */
export function anotherMemberHere(): void {
  leave((location) => location.reload())
}

/** For the member a page was made for: takes over from the last one, and leaves once the session is over or another's. Returns the cleanup. */
export function watchMember(id: string | null): () => void {
  if (!id) return () => {}
  const mine = madeFor.get(window)
  if (mine !== undefined && mine !== id) {
    // Another member signed in without a new document in between.
    forgetMember()
    leave((location) => location.reload())
    return () => {}
  }
  const last = lastMember()
  madeFor.set(window, id)
  try { window.localStorage.setItem(MEMBER_KEY, id) } catch { alone.add(window); return () => {} } // nothing is shared where storage is blocked
  if (last !== null && last !== id) { forgetMember(); window.localStorage.setItem(MEMBER_KEY, id) }
  // A tab the browser had put away comes back with its own storage, whoever is signed in by now.
  try {
    if ((window.sessionStorage.getItem(MEMBER_KEY) ?? id) !== id) clearTabMarks()
    window.sessionStorage.setItem(MEMBER_KEY, id)
  } catch { /* nothing is kept for the tab */ }

  let left = false
  const check = () => {
    if (left || pageIsCurrent()) return
    left = true
    if (lastMember() === null) goToSignIn()
    else leave((location) => location.reload())
  }
  // A page that was frozen, or put back by the browser, may have missed the event: it looks when it is seen again.
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', check)
  document.addEventListener('visibilitychange', check)
  return () => {
    window.removeEventListener('storage', check)
    window.removeEventListener('pageshow', check)
    document.removeEventListener('visibilitychange', check)
  }
}
