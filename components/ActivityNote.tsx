'use client'

import { useEffect } from 'react'
import { onReturn } from '@/lib/return-to-app'

/** As the database keeps it (public.note_my_activity): asking sooner would change nothing. */
export const ACTIVITY_EVERY_MS = 15 * 60_000

/**
 * "Last active" (FT-0416): says that the member opened the app or came back to it, at most once in 15 minutes from this page. The database holds the same limit over all
 * devices. A page in the background says nothing, and neither does one that is only left open. Nothing depends on it: when it fails, the next return tries again.
 */
export function ActivityNote() {
  useEffect(() => {
    let noted = -Infinity, running = false
    const note = async () => {
      if (running || document.visibilityState !== 'visible' || navigator.onLine === false || Date.now() - noted < ACTIVITY_EVERY_MS) return
      running = true
      try { if ((await fetch('/api/profile/activity', { method: 'POST' })).ok) noted = Date.now() } catch { /* the next return */ } finally { running = false }
    }
    void note()
    return onReturn(() => void note())
  }, [])
  return null
}
