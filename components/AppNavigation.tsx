'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, House, Music, User } from 'lucide-react'
import { AccountMenu } from '@/components/AccountMenu'
import { BrandMark } from '@/components/BrandMark'
import { GlobalSearchButton, GlobalSearchProvider } from '@/components/GlobalSearch'
import type { AccountIdentity } from '@/lib/auth/account'
import { isLegalPath, isUiKitPath } from '@/lib/supabase/public-paths'
import { DEMO_REPOSITORY_URL, DEMO_UI } from '@/lib/demo/presentation'
import { cn } from '@/lib/utils'

const destinations = [
  { href: '/', label: 'Home', icon: House },
  { href: '/shows', label: 'Shows', icon: CalendarDays },
  { href: '/music', label: 'Music', icon: Music },
  { href: '/profile', label: 'Profile', icon: User },
] as const

export function AppNavigation({ member, copyrightYear, children }: {
  member: AccountIdentity | null
  copyrightYear: number
  children: React.ReactNode
}) {
  const pathname = usePathname()
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return children
  if (isUiKitPath(pathname)) return children
  // The privacy policy and terms of service are public pages with their own frame (app/(legal)/layout.tsx).
  if (isLegalPath(pathname)) return children

  return (
    <GlobalSearchProvider>
      <div className="app-shell flex flex-col">
        {/* First stop for keyboard and screen-reader users (WCAG 2.4.1). Every page's <main> carries id="main-content". */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-[calc(0.75rem+env(safe-area-inset-top,0px))] focus:z-50 focus:rounded-chip focus:bg-primary-fill focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <GlobalHeader pathname={pathname} member={member} />
        <div className="min-w-0 flex-1">{children}</div>
        <footer className="shrink-0 border-t border-border px-4 py-3 text-center text-xs/4 text-muted-foreground">
          <p className="font-semibold">Show Tracker</p>
          {DEMO_UI ? (
            <p>Public demo with fictional data · <a href={DEMO_REPOSITORY_URL} className="underline underline-offset-4 hover:text-foreground">Source on GitHub</a></p>
          ) : (
            <p>EDM Adoption Clinic · {copyrightYear}</p>
          )}
        </footer>
        <MobileNavigation pathname={pathname} />
      </div>
    </GlobalSearchProvider>
  )
}

function GlobalHeader({ pathname, member }: { pathname: string; member: AccountIdentity | null }) {
  return (
    <header
      data-slot="app-navigation"
      className="sticky top-0 z-40 border-b bg-card pt-[env(safe-area-inset-top,0px)]"
    >
      <div className="mx-auto flex h-14 max-w-[var(--app-content-width)] items-center justify-between gap-3.5 pl-[max(16px,env(safe-area-inset-left,0px))] pr-[max(16px,env(safe-area-inset-right,0px))] lg:h-16">
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex min-h-[var(--control-height)] shrink-0 items-center gap-2 whitespace-nowrap text-[1.0625rem] font-extrabold tracking-[-0.035em] text-foreground lg:gap-2.5"
          >
            <BrandMark className="size-[1.625rem] lg:size-7" />
            Show Tracker
          </Link>
          {DEMO_UI && (
            // Demo Mode (TD-01b): a quiet, persistent marker that everything here is fictional; it leads to Reset demo.
            <Link href="/profile/settings/account" title="Demo: fictional data. Reset it in Settings."
              aria-label="Demo with fictional data. Open Settings to reset the demo."
              className="inline-flex h-6 shrink-0 items-center rounded-chip border border-border px-2 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground hover:bg-accent hover:text-foreground">
              Demo
            </Link>
          )}
        </div>
        <nav aria-label="Primary" className="mx-auto hidden items-center gap-1 lg:flex">
          {destinations.map(({ href, label, icon: Icon }) => {
            const isCurrent = pathname === href
            const isActive = isCurrent || (href !== '/' && pathname.startsWith(`${href}/`))
            return (
              <Link
                key={href}
                href={href}
                aria-current={isCurrent ? 'page' : isActive ? 'location' : undefined}
                className={cn(
                  'inline-flex min-h-[var(--control-height)] items-center gap-1.5 rounded-chip px-3 text-[0.8125rem] font-semibold transition-colors',
                  isActive
                    ? 'bg-accent font-extrabold text-selected-foreground'
                    : 'text-text-subtle hover:bg-accent hover:text-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={isActive ? 2.2 : 1.6} />
                {label}
              </Link>
            )
          })}
        </nav>
        <div className="flex shrink-0 items-center gap-1">
          <GlobalSearchButton responsiveLabel />
          <AccountMenu
            displayName={member?.displayName ?? null}
            avatarUrl={member?.avatarUrl ?? null}
            avatarSize={32}
            triggerClassName="grid size-[var(--control-height)] shrink-0 place-items-center hover:bg-accent"
          />
        </div>
      </div>
    </header>
  )
}

function MobileNavigation({ pathname }: { pathname: string }) {
  return (
    <nav
      aria-label="Primary"
      data-slot="app-navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-card pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] lg:hidden"
    >
      {destinations.map(({ href, label, icon: Icon }) => {
        const isCurrent = pathname === href
        const isActive = isCurrent || (href !== '/' && pathname.startsWith(`${href}/`))
        return (
          <Link
            key={href}
            href={href}
            aria-current={isCurrent ? 'page' : isActive ? 'location' : undefined}
            className={cn(
              'focus-inset flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[0.6875rem] leading-[1.15]',
              isActive ? 'font-extrabold text-primary' : 'font-medium text-text-subtle hover:text-foreground',
            )}
          >
            <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={isActive ? 2.4 : 1.6} />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}

/** The primary shell bars: pinned top bar at every width and bottom destinations below 1024px. The UI Kit theme workshop renders it too. */
export function PrimaryNavigation({ pathname, member }: { pathname: string; member: AccountIdentity | null }) {
  return (
    <>
      <GlobalHeader pathname={pathname} member={member} />
      <MobileNavigation pathname={pathname} />
    </>
  )
}
