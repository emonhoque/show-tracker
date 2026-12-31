// The part of an Android browser that jsdom lacks: a Back press that goes to what is waiting for it first (CloseWatcher) and to the
// history otherwise. It follows the steps of the HTML standard ("Close requests and close watchers"), the rule that joins watchers made
// without a tap in between included, so code that keeps several at once fails here as it would on a phone. It is an EMULATION of the
// standard, not a browser and not a device.

export const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
export const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'

/** Gives `window` (and this process) the browser named by `userAgent`. `undo` puts everything back. */
export function installBrowser(window, { userAgent = ANDROID, closeWatcher = true } = {}) {
  let groups = []
  let allowed = 1
  let nextTapAllows = true
  let made = 0
  class CloseWatcher {
    onclose = null
    constructor() {
      made += 1
      if (groups.length < allowed) groups.push([this])
      else groups.at(-1).push(this)
      nextTapAllows = true
    }
    destroy() { groups = groups.map((group) => group.filter((one) => one !== this)).filter((group) => group.length) }
  }
  const globals = { navigator: { userAgent, maxTouchPoints: 5 }, KeyboardEvent: window.KeyboardEvent }
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  if (closeWatcher) window.CloseWatcher = CloseWatcher
  const popped = []
  window.addEventListener('popstate', () => popped.push(window.location.pathname))
  return {
    popped,
    /** How many watchers wait now, and how many were ever made. */
    waiting: () => groups.flat().length,
    made: () => made,
    /** A tap or a key of the member's: it allows one more separate watcher. */
    tap() { if (nextTapAllows) allowed += 1; nextTapAllows = false },
    /** Back, by button or gesture. True when the page got it, false when the history did. */
    back() {
      const group = groups.at(-1)
      if (!group) { window.history.back(); return false }
      for (const one of [...group].reverse()) { one.destroy(); one.onclose?.() }
      if (allowed > 1) allowed -= 1
      return true
    },
    undo() { for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] } },
  }
}
