'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@/components/ui/toast'
import type { FeedItem } from '@/lib/notifications/feed'
import { nextPollDelay, WAKE_GAP_MS } from '@/lib/notifications/poll-schedule'

/*
 * The signed-in member's unread count, kept fresh for the account menu, and the in-app toast for a notification that arrives
 * while Show Tracker is open (FT-0227). The page brings the first count; then one cheap request while the page is visible, every minute and
 * when the tab regains focus, never while hidden. Only notifications that arrive after the page loaded are announced, so opening the app never replays old
 * ones (the count says what is waiting). Achievements are not announced here: the unlock celebration already is. The toast
 * is polite, never takes focus, and never stacks more than three at once.
 */

interface NotificationsContextValue {
  unread: number
  /** The Notification Center reports the count the server gave after a change. */
  setUnread: (count: number) => void
  refresh: () => void
  /** Notifications that arrived while the page was open and have not been announced yet. */
  announced: FeedItem[]
  clearAnnounced: () => void
}

const NotificationsContext = createContext<NotificationsContextValue>({ unread: 0, setUnread: () => {}, refresh: () => {}, announced: [], clearAnnounced: () => {} })

export const useNotifications = () => useContext(NotificationsContext)

const MAX_TOASTS = 3

export function NotificationsProvider({ enabled, unread: counted = null, readAt = 0, children }: {
  enabled: boolean
  /** The count the layout read (lib/notifications/unread.server.ts), and when, by the server's clock. Null: this asks for it at once. */
  unread?: number | null
  readAt?: number
  children: ReactNode
}) {
  const [unread, setUnread] = useState(counted ?? 0)
  // The server drew the shell again (sign-in, a refreshed page): its count is the newer one.
  const [drawn, setDrawn] = useState(readAt)
  if (drawn !== readAt) { setDrawn(readAt); if (counted !== null) setUnread(counted) }
  const brought = counted !== null
  const [announce, setAnnounce] = useState<FeedItem[]>([])
  const seenAt = useRef((readAt ? new Date(readAt) : new Date()).toISOString())
  const inFlight = useRef(false)
  const lastInput = useRef(0)
  const lastCheck = useRef(0)
  const emptyChecks = useRef(0)

  const refresh = useCallback(async () => {
    if (!enabled || inFlight.current || document.visibilityState === 'hidden') return
    inFlight.current = true
    lastCheck.current = Date.now()
    try {
      const since = seenAt.current
      const response = await fetch(`/api/notifications?filter=unread&limit=10&since=${encodeURIComponent(since)}`, { cache: 'no-store' })
      if (!response.ok) return
      const body = await response.json() as { items: FeedItem[]; unread: number }
      setUnread(body.unread)
      emptyChecks.current = body.items.length ? 0 : emptyChecks.current + 1
      if (body.items.length) {
        seenAt.current = body.items.reduce((latest, item) => (item.at > latest ? item.at : latest), since)
        setAnnounce((current) => [...current, ...body.items.filter((item) => item.category !== 'achievements')])
      }
    } catch {
      // A failed check changes nothing; the next one tries again.
    } finally {
      inFlight.current = false
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    lastInput.current = Date.now()
    let timer: number | undefined
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { void refresh().finally(schedule) }, nextPollDelay(Date.now() - lastInput.current, emptyChecks.current))
    }
    if (brought) lastCheck.current = Date.now()
    const first = window.setTimeout(() => { if (!brought) void refresh(); schedule() }, 0)
    const wake = () => {
      if (document.visibilityState !== 'visible') return
      lastInput.current = Date.now()
      if (Date.now() - lastCheck.current < WAKE_GAP_MS) return
      emptyChecks.current = 0
      void refresh()
      schedule()
    }
    const touched = () => { lastInput.current = Date.now() }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    for (const type of ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const) window.addEventListener(type, touched, { passive: true })
    return () => {
      window.clearTimeout(first)
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      for (const type of ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const) window.removeEventListener(type, touched)
    }
  }, [enabled, refresh, brought])

  const clearAnnounced = useCallback(() => setAnnounce([]), [])
  const value = useMemo<NotificationsContextValue>(
    () => ({ unread: enabled ? unread : 0, setUnread, refresh: () => { void refresh() }, announced: announce, clearAnnounced }),
    [enabled, unread, refresh, announce, clearAnnounced],
  )
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}

/** Mounted once inside the toast provider: announces what arrived while the page was open. */
export function NotificationToasts() {
  const { announced, clearAnnounced } = useNotifications()
  const { showToast } = useToast()
  useEffect(() => {
    if (!announced.length) return
    for (const item of announced.slice(0, MAX_TOASTS)) showToast({ title: item.title, description: item.body ?? undefined, type: 'info', duration: 8000 })
    if (announced.length > MAX_TOASTS) showToast({ title: `${announced.length - MAX_TOASTS} more notifications`, description: 'Open the Notification Center to read them.', type: 'info', duration: 8000 })
    clearAnnounced()
  }, [announced, clearAnnounced, showToast])
  return null
}
