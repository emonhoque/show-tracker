/*
 * The offline page can have nothing to show for an address although the connection is back, or was only slow (DR-508). It then
 * opens the full application by itself, once: an address that lands on the offline page again stays there, with its button, so
 * a connection that answers the check but not the page cannot reload it for ever.
 */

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
