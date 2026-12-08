'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { X } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { Button, IconButton } from '@/components/ui/button'
import { subscribeAchievementChecks, type AchievementCheckOrigin } from '@/lib/achievements/client'
import type { NotificationItem } from '@/lib/achievements/present'
import { useIsClient } from '@/lib/hooks/browser-state'
import './achievements.css'

const VISIBLE_MS = 8000

/** A modal dialog is open, or a form has unsaved changes: the celebration waits (MAINT-12 §10). */
const busy = () =>
  !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], dialog[open]') ||
  document.documentElement.dataset.unsavedChanges === 'true'

/**
 * The unlock notification (MAINT-12 §10, R-13). Mounted once in the app shell; silent until a page asks for a check
 * (Home after it becomes interactive, the merch form after a save). The server delivers each award once across tabs and
 * devices; several awards consolidate into one notification, highest tier first. It sits in a polite live region,
 * never takes focus, waits while a dialog is open or a form has unsaved changes, and closes on its button, Escape
 * while focused, or after eight seconds unless hovered or focused. "View" opens the achievement on the Badges page.
 */
export function UnlockToast() {
  const mounted = useIsClient()
  const router = useRouter()
  const [pending, setPending] = useState<NotificationItem[] | null>(null)
  const [shown, setShown] = useState<NotificationItem[] | null>(null)
  const [held, setHeld] = useState(false)
  const inFlight = useRef(false)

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
      if (items?.length) setPending((current) => [...(current ?? []), ...items])
    } catch {
      // A failed check celebrates nothing; the awards stay recorded and appear on the Badges page.
    } finally {
      inFlight.current = false
    }
  }, [])

  useEffect(() => subscribeAchievementChecks((origin) => { void check(origin) }), [check])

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

/**
 * The notification's content, without the live region or the request: the app shell's notifier and the UI Kit render
 * the same element. Several awards consolidate: the most prestigious leads, the rest are counted.
 */
export function UnlockNotice({ items, onView, onDismiss, onHold }: {
  items: readonly NotificationItem[]
  onView: (href: string) => void
  onDismiss: () => void
  onHold?: (held: boolean) => void
}) {
  const top = items[0]
  const others = items.length - 1
  return (
    <div
      className="ach-toast"
      data-slot="achievement-toast"
      onMouseEnter={() => onHold?.(true)}
      onMouseLeave={() => onHold?.(false)}
      onFocus={() => onHold?.(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHold?.(false) }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onDismiss() } }}
    >
      {top.secret
        ? <AchievementMedal secret="earned" secretArtwork={top.secretArtwork} size={48} loading="eager" />
        : <AchievementMedal artKey={top.artworkKey} size={48} loading="eager" />}
      <div className="ach-text">
        <p className="ach-name">{others ? `${items.length} new achievements` : `Achievement earned: ${top.name}`}</p>
        <p className="ach-meta">
          {others ? `${top.name}, ${top.accomplishment}${others === 1 ? ` and ${items[1].name}` : ` and ${others} more`}` : top.accomplishment}
        </p>
      </div>
      <div className="ach-toast-actions">
        <Button size="sm" variant="outline" onClick={() => onView(others ? '/my-profile/badges' : `/my-profile/badges?achievement=${encodeURIComponent(top.key)}`)}>
          View
        </Button>
        <IconButton label="Dismiss" size="icon-sm" onClick={onDismiss}>
          <X />
        </IconButton>
      </div>
    </div>
  )
}
