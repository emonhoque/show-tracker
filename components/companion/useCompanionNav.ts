'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isWindowOpen } from '@/lib/companion/lifecycle'
import { COMPANION_REFRESH, type CompanionNavEvent } from '@/lib/companion/navigation'

/*
 * The conditional fifth navigation entry (FT-0172, FT-0174; DEC-624). The shell renders the member's companion windows from
 * the server; this hook decides on the browser's clock whether one is open, and asks the server again when the page regains
 * focus, every ten minutes while it is visible, and when something announces COMPANION_REFRESH (a saved RSVP: Going adds
 * the entry, any other answer removes it; nothing navigates). Several open companions share one entry that leads to the
 * companion hub: the bar never gains more than one tab.
 */

const MINUTE = 60_000
const REFETCH = 10 * MINUTE

// A minute clock shared by every subscriber. During server rendering and hydration it reads the time the server rendered.
let minute = Math.floor(Date.now() / MINUTE)
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
function subscribeClock(listener: () => void) {
  listeners.add(listener)
  // The module may have loaded long before this subscriber: catch up at once.
  const fresh = Math.floor(Date.now() / MINUTE)
  if (fresh !== minute) { minute = fresh; queueMicrotask(() => listeners.forEach((notify) => notify())) }
  if (!timer) {
    timer = setInterval(() => {
      const next = Math.floor(Date.now() / MINUTE)
      if (next !== minute) { minute = next; listeners.forEach((notify) => notify()) }
    }, 15_000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) { clearInterval(timer); timer = null }
  }
}

/** The current minute as a Date, updated on the shared clock (companion pages). */
export function useNow(): Date {
  const current = useSyncExternalStore(subscribeClock, () => minute, () => minute)
  return new Date(current * MINUTE)
}

export interface CompanionEntry {
  href: string
  label: string
  kind: 'show' | 'festival' | 'several'
}

export function companionEntry(events: readonly CompanionNavEvent[], now: Date): CompanionEntry | null {
  const open = events.filter((event) => isWindowOpen(event, now))
  if (open.length === 0) return null
  if (open.length > 1) return { href: '/companion', label: 'Today', kind: 'several' }
  const [event] = open
  return { href: event.href, label: event.kind === 'festival' ? 'Festival' : 'Concert', kind: event.kind }
}

/** Paths that belong to the companion entry rather than to Shows. */
export const isCompanionPath = (pathname: string) =>
  pathname === '/companion' || pathname.startsWith('/companion/') || /^\/shows\/[^/]+\/day\/?$/.test(pathname) || /^\/series\/[^/]+\/festival\/?$/.test(pathname)

export function useCompanionNav(initial: readonly CompanionNavEvent[], renderedAt: number, signedIn: boolean): CompanionEntry | null {
  const [events, setEvents] = useState<readonly CompanionNavEvent[]>(initial)
  // Only the newest read is applied: after quick RSVP changes an older, slower answer never brings back a stale entry.
  const latest = useRef(0)
  const currentMinute = useSyncExternalStore(subscribeClock, () => minute, () => Math.floor(renderedAt / MINUTE))

  const refresh = useCallback(async () => {
    const request = ++latest.current
    try {
      const response = await fetch('/api/companion', { headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok || request !== latest.current) return
      const body = await response.json() as { events?: CompanionNavEvent[] }
      if (request === latest.current && Array.isArray(body.events)) setEvents(body.events)
    } catch {
      // Offline or a failed read: keep what is shown.
    }
  }, [])

  useEffect(() => {
    if (!signedIn) return
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    const onChange = () => { void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(COMPANION_REFRESH, onChange)
    const interval = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, REFETCH)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(COMPANION_REFRESH, onChange)
      clearInterval(interval)
    }
  }, [refresh, signedIn])

  return signedIn ? companionEntry(events, new Date(currentMinute * MINUTE)) : null
}
