'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, House, Music, User } from 'lucide-react'
import { AccountMenu } from '@/components/AccountMenu'
import { GlobalSearchButton, GlobalSearchProvider } from '@/components/GlobalSearch'
import type { AccountIdentity } from '@/lib/auth/account'
import { isUiKitPath } from '@/lib/supabase/public-paths'
import { cn } from '@/lib/utils'

const destinations = [
  { href: '/', label: 'Home', icon: House },
  { href: '/shows', label: 'Shows', icon: CalendarDays },
  { href: '/music', label: 'Music', icon: Music },
  { href: '/my-profile', label: 'Profile', icon: User },
] as const

export function AppNavigation({ member, children }: { member: AccountIdentity | null; children: React.ReactNode }) {
  const pathname = usePathname()
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return children
  if (isUiKitPath(pathname)) return children

  return (
    <GlobalSearchProvider>
    <div className="app-shell">
      {/* First stop for keyboard and screen-reader users (WCAG 2.4.1). Every page's <main> carries id="main-content". */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-chip focus:bg-primary-fill focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <PrimaryNavigation pathname={pathname} member={member} />
      {children}
    </div>
    </GlobalSearchProvider>
  )
}

/** The primary destinations bar: bottom on phones and tablets, top from 1024px. The UI Kit theme workshop renders it too. */
export function PrimaryNavigation({ pathname, member }: { pathname: string; member: AccountIdentity | null }) {
  return (
    <nav aria-label="Primary" data-slot="app-navigation" className="fixed inset-x-0 bottom-0 z-40 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:top-0 lg:bottom-auto lg:border-t-0 lg:border-b lg:pb-0">
      <div className="mx-auto flex max-w-[var(--app-content-width)] lg:h-16 lg:items-center lg:gap-2 lg:px-4">
        <Link href="/" className="mr-6 hidden shrink-0 font-bold lg:inline-flex">Show Tracker</Link>
        {destinations.map(({ href, label, icon: Icon }) => {
          const isCurrent = pathname === href
          const isActive = isCurrent || (href !== '/' && pathname.startsWith(`${href}/`))
          return (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent ? 'page' : isActive ? 'location' : undefined}
              className={cn(
                'focus-inset flex min-h-[52px] min-w-0 flex-1 items-center justify-center px-1 text-[0.6875rem] font-medium text-text-subtle lg:min-h-10 lg:rounded-chip lg:text-[0.8125rem]',
                isActive ? 'font-semibold text-primary lg:text-selected-foreground' : 'hover:text-foreground',
              )}
            >
              <span className={cn(
                'inline-flex flex-col items-center gap-0.5 px-1 py-1.5 lg:flex-row lg:gap-1.5 lg:rounded-chip lg:px-3 lg:py-2',
                isActive && 'lg:bg-accent',
              )}>
                <Icon aria-hidden="true" className="size-5 shrink-0 lg:size-4" strokeWidth={1.6} />
                {label}
              </span>
            </Link>
          )
        })}
        <GlobalSearchButton className="ml-2 hidden shrink-0 self-center lg:inline-flex" />
        <AccountMenu
          displayName={member?.displayName ?? null}
          avatarUrl={member?.avatarUrl ?? null}
          avatarSize={30}
          triggerClassName="ml-3 hidden size-[30px] shrink-0 lg:inline-flex"
        />
      </div>
    </nav>
  )
}
