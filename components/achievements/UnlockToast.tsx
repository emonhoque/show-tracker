'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { handToBadgesPage, subscribeAchievementChecks, type AchievementCheckOrigin } from '@/lib/achievements/client'
import type { NotificationItem } from '@/lib/achievements/present'
import { useIsClient } from '@/lib/hooks/browser-state'
import { isModalBusy } from '@/lib/modal-busy'
import './achievements.css'

/** With the medals and the whole catalogue behind it, so it comes with the first award and not with every page. */
const UnlockNotice = dynamic(() => import('@/components/achievements/UnlockNotice').then((module) => module.UnlockNotice), { ssr: false })

const VISIBLE_MS = 8000
const BADGES_PATH = '/profile/badges'

/** A modal dialog is open, or a form has unsaved changes: the celebration waits (MAINT-12 §10). */
const busy = () => isModalBusy()

/**
 * The unlock notification (MAINT-12 §10, R-13). Mounted once in the app shell; silent until a page asks for a check
 * (Home after it becomes interactive, the merch form after a save). The server delivers each award once across tabs and
 * devices; several awards consolidate into one notification, highest tier first. It sits in a polite live region,
 * never takes focus, waits while a dialog is open or a form has unsaved changes, and closes on its button, Escape
 * while focused, or after eight seconds unless hovered or focused. "View" opens the achievement on the Badges page, where
 * a new award gets its full reveal. On that page itself the notice never shows: the page reveals the award instead.
 */
export function UnlockToast() {
  const mounted = useIsClient()
  const router = useRouter()
  const onBadges = usePathname() === BADGES_PATH
  const [pending, setPending] = useState<NotificationItem[] | null>(null)
  const [shown, setShown] = useState<NotificationItem[] | null>(null)
  const [held, setHeld] = useState(false)
  const inFlight = useRef(false)
  const available = useAvailable('badges')

  const check = useCallback(async (origin: AchievementCheckOrigin) => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const res = await fetch('/api/badges/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
        cache: 'no-store',
      })
      if (!res.ok) return
      const { items } = await res.json() as { items?: NotificationItem[] }
      if (items?.length && !handToBadgesPage()) setPending((current) => [...(current ?? []), ...items])
    } catch {
      // A failed check celebrates nothing; the awards stay recorded and appear on the Badges page.
    } finally {
      inFlight.current = false
    }
  }, [])

  // While badges are off nothing is evaluated; the first check after that announces everything new together.
  useEffect(() => subscribeAchievementChecks((origin) => { if (available) void check(origin) }), [check, available])

  // Show the pending celebration once nothing modal or unsaved is in the way.
  useEffect(() => {
    if (!pending?.length || shown) return
    const release = () => {
      if (busy()) return false
      setShown(pending)
      setPending(null)
      return true
    }
    if (release()) return
    const timer = window.setInterval(() => { if (release()) window.clearInterval(timer) }, 1000)
    return () => window.clearInterval(timer)
  }, [pending, shown])

  // The Badges page takes over whatever was waiting or showing.
  if (onBadges && (pending || shown)) { setPending(null); setShown(null) }

  // Auto-dismiss, paused while hovered or focused.
  useEffect(() => {
    if (!shown || held) return
    const timer = window.setTimeout(() => setShown(null), VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [shown, held])

  if (!mounted) return null
  const dismiss = () => { setShown(null); setHeld(false) }

  return (
    <div className="ach-toast-region" role="status" aria-live="polite" aria-atomic="true">
      {shown && shown.length > 0 && (
        <UnlockNotice
          items={shown}
          onHold={setHeld}
          onDismiss={dismiss}
          onView={(href) => { dismiss(); router.push(href) }}
        />
      )}
    </div>
  )
}
