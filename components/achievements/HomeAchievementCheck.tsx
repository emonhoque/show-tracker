'use client'

import { useEffect } from 'react'
import { requestHomeAchievementCheck } from '@/lib/achievements/client'

/**
 * Home's evaluation trigger (MAINT-12 §9): once the page is interactive, ask the app shell's notifier to evaluate the
 * member, at most once per tab in any two-minute window. Renders nothing.
 */
export function HomeAchievementCheck() {
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1))
    const cancel = window.cancelIdleCallback ?? window.clearTimeout
    const handle = idle(() => requestHomeAchievementCheck())
    return () => cancel(handle)
  }, [])
  return null
}
