/*
 * The offline page can have nothing to show for an address although the connection is back, or was only slow (DR-508). It then
 * opens the full application by itself, once: an address that lands on the offline page again stays there, with its button, so
 * a connection that answers the check but not the page cannot reload it for ever.
 *
 * It does the same when the saved shows are on screen only because the application was opened a moment too early: once a refresh has
 * reached the server as this member, and unless the member has begun to use the saved page, which is never taken from under them.
 */

/** Outcomes of a refresh (lib/offline/sync.ts) in which the server answered this member: connection and sign-in both work. */
const ANSWERED: ReadonlySet<string> = new Set(['saved', 'unchanged', 'storage-full'])
export const serverAnsweredMember = (outcome: string) => ANSWERED.has(outcome)

/** Away for this long and back again counts as opening the application anew. */
export const AWAY_MS = 60_000

/**
 * Watches whether the member uses the page: a tap, a key or the wheel. Coming back after a while starts afresh and calls `returned`.
 * A page that only scrolled by itself, or was only read, is not in use.
 */
export function watchUse(page: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>, returned: () => void, now: () => number = Date.now) {
  const uses = ['pointerdown', 'keydown', 'wheel'] as const
  let used = false
  let left: number | null = null
  const use = () => { used = true }
  const visibility = () => {
    if (page.visibilityState === 'hidden') { left = now(); return }
    const away = left === null ? 0 : now() - left
    left = null
    if (away >= AWAY_MS) { used = false; returned() }
  }
  for (const type of uses) page.addEventListener(type, use, { capture: true, passive: true })
  page.addEventListener('visibilitychange', visibility)
  return {
    inUse: () => used,
    stop: () => {
      for (const type of uses) page.removeEventListener(type, use, { capture: true })
      page.removeEventListener('visibilitychange', visibility)
    },
  }
}

const KEY = 'show-tracker:reopened'
export const REOPEN_AGAIN_AFTER_MS = 5 * 60_000

/** True once per address and interval, recorded as it answers. Without storage to record it in, false. */
export function mayReopenByItself(storage: () => Pick<Storage, 'getItem' | 'setItem'>, path: string, now: number): boolean {
  try {
    const store = storage()
    const [at, ...last] = (store.getItem(KEY) ?? '').split(' ')
    if (last.join(' ') === path && now - Number(at) < REOPEN_AGAIN_AFTER_MS) return false
    store.setItem(KEY, `${now} ${path}`)
    return true
  } catch {
    return false
  }
}
