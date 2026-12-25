'use client'

import { useCallback, useState, useSyncExternalStore } from 'react'
import { useToast } from '@/components/ui/toast'
import { decodeLive, encodeLive, liveStorageKey } from '@/lib/companion/live'
import { failureText } from '@/lib/failure-text'

/*
 * Live Mode and the shared arrival, for one show or one festival day (FT-0320, MIG-087). Two things are kept apart on purpose:
 *   live     the compact layout this member chose with "I'm Here". Remembered on this device until the event's window closes, so it
 *            survives navigation, closing the app and opening it again, and it works offline.
 *   shared   the row friends can see (the green mark on the profile picture). Written to the server only while online. An
 *            offline check-in is never queued and never replayed: the layout switches, the arrival is not shared, and the page says so.
 * The clock never starts Live Mode. Undoing is one press, immediate, without a question.
 */

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const read = (showId: string) => { try { return window.localStorage.getItem(liveStorageKey(showId)) } catch { return null } }
const write = (showId: string, value: string | null) => {
  try {
    if (value === null) window.localStorage.removeItem(liveStorageKey(showId))
    else window.localStorage.setItem(liveStorageKey(showId), value)
  } catch {
    // Storage is blocked: Live Mode then lasts only for this page's session, through the server's arrival when online.
  }
  listeners.forEach((notify) => notify())
}

export interface ArrivalState {
  live: boolean
  /** Whether the server holds this member's arrival, so friends see the mark. */
  shared: boolean
  busy: boolean
  /** Why the arrival is not shared, in words, or null. */
  note: string | null
  checkIn: () => void
  undo: () => void
}

export function useArrival({ showId, viewerId, arrivals, closesAt, now, offline, onArrivals }: {
  showId: string
  viewerId: string
  arrivals: readonly string[]
  /** The companion window's end: the device forgets the check-in then. */
  closesAt: string
  now: Date
  /** Nothing can be written: the offline page or offline mode. */
  offline: boolean
  /** Apply a change of the member's own arrival to the page's data at once (optimistic). */
  onArrivals: (arrived: boolean) => void
}): ArrivalState {
  const { showToast } = useToast()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const raw = useSyncExternalStore(subscribe, () => read(showId), () => null)
  const remembered = decodeLive(raw, showId, now) !== null
  const shared = arrivals.includes(viewerId)
  const live = remembered || shared

  const send = useCallback(async (arrived: boolean) => {
    const response = await fetch(`/api/shows/${showId}/arrival`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ arrived }),
    })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error || 'Could not update your arrival.')
    }
  }, [showId])

  const checkIn = useCallback(() => {
    write(showId, encodeLive(showId, new Date(), closesAt))
    setFailed(false)
    if (offline) return
    onArrivals(true)
    setBusy(true)
    send(true).catch((error) => {
      // The layout stays (the member is here); only the sharing failed, and the page says so.
      onArrivals(false)
      setFailed(true)
      showToast({ title: 'Arrival not shared', description: failureText(error, 'Could not share your arrival.'), type: 'error', duration: 4000 })
    }).finally(() => setBusy(false))
  }, [showId, closesAt, offline, onArrivals, send, showToast])

  const undo = useCallback(() => {
    const wasShared = shared
    write(showId, null)
    setFailed(false)
    if (offline) return
    onArrivals(false)
    if (!wasShared) return
    setBusy(true)
    send(false).catch((error) => {
      // Still shared on the server: put the member back where the others see them, and say so.
      onArrivals(true)
      write(showId, encodeLive(showId, new Date(), closesAt))
      showToast({ title: 'Could not undo', description: failureText(error, 'Could not update your arrival.'), type: 'error', duration: 4000 })
    }).finally(() => setBusy(false))
  }, [shared, showId, closesAt, offline, onArrivals, send, showToast])

  const note = !live ? null
    : offline ? 'Offline. Friends can’t see you’ve arrived.'
      : failed || !shared ? 'Not shared. Friends can’t see you’ve arrived.' : null
  return { live, shared, busy, note, checkIn, undo }
}
