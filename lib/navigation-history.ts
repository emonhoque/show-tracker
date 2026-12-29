'use client'

// In-app return navigation (FC-048, QA-011). Records, for each page opened by an in-app link, the page it was opened
// from, so a detail page's Back control can return there (Home, My Shows, a member profile…) with the browser's own
// Back instead of always going to Shows; and tells a list page whether the member came back to it with Back, so it can
// put back what they were looking at. Everything stays in this tab (its history entries and sessionStorage) and holds paths only.
//
// The origin belongs to the history entry, not to the address: the same show opened twice in one visit has two origins. It is
// kept in the entry's own state, which survives a reload; the record by address covers an entry whose state was rewritten.

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { NAVIGATE_EVENT, type NavigateDetail } from '@/lib/navigation-event'
import { LeftAsContext, type PageMemory } from '@/lib/page-memory'
import type { NavigationStart } from '@/lib/page-motion'
import { LIST_STATE_PREFIX } from '@/lib/this-member'

const ORIGINS_KEY = 'show-tracker-return-origins'
const MAX_ORIGINS = 50
/** Where a history entry's own state keeps the page it was opened from. */
const ENTRY_ORIGIN = '__showTrackerOrigin'
/** A navigation that never arrives (a lost connection) stops being shown as on its way. */
const PENDING_LIMIT_MS = 10_000

let previous: string | null = null
let popPending = false
/** The entry the member is on, with the page it was opened from; null before the first page and between a Back and its page. */
let current: { path: string; pathname: string; from: string | null } | null = null
/** The navigation that has started and not arrived. A replacement (a redirect) takes over the origin of what it replaces. */
let intent: { type: 'push' | 'replace'; from: string; pathname: string } | null = null
let pendingPathname: string | null = null
let pendingTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const notify = () => { for (const listener of listeners) listener() }

/** The link that was pressed, and when: it keeps its pressed look until the page it leads to arrives (app/globals.css). */
let pressed: { link: Element; at: number } | null = null
/** How the newest navigation began (`navigationStart`). */
let start: NavigationStart = null
/** The app's own back arrows go back through the browser's history, which looks like any other Back: they are known by their press. */
const recentPress = (selector: string) => pressed !== null && performance.now() - pressed.at < 1000 && pressed.link.closest(selector) !== null
const PENDING_MARK = 'data-nav-pending'

function markPressedLink(pathname: string) {
  const link = pressed && performance.now() - pressed.at < 1000 ? pressed.link : null
  pressed = null
  // The bars mark the chosen tab instead.
  if (link instanceof HTMLAnchorElement && link.pathname === pathname && !link.closest('[data-slot="app-navigation"]')) link.setAttribute(PENDING_MARK, '')
}

function setPending(pathname: string | null) {
  clearTimeout(pendingTimer)
  for (const link of document.querySelectorAll(`[${PENDING_MARK}]`)) link.removeAttribute(PENDING_MARK)
  if (pathname !== null) pendingTimer = setTimeout(() => setPending(null), PENDING_LIMIT_MS)
  if (pathname === pendingPathname) return
  pendingPathname = pathname
  notify()
}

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
  notify()
}

/** The origin in the current history entry's own state: undefined when it holds none, null when the page has no origin. */
function entryOrigin(): string | null | undefined {
  const value = window.history.state?.[ENTRY_ORIGIN]
  return typeof value === 'string' ? currentAppPath(value) : value === null ? null : undefined
}

function writeEntryOrigin(from: string | null) {
  const state = window.history.state
  // Only on an entry the router has written: without its mark the router would reload the page on a later Back.
  if (!state?.__NA || state[ENTRY_ORIGIN] === from) return
  try { window.history.replaceState({ ...state, [ENTRY_ORIGIN]: from }, '') } catch { /* too many writes: the record by address remains */ }
}

/** The page the entry on screen was opened from. `pathname` is the page being rendered, which may be ahead of the address. */
function originOf(pathname: string): string | null {
  if (intent && pathname !== window.location.pathname) return intent.type === 'push' ? intent.from : current?.from ?? null
  const own = entryOrigin()
  if (own !== undefined) return own
  if (current?.pathname === window.location.pathname) return current.from
  return readOrigins()[here()] ?? null
}

