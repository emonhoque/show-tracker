// The base jsdom environment several React tests install on `globalThis` and later restore.
// Tests that need a different global set (observers, storage, matchMedia, a bound requestAnimationFrame) keep their own setup.
import { JSDOM } from 'jsdom'

/**
 * Installs a jsdom window as the document environment for React.
 * `extraGlobals` adds to the base set. Call `restore()` in a `finally` block: it puts every global back and closes the window.
 */
export function installDom({ html = '<div id="root"></div>', url = 'http://localhost/', extraGlobals = {} } = {}) {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true })
  const { window } = dom
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node,
    MutationObserver: window.MutationObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle: window.getComputedStyle.bind(window),
    // Node's own would keep the test's process waiting for another tab for ever (lib/kept/store.ts opens one). jsdom has none.
    BroadcastChannel: undefined,
    ...extraGlobals,
  }
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true })
  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    window.close()
  }
  return { dom, window, restore }
}
