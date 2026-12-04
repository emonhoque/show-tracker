'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Ticket, BarChart3, Trophy, ShoppingBag, Settings } from 'lucide-react'

const TABS = [
  { href: '/my-profile', label: 'My Shows', icon: Ticket },
  { href: '/my-profile/merch', label: 'Merch', icon: ShoppingBag },
  { href: '/my-profile/badges', label: 'Badges', icon: Trophy },
  { href: '/my-profile/recap', label: 'Recap', icon: BarChart3 },
  { href: '/my-profile/settings', label: 'Settings', icon: Settings },
] as const

/** `activePath` overrides the current route; only the dev-only UI Kit uses it. */
export function ProfileTabs({ activePath }: { activePath?: string } = {}) {
  const currentPath = usePathname()
  const pathname = activePath ?? currentPath
  const activeRef = useRef<HTMLAnchorElement>(null)

  // Bring the active tab into view when the scrollable tab strip doesn't fit
  // all five subsections (e.g. mobile widths) -- otherwise Recap/Settings
  // can land off-screen with no indication the tab exists.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pathname])

  return (
    <nav aria-label="Profile" className="profile-tabs app-page-header">
      {TABS.map(({ href, label, icon: Icon }) => {
        const isActive = href === '/my-profile'
          ? pathname === '/my-profile'
          : pathname === href || pathname.startsWith(`${href}/`)

        return (
          <Link
            key={href}
            href={href}
            ref={isActive ? activeRef : undefined}
            aria-current={pathname === href ? 'page' : isActive ? 'location' : undefined}
            className={`profile-tab ${isActive ? 'profile-tab-active' : ''}`}
          >
            {/* Text-only on mobile so all five destinations fit at typical
                phone widths; icons return once there's room at desktop. */}
            <Icon aria-hidden="true" className="hidden lg:inline-flex w-4 h-4" />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
