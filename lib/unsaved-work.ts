/*
 * What is typed and not saved, in this tab and in the browser's other tabs, so a sign-out can ask first: it ends the session of all of them.
 *
 * A tab holds a Web Lock while anything in it is unsaved. Any tab can see that lock at once, a background tab included, and the browser
 * takes it back when the tab closes or crashes. Only the lock's name is shared: never what was typed. A browser without Web Locks
 * (Safari before 15.4) or a tab the browser has already put to sleep cannot be asked; this tab's own editors are always known.
 */

const LOCK = 'show-tracker-unsaved:'
const own = LOCK + Math.random().toString(36).slice(2)
/** Every editor here with something unsaved; true for one that asks by itself before a sign-out (useUnsavedGuard). */
const editors = new Map<symbol, boolean>()
let release: (() => void) | null = null
let leaving = false

/** Something here is not saved. Returns what to call once it is saved, discarded or closed. */
export function markUnsaved(asksItself = false): () => void {
  const editor = Symbol()
  editors.set(editor, asksItself)
  if (!release && typeof navigator !== 'undefined' && navigator.locks) {
    const until = new Promise<void>((resolve) => { release = resolve })
    void navigator.locks.request(own, () => until).catch(() => {})
  }
  return () => {
    editors.delete(editor)
    if (editors.size === 0) { release?.(); release = null }
  }
}

/** What a sign-out from this tab would lose: here, in an editor that has not asked by itself (`asked`: one has), or in another tab. */
export async function unsavedWork(): Promise<{ here: boolean; elsewhere: boolean; asked: boolean }> {
  const here = [...editors.values()].includes(false), asked = [...editors.values()].includes(true)
  try {
    const { held = [] } = await navigator.locks.query()
    return { here, asked, elsewhere: held.some(({ name }) => name?.startsWith(LOCK) && name !== own) }
  } catch { return { here, asked, elsewhere: false } }
}

/** The session is over and this page must go: the browser's "Leave site?" question may not keep it on the screen. */
export const leaveForGood = () => { leaving = true }
export const isLeavingForGood = () => leaving
