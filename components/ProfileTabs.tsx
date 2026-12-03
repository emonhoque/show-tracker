'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Ticket, BarChart3, Trophy, ShoppingBag, Settings } from 'lucide-react'

const TABS = [
  { href: '/my-profile', label: 'Shows', icon: Ticket },
  { href: '/my-profile/merch', label: 'Merch', icon: ShoppingBag },
  { href: '/my-profile/badges', label: 'Badges', icon: Trophy },
  { href: '/my-profile/recap', label: 'Recap', icon: BarChart3 },
  { href: '/my-profile/settings', label: 'Settings', icon: Settings },
] as const

export function ProfileTabs() {
  const pathname = usePathname()

  return (
    <div className="border-b border-border bg-card">
      <div className="max-w-4xl mx-auto px-4">
        <nav aria-label="Profile" className="flex gap-1 -mb-px overflow-x-auto scrollbar-hide">
          {TABS.map(({ href, label, icon: Icon }) => {
            const isActive = href === '/my-profile'
              ? pathname === '/my-profile'
              : pathname === href || pathname.startsWith(`${href}/`)

            return (
              <Link
                key={href}
                href={href}
                aria-current={pathname === href ? 'page' : isActive ? 'location' : undefined}
                className={`flex items-center gap-1.5 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  isActive
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border'
                }`}
              >
                <Icon aria-hidden="true" className="w-4 h-4" />
                {label}
              </Link>
            )
          })}
        </nav>
      </div>
    </div>
  )
}
