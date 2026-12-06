import { Building2, Flame, Handshake, Mic, ShoppingBag, Ticket } from 'lucide-react'
import type { ReactNode } from 'react'
import { BadgeMedal } from '@/components/BadgeMedal'
import { formatEarnedDate } from '@/lib/dashboard/format'
import type { BadgeCategory } from '@/lib/badge-definitions'
import type { DashboardBadge } from '@/lib/dashboard/types'

/** Same category glyphs the Badges page uses for badges without their own artwork. */
const categoryIcons: Record<BadgeCategory, ReactNode> = {
  attendance: <Ticket className="size-6" />,
  streaks: <Flame className="size-6" />,
  venues: <Building2 className="size-6" />,
  artists: <Mic className="size-6" />,
  social: <Handshake className="size-6" />,
  merch: <ShoppingBag className="size-6" />,
}

/** Earned badges only: the data layer reads the member's own earned rows, so nothing unearned can appear. */
export function RecentBadges({ badges }: { badges: DashboardBadge[] }) {
  if (badges.length === 0) return <p className="home-quiet">Badges you earn will show up here.</p>
  return (
    <ul className="home-list">
      {badges.map((badge) => (
        <li key={badge.key} className="home-badge-row">
          <BadgeMedal state="unlocked" compact secret={badge.secret} proxy={badge.secret} imageUrl={badge.imageUrl}
            fallback={categoryIcons[badge.category]} />
          <span className="home-row-body">
            <span className="home-row-title">{badge.name}</span>
            <span className="home-row-date">Earned <time dateTime={badge.earnedAt}>{formatEarnedDate(badge.earnedAt)}</time></span>
          </span>
        </li>
      ))}
    </ul>
  )
}