function navigationType(): string | undefined {
  const entry = typeof performance !== 'undefined' ? performance.getEntriesByType?.('navigation')?.[0] : undefined
  return (entry as PerformanceNavigationTiming | undefined)?.type
}

/** Mounted once in the root layout. */
export function NavigationHistory() {
  const pathname = usePathname()

  useLayoutEffect(() => {
    const onPop = () => {
      popPending = true
      intent = null
      start = recentPress('[data-nav-back]') ? 'back' : null
      pressed = null
      const arriving = window.location.pathname
      setPending(current && current.pathname !== arriving ? arriving : null)
      if (current?.pathname !== arriving) current = null
    }
    const onNavigate = (event: Event) => {
      const { url, type } = (event as CustomEvent<NavigateDetail>).detail
      if (type === 'traverse') return
      const target = new URL(url, window.location.href).pathname
      popPending = false
      // A redirect of a page that has not arrived still arrives the way the member asked for it.
      if (type === 'push') start = recentPress('[data-nav-back]') ? 'back' : recentPress('[data-slot="app-navigation"]') ? 'tab' : 'push'
      else if (intent === null || pendingPathname === null) start = null
      // One that stayed on its page (a tab in the address) has arrived without this component seeing it.
      if (intent?.pathname === window.location.pathname) intent = null
      // The router drops an entry's own marks when it writes the entry again: put the origin back before leaving.
      if (current?.pathname === window.location.pathname && entryOrigin() === undefined) writeEntryOrigin(current.from)
      // A redirect before the page arrived: the page still comes from where the member was.
      intent = type === 'replace' && intent ? { ...intent, pathname: target } : { type, from: here(), pathname: target }
      setPending(target === window.location.pathname ? null : target)
      if (type === 'push' && target !== window.location.pathname) markPressedLink(target)
    }
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      pressed = link ? { link, at: performance.now() } : null
    }
    window.addEventListener('click', onClick, true)
    window.addEventListener('popstate', onPop)
    window.addEventListener(NAVIGATE_EVENT, onNavigate)
    return () => {
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('popstate', onPop)
      window.removeEventListener(NAVIGATE_EVENT, onNavigate)
    }
  }, [])

  // Before the browser paints, so the way back is named correctly in the page's first frame.
  useLayoutEffect(() => {
    const path = here()
    const arrived = intent
    intent = null
    setPending(null)
    let from: string | null
    if (previous === null || popPending) {
      // A document load, or a Back or Forward. A new visit has no page before it; anything else keeps what its entry says.
      const type = previous === null ? navigationType() : 'back_forward'
      const returning = type === 'reload' || type === 'back_forward'
      from = returning ? entryOrigin() ?? (entryOrigin() === null ? null : readOrigins()[path] ?? null) : null
      if (!returning) writeOrigins((origins) => { delete origins[path] })
    } else if (path === previous) {
      return
    } else {
      from = arrived?.type === 'replace' ? current?.from ?? null : arrived?.from ?? previous
      writeOrigins((origins) => {
        delete origins[path]
        if (from !== null) origins[path] = from
      })
      // The router leaves the page where it was when the new page's top is still in the window, which is behind the pinned
      // header. A page opens at its top; a return keeps its own position.
      if (window.scrollY > 0 && !window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' })
    }
    current = { path, pathname: window.location.pathname, from }
    writeEntryOrigin(from)
    notify()
  }, [pathname])

  // After the page's own effects, which may still ask whether this is a return (`cameBackHere`).
  useEffect(() => {
    popPending = false
    previous = here()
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

/** How the navigation that led to the page now arriving began, for the way it moves in (components/usePageMotion.ts). */
export const navigationStart = (): NavigationStart => start

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The in-app page this one was opened from, or null (a new visit, a shared link, server rendering). */
export function useReturnOrigin(): string | null {
  const pathname = usePathname()
  return useSyncExternalStore(subscribe, () => originOf(pathname), () => null)
}

/**
 * The address the member has chosen and that has not arrived yet, or null. For what answers a tap at once (the active tab);
 * what a screen reader is told stays with the page that is on screen.
 */
export function usePendingPathname(): string | null {
  return useSyncExternalStore(subscribe, () => pendingPathname, () => null)
}

/** The member's own pages under /profile, the longer address first. */
const PROFILE_PAGES = [
  ['/profile/goals/bucket-list', 'Bucket list'], ['/profile/goals', 'Goals'], ['/profile/passport', 'Passport'], ['/profile/badges', 'Badges'],
  ['/profile/recap', 'Recap'], ['/profile/merch', 'Merch'], ['/profile/spending', 'Spending'], ['/profile/settings', 'Settings'],
] as const

/** The name of the page a return goes to: the destination itself, so the control says where it leads. */
export function originLabel(path: string): string {
  const pathname = currentAppPath(path.split(/[?#]/)[0])
  if (pathname === '/') return 'Home'
  if (pathname === '/shows') return 'Shows'
  if (pathname === '/shows/history') return 'Past shows'
  if (/^\/shows\/[^/]+\/day$/.test(pathname)) return 'Concert Day'
  if (pathname.startsWith('/shows/')) return 'Show'
  if (pathname === '/profile') return 'My Shows'
  const section = PROFILE_PAGES.find(([path]) => pathname === path || pathname.startsWith(`${path}/`))
  if (section) return section[1]
  if (pathname.startsWith('/profile/')) return 'Profile'
  if (pathname.startsWith('/member/')) return 'Community profile'
  if (pathname.startsWith('/artists/')) return 'Artist'
  if (pathname.startsWith('/venues/')) return 'Venue'
  if (/^\/series\/[^/]+\/festival$/.test(pathname)) return 'Festival Mode'
  if (pathname.startsWith('/series/')) return 'Group'
  if (pathname.startsWith('/music')) return 'Music'
  if (pathname === '/notifications') return 'Notifications'
  if (pathname === '/companion') return 'Today'
  if (pathname === '/explore' || pathname.startsWith('/explore/')) return 'Explore'
  return 'Back'
}

/**
 * What a list page saves when it is left and puts back when the member returns to it with Back (FC-048, QA-011):
 * a small JSON value per page in this tab's sessionStorage. `take` returns it only when `cameBack` is true, and always
 * removes it.
 */
export const listState = {
  save(key: string, value: unknown) {
    try { window.sessionStorage.setItem(LIST_STATE_PREFIX + key, JSON.stringify(value)) } catch { /* unavailable */ }
  },
  take<T>(key: string, cameBack: boolean): T | null {
    try {
      const raw = window.sessionStorage.getItem(LIST_STATE_PREFIX + key)
      window.sessionStorage.removeItem(LIST_STATE_PREFIX + key)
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
  const position = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!enabled) return
    const onScroll = () => { position.current = window.scrollY }
    // Where the page stands before any scroll is read with its first frame: reading it here would lay the whole page out twice.
    const frame = position.current === null ? requestAnimationFrame(() => { position.current ??= window.scrollY }) : 0
    const save = () => listState.save(key, snapshot(position.current ?? window.scrollY))
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', save)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [key, snapshot, enabled])
}

/** The value this page saved when the member left it (`useSaveOnLeave`), if they came back with Back, and null otherwise. Read once. */
export function useLeftAs<T>(key: string): { left: T | null; /** False while nothing may be saved yet. */ known: boolean } {
  const around = useContext(LeftAsContext)
  const given = around?.pageKey === key ? around : null
  const [left] = useState(() => (given ? given.left as T | null : typeof window === 'undefined' ? null : listState.take<T>(key, cameBackHere())))
  return { left, known: given?.known ?? true }
}

/**
 * What this page remembered when the member left it, if they came back with Back, and an empty memory otherwise. The
 * memory, with the scroll position, is saved again when the page is left. Pair it with `useReturnedScroll`.
 */
export function useReturnMemory(key: string): PageMemory {
  const { left, known } = useLeftAs<Record<string, unknown>>(key)
  const [memory] = useState<PageMemory>(() => new Map(Object.entries(left ?? {})))
  const snapshot = useCallback((scrollY: number) => ({
    ...Object.fromEntries([...memory].map(([id, value]) => [id, value instanceof Set ? [...value] : value])), scrollY,
  }), [memory])
  useSaveOnLeave(key, snapshot, known)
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
