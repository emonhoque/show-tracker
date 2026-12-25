'use client'

import { X } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { Button, IconButton } from '@/components/ui/button'
import type { NotificationItem } from '@/lib/achievements/present'
import './achievements.css'

const BADGES_PATH = '/profile/badges'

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
        <Button size="sm" variant="outline" onClick={() => onView(others ? BADGES_PATH : `${BADGES_PATH}?achievement=${encodeURIComponent(top.key)}`)}>
          View
        </Button>
        <IconButton label="Dismiss" size="icon-sm" onClick={onDismiss}>
          <X />
        </IconButton>
      </div>
    </div>
  )
}
