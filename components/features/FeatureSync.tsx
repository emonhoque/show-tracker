'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useFeatures } from '@/components/features/FeatureVisibility'

/** Not more often than this when somebody comes back to the app. */
const RETURN_GAP_MS = 60_000
/** How often a full administrator's open page asks: what they turn on for themselves on one device is there on the others. */
export const ADMIN_EVERY_MS = 15_000
/** A page nobody touched for this long stops asking until somebody does. */
const IDLE_MS = 5 * 60_000

/**
 * Keeps an open page in step with Access Management (DEC-1087). A feature that was turned on or off, or a preview its administrator chose on another
 * device, is there or gone without a reload: the frame and the page are read again, and what somebody is typing stays. Every member's device asks when
 * they come back to the app; an administrator's also asks while the page is open. Nothing depends on it: a feature that is off refuses by itself.
 */
export function FeatureSync({ administrator }: { administrator: boolean }) {
  const router = useRouter(), off = useFeatures().off.join(), here = useRef(off)
  useEffect(() => { here.current = off }, [off])
  const asked = useRef(0), running = useRef(false)
  /** The answer the page was last read again for. Once is enough, also when the page cannot be brought in step with it. */
  const readFor = useRef<string | null>(null)

  useEffect(() => {
    const check = async () => {
      if (running.current || document.visibilityState !== 'visible' || navigator.onLine === false) return
      running.current = true
      asked.current = Date.now()
      try {
        const response = await fetch('/api/profile/features', { cache: 'no-store' })
        const answer = (response.ok ? await response.json() : {}) as { off?: unknown }
        const there = Array.isArray(answer.off) ? answer.off.join() : null
        if (there === null) return
        if (there === here.current) readFor.current = null
        else if (readFor.current !== there) { readFor.current = there; router.refresh() }
      } catch {
        // Without a connection nothing changes; the next time asks again.
      } finally { running.current = false }
    }
    asked.current = Date.now()
    let touchedAt = Date.now()
    const gap = administrator ? 1_000 : RETURN_GAP_MS
    const back = () => { touchedAt = Date.now(); if (document.visibilityState === 'visible' && Date.now() - asked.current >= gap) void check() }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    window.addEventListener('online', back)
    const stop = () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); window.removeEventListener('online', back) }
    if (!administrator) return stop
    const touched = () => { const idle = Date.now() - touchedAt > IDLE_MS; touchedAt = Date.now(); if (idle) void check() }
    const timer = setInterval(() => { if (Date.now() - touchedAt <= IDLE_MS) void check() }, ADMIN_EVERY_MS)
    for (const type of ['pointerdown', 'keydown', 'scroll'] as const) window.addEventListener(type, touched, { passive: true })
    return () => { stop(); clearInterval(timer); for (const type of ['pointerdown', 'keydown', 'scroll'] as const) window.removeEventListener(type, touched) }
  }, [administrator, router])
  return null
}
