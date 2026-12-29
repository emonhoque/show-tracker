/**
 * Android's Back closes what is open before it leaves the page (DR-472): a dialog, a sheet, a menu, an image. The browser offers exactly
 * that with CloseWatcher: while one is waiting, the Back button or gesture is given to the page instead of the history. No history entry
 * is ever added, so Back and Forward keep meaning what they meant, and a browser without it behaves as before.
 *
 * Back does what Escape does. Every overlay already answers Escape correctly: the topmost closes first, a form with changes asks before it
 * discards them, one that is saving stays. So nothing has to be told apart here and a new dialog needs no handler of its own.
 *
 * One watcher for everything that is open, made again after each Back while something is left. Two waiting at the same time could be
 * closed by one press: the browser joins watchers that were made without a tap in between.
 *
 * Only on Android. A desktop sends its Escape key here as well, after the page has already handled it.
 */

interface Watcher { onclose: (() => void) | null; destroy(): void }

/** What is on screen, in the order it opened. */
const shown: HTMLElement[] = []
let watcher: Watcher | null = null

/** An overlay on its way out is still in the document for its closing motion: it no longer counts. */
const isOpen = (node: HTMLElement) => node.isConnected && node.dataset.state !== 'closed'

function sync() {
  const waiting = shown.some(isOpen)
  if (!waiting) {
    watcher?.destroy()
    watcher = null
  } else if (!watcher) {
    const { CloseWatcher } = window as unknown as { CloseWatcher: new () => Watcher }
    watcher = new CloseWatcher()
    watcher.onclose = () => {
      watcher = null // a watcher answers once
      shown.findLast(isOpen)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      sync()
    }
  }
}

/** The `ref` of an overlay's outermost element. It must close, or ask, on Escape. */
export function closesWithBack(node: HTMLElement | null) {
  if (!node || !('CloseWatcher' in window) || !/\bAndroid\b/.test(navigator.userAgent)) return
  shown.push(node)
  const observer = new MutationObserver(sync)
  observer.observe(node, { attributeFilter: ['data-state'] })
  sync()
  return () => {
    observer.disconnect()
    shown.splice(shown.indexOf(node), 1)
    sync()
  }
}
