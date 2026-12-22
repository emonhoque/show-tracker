'use client'

import { startTransition, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { planBoundaries } from '@/lib/dashboard/selection'
import type { Plan } from '@/lib/dashboard/types'

const LONGEST_WAIT = 2_147_000_000

/**
 * The time Home is drawn for. It starts at the server's, and moves only when something on the page changes with it (a
 * show opens, starts or ends, or a day passes), so there is no polling: one timer waits for the next of them while the page is on
 * screen, and a page that comes back (another application, a locked phone, no connection) catches up at once. When one has
 * passed, the rest of the page is read again as soon as there is a connection; until then the plans already here move on by themselves.
 */
export function useHomeClock(initial: string, plans: readonly Plan[]): Date {
  const router = useRouter()
  const served = Date.parse(initial)
  const [moved, setMoved] = useState(served)
  const now = Math.max(served, moved)
  const behind = useRef(false)
  const moments = planBoundaries(plans, new Date(now)).join()

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const catchUp = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      const at = Date.now()
      const waiting = moments ? moments.split(',').map(Number) : []
      if (waiting.some((moment) => moment > now && moment <= at)) {
        behind.current = true
        setMoved(at)
      }
      if (behind.current && navigator.onLine) {
        behind.current = false
        startTransition(() => router.refresh())
      }
      const next = waiting.find((moment) => moment > at)
      if (next) timer = setTimeout(catchUp, Math.min(next - at + 200, LONGEST_WAIT))
    }
    catchUp()
    document.addEventListener('visibilitychange', catchUp)
    window.addEventListener('pageshow', catchUp)
    window.addEventListener('online', catchUp)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', catchUp)
      window.removeEventListener('pageshow', catchUp)
      window.removeEventListener('online', catchUp)
    }
  }, [moments, now, router])

  return new Date(now)
}
