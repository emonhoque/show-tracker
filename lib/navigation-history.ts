'use client'

// In-app return navigation (FC-048, QA-011). Records, for each page opened by an in-app link, the page it was opened
// from, so a detail page's Back control can return there (Home, My Shows, a member profile…) with the browser's own
// Back instead of always going to Shows; and tells a list page whether the member came back to it with Back, so it can
// put back what they were looking at. Everything stays in this tab's sessionStorage and holds paths only.

import { useEffect, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'

const ORIGINS_KEY = 'show-tracker-return-origins'
const MAX_ORIGINS = 50

let previous: string | null = null
let popPending = false
const listeners = new Set<() => void>()

const here = () => window.location.pathname + window.location.search

/**
 * The current address of a path saved before QA-019 renamed the profile pages: the old my-profile pages are under
 * /profile and the old members pages under /member (the server redirects both permanently). Saved origins are read through it, so a tab
 * that recorded them before the change still names its Back target and returns there without a redirect.
 */
export function currentAppPath(path: string): string {
  return path.replace(/^\/my-profile(?=[/?#]|$)/, '/profile').replace(/^\/members(?=[/?#]|$)/, '/member')
}

function readOrigins(): Record<string, string> {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(ORIGINS_KEY) ?? '{}')
    if (!value || typeof value !== 'object') return {}
    const origins: Record<string, string> = {}
    for (const [page, origin] of Object.entries(value)) {
      if (typeof origin === 'string') origins[currentAppPath(page)] = currentAppPath(origin)
    }
    return origins
  } catch {
    return {}
  }
}

function writeOrigins(change: (origins: Record<string, string>) => void) {
  const origins = readOrigins()
  change(origins)
  const entries = Object.entries(origins)
  try {
    window.sessionStorage.setItem(ORIGINS_KEY, JSON.stringify(Object.fromEntries(entries.slice(-MAX_ORIGINS))))
  } catch {
    // Storage full or unavailable: Back falls back to the page's default destination.
  }
  for (const listener of listeners) listener()
}

function navigationType(): string | undefined {
  const entry = typeof performance !== 'undefined' ? performance.getEntriesByType?.('navigation')?.[0] : undefined
  return (entry as PerformanceNavigationTiming | undefined)?.type
}

/** Mounted once in the root layout. */
export function NavigationHistory() {
  const pathname = usePathname()

  useEffect(() => {
    const onPop = () => { popPending = true }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    const current = here()
    if (previous === null) {
      // A document load. A reload or a Back into this tab keeps the history before it; a new visit does not.
      const type = navigationType()
      if (type !== 'reload' && type !== 'back_forward') writeOrigins((origins) => { delete origins[current] })
    } else if (current !== previous && !popPending) {
      const from = previous
      writeOrigins((origins) => {
        delete origins[current]
        origins[current] = from
      })
    }
    popPending = false
    previous = current
  }, [pathname])

  return null
}

/**
 * Whether the page being rendered was reached with the browser's Back or Forward (or restored in this tab). Read it
 * while the page first renders: the layout's effect clears the flag after the page's own effects have run.
 */
export function cameBackHere(): boolean {
  if (typeof window === 'undefined') return false
  return popPending || (previous === null && navigationType() === 'back_forward')
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The in-app page this one was opened from, or null (a new visit, a shared link, server rendering). */
export function useReturnOrigin(): string | null {
  return useSyncExternalStore(subscribe, () => readOrigins()[here()] ?? null, () => null)
}

/** The name of the page a return goes to: the destination itself, so the control says where it leads. */
export function originLabel(path: string): string {
  const pathname = currentAppPath(path.split(/[?#]/)[0])
  if (pathname === '/') return 'Home'
  if (pathname === '/shows') return 'Shows'
  if (pathname.startsWith('/shows/')) return 'Show'
  if (pathname === '/profile') return 'My Shows'
  if (pathname.startsWith('/profile/')) return 'Profile'
  if (pathname.startsWith('/member/')) return 'Profile'
  if (pathname.startsWith('/artists/')) return 'Artist'
  if (pathname.startsWith('/venues/')) return 'Venue'
  if (pathname.startsWith('/series/')) return 'Event'
  if (pathname.startsWith('/music')) return 'Music'
  return 'Back'
}

/**
 * What a list page saves when it is left and puts back when the member returns to it with Back (FC-048, QA-011):
 * a small JSON value per page in this tab's sessionStorage. `take` returns it only when `cameBack` is true, and always
 * removes it.
 */
export const listState = {
  save(key: string, value: unknown) {
    try { window.sessionStorage.setItem(`show-tracker-list:${key}`, JSON.stringify(value)) } catch { /* unavailable */ }
  },
  take<T>(key: string, cameBack: boolean): T | null {
    try {
      const raw = window.sessionStorage.getItem(`show-tracker-list:${key}`)
      window.sessionStorage.removeItem(`show-tracker-list:${key}`)
      return cameBack && raw ? JSON.parse(raw) as T : null
    } catch {
      return null
    }
  },
}

/** Scrolls back to a saved position once the list it belongs to has rendered (two frames, after layout). */
export function restoreScroll(top: number) {
  requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' })))
}

/**
 * Saves `snapshot(scrollY)` when the page is left: unmounted by an in-app navigation, or hidden by a reload or an app
 * switch. The scroll position is the last one the member scrolled to, read before the next page resets it.
 */
export function useSaveOnLeave(key: string, snapshot: (scrollY: number) => unknown, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    let scrollY = window.scrollY
    const onScroll = () => { scrollY = window.scrollY }
    const save = () => listState.save(key, snapshot(scrollY))
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [key, snapshot, enabled])
}
