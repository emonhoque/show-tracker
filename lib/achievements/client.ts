// Client triggers for achievement evaluation (MAINT-12 §9). Pages ask; the app shell's notifier (UnlockToast) calls
// POST /api/badges/evaluate and celebrates what it returns. A request made before the notifier has mounted waits for
// it. Nothing here runs on the server.

export type AchievementCheckOrigin = 'home' | 'merch'

const HOME_WINDOW_MS = 2 * 60 * 1000
const HOME_KEY = 'show-tracker:achievement-home-check'

let subscriber: ((origin: AchievementCheckOrigin) => void) | null = null
let queued: AchievementCheckOrigin | null = null

/** The notifier registers here; a request queued before it mounted is delivered at once. Returns the unsubscribe. */
export function subscribeAchievementChecks(handler: (origin: AchievementCheckOrigin) => void) {
  subscriber = handler
  if (queued) {
    const origin = queued
    queued = null
    handler(origin)
  }
  return () => { if (subscriber === handler) subscriber = null }
}

/** Ask the notifier to evaluate now (after a merchandise save). */
export function requestAchievementCheck(origin: AchievementCheckOrigin) {
  if (subscriber) subscriber(origin)
  else queued = origin
}

/** Home: at most once per tab in any two-minute window. */
export function requestHomeAchievementCheck() {
  try {
    const last = Number(window.sessionStorage.getItem(HOME_KEY) ?? 0)
    if (Date.now() - last < HOME_WINDOW_MS) return
    window.sessionStorage.setItem(HOME_KEY, String(Date.now()))
  } catch {
    // Storage unavailable (private mode): the server's per-member limit still applies.
  }
  requestAchievementCheck('home')
}
