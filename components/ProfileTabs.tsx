'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Ticket, BarChart3, Trophy, ShoppingBag, Settings, Stamp, Target } from 'lucide-react'
import { revealTabbed } from '@/lib/reveal-tabbed'

const TABS = [
  { href: '/profile', label: 'My Shows', icon: Ticket },
  { href: '/profile/merch', label: 'Merch', icon: ShoppingBag },
  { href: '/profile/badges', label: 'Badges', icon: Trophy },
  { href: '/profile/goals', label: 'Goals', icon: Target },
  { href: '/profile/passport', label: 'Passport', icon: Stamp },
  { href: '/profile/recap', label: 'Recap', icon: BarChart3 },
  { href: '/profile/settings', label: 'Settings', icon: Settings },
] as const

/** The dev-only UI Kit uses local navigation to preview each active state. */
export function ProfileTabs({ preview }: { preview?: { activePath: string; onSelect: (path: string) => void } } = {}) {
  const currentPath = usePathname()
  const pathname = preview?.activePath ?? currentPath
  const activeRef = useRef<HTMLAnchorElement>(null)

  // Bring the active tab into view when the scrollable tab strip doesn't fit
  // every subsection (e.g. mobile widths) -- otherwise Recap/Settings
  // can land off-screen with no indication the tab exists.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pathname])

  return (
    <nav aria-label="Profile" className="profile-tabs app-page-header" onKeyUp={revealTabbed}>
      {TABS.map(({ href, label, icon: Icon }) => {
        const isActive = href === '/profile'
          ? pathname === '/profile'
          : pathname === href || pathname.startsWith(`${href}/`)

        return (
          <Link
            key={href}
            href={preview ? '#' : href}
            prefetch={preview ? false : undefined}
            onClick={preview ? (event) => { event.preventDefault(); preview.onSelect(href) } : undefined}
            ref={isActive ? activeRef : undefined}
            aria-current={pathname === href ? 'page' : isActive ? 'location' : undefined}
            className={`profile-tab ${isActive ? 'profile-tab-active' : ''}`}
          >
            {/* Text-only on mobile so more destinations fit at typical
                phone widths; icons return once there's room at desktop. */}
            <Icon aria-hidden="true" className="hidden lg:inline-flex w-4 h-4" />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
