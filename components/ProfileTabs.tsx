'use client'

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

export function ProfileTabs() {
  const pathname = usePathname()

  return (
    <nav aria-label="Profile" className="profile-tabs">
      {TABS.map(({ href, label, icon: Icon }) => {
        const isActive = href === '/my-profile'
          ? pathname === '/my-profile'
          : pathname === href || pathname.startsWith(`${href}/`)

        return (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? 'page' : isActive ? 'location' : undefined}
            className={`profile-tab ${isActive ? 'profile-tab-active' : ''}`}
          >
            <Icon aria-hidden="true" className="w-4 h-4" />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
