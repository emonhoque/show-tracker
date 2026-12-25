// Which way a page moves in when it opens (V2.2 UI audit, FT-0333). Pure: components/usePageMotion.ts plays it, and
// lib/navigation-history.ts knows how the navigation began. Going deeper comes from the right, going back from the left, and a
// tab of the bottom bar from the side it sits on. Everything else is still.

/** The tab the member is on: a stable identity (its link, or "companion") and its place in the bar, left to right. */
export type ActiveTab = { key: string; index: number }

/**
 * How a navigation began. `tab`: a tab or the name in the header; `push`: any other link or button; `back`: the app's own back
 * arrow. Null for the rest: the browser's Back and Forward and the swipe on an iPhone (which moves the page itself, so a second
 * movement would play on top), and a redirect.
 */
export type NavigationStart = 'tab' | 'push' | 'back' | null

export type PageMotion = { kind: 'tab' | 'page'; direction: 1 | -1 }

const ROOTS = ['/', '/shows', '/music', '/profile']
const isAdministration = (path: string) => /\/admin(\/|$)/.test(path)
const inSettings = (path: string) => path === '/profile/settings' || path.startsWith('/profile/settings/')
/** Whether `path` lies above `page`: a list above its item, a tab above anything that is not a tab itself. */
const isAbove = (path: string, page: string) =>
  ROOTS.includes(path) ? !ROOTS.includes(page) : page.startsWith(`${path}/`)

/** The movement for a page that has just replaced another, or null when it simply appears. `sidebar`: Settings stands beside its list. */
export function pageMotion({ start, from, to, fromTab, toTab, sidebar }: {
  start: NavigationStart; from: string; to: string; fromTab: ActiveTab | null; toTab: ActiveTab | null; sidebar: boolean
}): PageMotion | null {
  if (start === null || from === to) return null
  // Administration is for work and stays still; so does Settings where its list remains on screen beside the page.
  if (isAdministration(from) || isAdministration(to)) return null
  if (sidebar && inSettings(from) && inSettings(to)) return null
  if (start === 'tab' && fromTab && toTab && fromTab.key !== toTab.key) return { kind: 'tab', direction: toTab.index > fromTab.index ? 1 : -1 }
  return { kind: 'page', direction: start === 'back' || isAbove(to, from) ? -1 : 1 }
}
