'use client'

// In-app return navigation (FC-048, QA-011). Records, for each page opened by an in-app link, the page it was opened
// from, so a detail page's Back control can return there (Home, My Shows, a member profile…) with the browser's own
// Back instead of always going to Shows; and tells a list page whether the member came back to it with Back, so it can
// put back what they were looking at. Everything stays in this tab's sessionStorage and holds paths only.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import type { PageMemory } from '@/lib/page-memory'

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

/** The member's own pages under /profile, the longer address first. */
const PROFILE_PAGES = [
  ['/profile/goals/bucket-list', 'Bucket list'], ['/profile/goals', 'Goals'], ['/profile/passport', 'Passport'], ['/profile/badges', 'Badges'],
  ['/profile/recap', 'Recap'], ['/profile/merch', 'Merch'], ['/profile/settings', 'Settings'],
] as const

/** The name of the page a return goes to: the destination itself, so the control says where it leads. */
export function originLabel(path: string): string {
  const pathname = currentAppPath(path.split(/[?#]/)[0])
  if (pathname === '/') return 'Home'
  if (pathname === '/shows') return 'Shows'
  if (pathname.startsWith('/shows/')) return 'Show'
  if (pathname === '/profile') return 'My Shows'
  const section = PROFILE_PAGES.find(([path]) => pathname === path || pathname.startsWith(`${path}/`))
  if (section) return section[1]
  if (pathname.startsWith('/profile/')) return 'Profile'
  if (pathname.startsWith('/member/')) return 'Community profile'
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

/** How long a restore waits for the page to grow tall enough to hold the saved position. */
const RESTORE_WAIT_MS = 2000
const MEMBER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate'] as const

/**
 * Puts the page back at a saved position. What it belongs to may still be loading or streaming in, so this waits (at
 * most two seconds) until the page is tall enough, then scrolls once; when it never is, it scrolls as far as it can.
 * One scroll only, so a list that loads more near its end is never walked down. A touch, wheel, pointer or key from
 * the member, or another Back, cancels it.
 */
export function restoreScroll(top: number) {
  const started = performance.now()
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const type of MEMBER_INPUT) window.removeEventListener(type, stop)
  }
  for (const type of MEMBER_INPUT) window.addEventListener(type, stop, { passive: true })
  const attempt = () => {
    const reachable = document.documentElement.scrollHeight - window.innerHeight
    if (reachable < top && performance.now() - started < RESTORE_WAIT_MS) {
      frame = requestAnimationFrame(attempt)
      return
    }
    stop()
    window.scrollTo({ top, behavior: 'instant' })
  }
  // Two frames first, so the content that has arrived is laid out.
  frame = requestAnimationFrame(() => { frame = requestAnimationFrame(attempt) })
}

/**
 * Saves `snapshot(scrollY)` when the page is left: unmounted by an in-app navigation, or hidden by a reload or an app
 * switch. The scroll position is the last one the member scrolled to, read before the next page resets it: a layout effect, because
 * its cleanup runs before the new page scrolls to its top, while an effect's may run after that scroll was already reported.
 */
export function useSaveOnLeave(key: string, snapshot: (scrollY: number) => unknown, enabled = true) {
  useLayoutEffect(() => {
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

/**
 * What this page remembered when the member left it, if they came back with Back, and an empty memory otherwise. The
 * memory, with the scroll position, is saved again when the page is left. Pair it with `useReturnedScroll`.
 */
export function useReturnMemory(key: string): PageMemory {
  const [memory] = useState<PageMemory>(() => new Map(Object.entries(
    (typeof window === 'undefined' ? null : listState.take<Record<string, unknown>>(key, cameBackHere())) ?? {},
  )))
  const snapshot = useCallback((scrollY: number) => ({ ...Object.fromEntries(memory), scrollY }), [memory])
  useSaveOnLeave(key, snapshot)
  return memory
}

/** Puts a remembered scroll position back, once, when `ready` says the content is there. */
export function useReturnedScroll(memory: PageMemory, ready = true) {
  const [remembered] = useState(() => memory.get('scrollY'))
  const pending = useRef(typeof remembered === 'number' ? remembered : null)
  useEffect(() => {
    if (!ready || pending.current === null) return
    restoreScroll(pending.current)
    pending.current = null
  }, [ready])
}
