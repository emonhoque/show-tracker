'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { House, MicVocal, Music, Tent, TicketCheck, User, type LucideIcon } from 'lucide-react'
import { AccountMenu } from '@/components/AccountMenu'
import { OpenCompanions } from '@/components/companion/AlsoOn'
import { isCompanionPath, useCompanionNavState, type CompanionEntry } from '@/components/companion/useCompanionNav'
import { LaunchLanding } from '@/components/companion/LaunchLanding'
import { BrandMark } from '@/components/BrandMark'
import { LaunchSplashMeasure } from '@/components/launch-splash/LaunchSplashMeasure'
import { usePageMotion } from '@/components/usePageMotion'
import { TABS_QUERY } from '@/lib/profile-overview'
import { keepTabsReady, pressTab } from '@/lib/tabs-ahead'
import { GlobalSearchButton, GlobalSearchProvider } from '@/components/GlobalSearch'
import type { AccountIdentity } from '@/lib/auth/account'
import type { CompanionNavEvent } from '@/lib/companion/navigation'
import { isLegalPath, isUiKitPath } from '@/lib/supabase/public-paths'
import { DEMO_REPOSITORY_URL, DEMO_UI } from '@/lib/demo/presentation'
import { cn } from '@/lib/utils'
import { EASE, MOTION, prefersReducedMotion } from '@/lib/motion'
import { useInstalledMode } from '@/lib/install/use-install'
import { BackToTop } from '@/components/BackToTop'
import { usePendingPathname } from '@/lib/navigation-history'
import type { ActiveTab } from '@/lib/page-motion'
import { RecentlyViewedProvider } from '@/components/search/RecentlyViewed'

type Destination = { href: string; label: string; icon: LucideIcon; companion?: boolean }

const destinations: readonly Destination[] = [
  { href: '/', label: 'Home', icon: House },
  { href: '/shows', label: 'Shows', icon: TicketCheck },
  { href: '/music', label: 'Music', icon: Music },
  { href: '/profile', label: 'Profile', icon: User },
]

const companionIcons: Record<CompanionEntry['kind'], LucideIcon> = { show: MicVocal, festival: Tent }

/**
 * The four permanent destinations, and the conditional companion entry (FT-0172, FT-0174) as a fifth while a show or festival
 * the member plans to attend is on (DEC-624). It sits in the middle, third of five (after Home and Shows, before Music and Profile), and never adds a second tab.
 */
export function destinationsWith(entry: CompanionEntry | null): readonly Destination[] {
  if (!entry) return destinations
  return [...destinations.slice(0, 2), { href: entry.href, label: entry.label, icon: companionIcons[entry.kind], companion: true }, ...destinations.slice(2)]
}

/** The bar's active tab, or -1 on a page that belongs to none of them (a group, the admin area). */
function activeIndex(pathname: string, entry: CompanionEntry | null) {
  return destinationsWith(entry).findIndex((destination) => activeState(pathname, destination, entry !== null).isActive)
}

function activeTab(pathname: string, entry: CompanionEntry | null): ActiveTab | null {
  const index = activeIndex(pathname, entry)
  if (index < 0) return null
  const destination = destinationsWith(entry)[index]
  return { key: destination.companion ? 'companion' : destination.href, index }
}

function activeState(pathname: string, destination: Destination, hasEntry: boolean) {
  const onCompanion = hasEntry && isCompanionPath(pathname)
  if (destination.companion) return { isCurrent: pathname === destination.href, isActive: onCompanion }
  const isCurrent = pathname === destination.href
  // While the companion entry is shown, a companion page belongs to it, not to Shows; without it, Shows keeps /shows/<x>/day.
  const isActive = isCurrent || (!onCompanion && destination.href !== '/' && pathname.startsWith(`${destination.href}/`))
  return { isCurrent, isActive }
}

export function AppNavigation({ member, companion = [], renderedAt = 0, copyrightYear, exploreAvailable = false, children }: {
  member: AccountIdentity | null
  /** Explore Show Tracker has a published guide for this member (WS-K); until then its menu entry is not shown. */
  exploreAvailable?: boolean
  companion?: CompanionNavEvent[]
  renderedAt?: number
  copyrightYear: number
  children: React.ReactNode
}) {
  const pathname = usePathname()
  // The tab the member has just chosen is marked at once, while its page is still on the way.
  const pending = usePendingPathname()
  const chosen = pending ?? pathname
  const { entry, open } = useCompanionNavState(companion, renderedAt, member !== null)
  const content = usePageMotion<HTMLDivElement>(pathname, activeTab(pathname, entry))
  const router = useRouter()
  const signedIn = member !== null
  useEffect(() => (signedIn ? keepTabsReady(router) : undefined), [signedIn, pathname, router])
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return children
  if (isUiKitPath(pathname)) return children
  // The privacy policy and terms of service are public pages with their own frame (app/(legal)/layout.tsx).
  if (isLegalPath(pathname)) return children

  return (
    <RecentlyViewedProvider accountId={member?.id ?? null}>
    <GlobalSearchProvider>
      <div className="app-shell flex flex-col">
        {/* First stop for keyboard and screen-reader users (WCAG 2.4.1). Every page's <main> carries id="main-content". */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-[calc(0.75rem+env(safe-area-inset-top,0px))] focus:z-50 focus:rounded-chip focus:bg-primary-fill focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <LaunchLanding events={companion} signedIn={member !== null} />
        <GlobalHeader pathname={pathname} chosen={chosen} waiting={pending !== null} member={member} entry={entry} exploreAvailable={exploreAvailable} />
        {/* FT-0273: lets the installed app's launch animation find the header logo (inert after the first document). */}
        <LaunchSplashMeasure />
        {/* Held sideways, a phone's notch takes more than the pages' own 16px at one side: the rest is added here. */}
        <div ref={content} className="min-w-0 flex-1 pl-[max(0px,env(safe-area-inset-left,0px)-16px)] pr-[max(0px,env(safe-area-inset-right,0px)-16px)]"><OpenCompanions.Provider value={open}>{children}</OpenCompanions.Provider></div>
        <AppFooter copyrightYear={copyrightYear} />
        <MobileNavigation pathname={pathname} chosen={chosen} entry={entry} memberId={member?.id ?? null} />
        <BackToTop />
      </div>
    </GlobalSearchProvider>
    </RecentlyViewedProvider>
  )
}

/**
 * A website's footer: the installed app has none, at any width. The media queries keep it out of the first paint; the hook then takes
 * it out of the page, and covers an iOS Home Screen app that only says so through `navigator.standalone`.
 */
function AppFooter({ copyrightYear }: { copyrightYear: number }) {
  if (useInstalledMode()) return null
  return (
    <footer className="shrink-0 border-t border-border px-4 py-3 text-center text-xs/4 text-muted-foreground [@media(display-mode:standalone)]:hidden [@media(display-mode:window-controls-overlay)]:hidden">
      <p className="font-semibold">Show Tracker</p>
      {DEMO_UI ? (
        <p>Public demo with fictional data · <a href={DEMO_REPOSITORY_URL} className="underline underline-offset-4 hover:text-foreground">Source on GitHub</a></p>
      ) : (
        <p>EDM Adoption Clinic · {copyrightYear}</p>
      )}
    </footer>
  )
}

/** The tab of the page on screen leads to its top, as in any app. A page opened from it, or another view of it, is a navigation. */
function toTop(event: MouseEvent, isCurrent: boolean) {
  if (!isCurrent || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
}

/** A tab's page is asked for when the finger or the mouse button goes down, not when it lifts, and not merely because the tab is on screen. */
function pressed(href: string, memberId: string | null, isCurrent: boolean) {
  return { prefetch: false, onPointerDown: isCurrent ? undefined : () => pressTab(href, memberId, window.matchMedia(TABS_QUERY).matches) } as const
}

function GlobalHeader({ pathname, chosen = pathname, waiting = false, member, entry = null, exploreAvailable = false }: { pathname: string; chosen?: string; waiting?: boolean; member: AccountIdentity | null; entry?: CompanionEntry | null; exploreAvailable?: boolean }) {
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
          {destinationsWith(entry).map((destination) => {
            const { href, label, icon: Icon } = destination
            const { isActive } = activeState(chosen, destination, entry !== null)
            const shown = activeState(pathname, destination, entry !== null)
            return (
              <Link
                key={destination.companion ? 'companion' : href}
                href={href}
                {...pressed(href, member?.id ?? null, shown.isCurrent)}
                onClick={(event) => toTop(event, shown.isCurrent)}
                aria-current={shown.isCurrent ? 'page' : shown.isActive ? 'location' : undefined}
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
            profileHref={member?.profileHref ?? null}
            username={member?.username ?? null}
            showExplore={exploreAvailable}
            avatarSize={32}
            triggerClassName="grid size-[var(--control-height)] shrink-0 place-items-center hover:bg-accent"
          />
        </div>
      </div>
      {/* A page that takes longer than 0.4 seconds: a thin line that never says how far it is, because nobody knows. The page's name is
          announced when it arrives. */}
      {waiting && <span aria-hidden="true" data-nav-progress />}
    </header>
  )
}

/**
 * The companion tab arrives and leaves with a short grow or shrink (WS-M), so the other tabs move over instead of jumping. The
 * entry is kept for one transition after it ends so it has something to shrink; the first render never animates, and with
 * reduced motion the tab simply appears or goes. Eligibility itself is never delayed: `entry` is the truth, `shown` only lags
 * the removal by one transition. Returns what to render and the element to animate.
 */
function useCompanionTabMotion(entry: CompanionEntry | null) {
  const [kept, setKept] = useState<CompanionEntry | null>(entry)
  // Remembering the latest entry while it exists is a state adjustment during render, not an effect.
  if (entry && entry !== kept) setKept(entry)
  const nav = useRef<HTMLElement>(null)
  const before = useRef<CompanionEntry | null>(entry)
  const shown = entry ?? kept
  useEffect(() => {
    const was = before.current
    before.current = entry
    const element = nav.current?.querySelector<HTMLElement>('[data-companion-tab]') ?? null
    const canAnimate = element !== null && typeof element.animate === 'function' && !prefersReducedMotion()
    if (entry) {
      if (!was && canAnimate) element.animate([{ flexGrow: 0, opacity: 0 }, { flexGrow: 1, opacity: 1 }], { duration: MOTION.slow, easing: EASE.emphasized })
      return
    }
    if (!was) return
    if (!canAnimate) { queueMicrotask(() => setKept(null)); return }
    const leave = element.animate([{ flexGrow: 1, opacity: 1 }, { flexGrow: 0, opacity: 0 }], { duration: MOTION.slow, easing: EASE.emphasized, fill: 'forwards' })
    const done = () => setKept(null)
    leave.onfinish = done
    leave.oncancel = done
    return () => { leave.onfinish = null; leave.oncancel = null; leave.cancel() }
  }, [entry])
  return { shown, nav }
}

function MobileNavigation({ pathname, chosen = pathname, entry = null, memberId = null }: { pathname: string; chosen?: string; entry?: CompanionEntry | null; memberId?: string | null }) {
  const { shown, nav } = useCompanionTabMotion(entry)
  // The tabs render with the lingering entry; the indicator follows the real one and glides to its new place.
  const items = destinationsWith(shown)
  const barItems = destinationsWith(entry)
  const current = activeIndex(chosen, entry)
  // The companion entry marks itself with its raised circle, so the indicator only fades out when it arrives there.
  const showIndicator = current >= 0 && !barItems[current].companion
  return (
    <nav
      ref={nav}
      aria-label="Primary"
      data-slot="app-navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-card pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] lg:hidden"
    >
      {/* One indicator for the whole bar: it glides to the active tab, straight across any tabs in between (Home to Profile),
          instead of each tab switching its own mark on and off. Reduced motion moves it at once. */}
      <span aria-hidden="true" data-nav-indicator className="pointer-events-none absolute left-[env(safe-area-inset-left,0px)] right-[env(safe-area-inset-right,0px)] top-0 h-[3px]">
        <span
          className={cn(
            'block h-full transition-[transform,opacity,width] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            showIndicator ? 'opacity-100' : 'opacity-0',
          )}
          style={{ width: `${100 / barItems.length}%`, transform: `translateX(${Math.max(current, 0) * 100}%)` }}
        >
          <span className="mx-auto block h-full w-9 rounded-b-full bg-primary-fill" />
        </span>
      </span>
      {items.map((destination) => {
        const { href, label, icon: Icon } = destination
        const { isActive } = activeState(chosen, destination, shown !== null)
        const onScreen = activeState(pathname, destination, shown !== null)
        return (
          <Link
            key={destination.companion ? 'companion' : href}
            href={href}
            data-companion-tab={destination.companion ? '' : undefined}
            {...pressed(href, memberId, onScreen.isCurrent)}
            onClick={(event) => toTop(event, onScreen.isCurrent)}
            aria-current={onScreen.isCurrent ? 'page' : onScreen.isActive ? 'location' : undefined}
            className={cn(
              'focus-inset flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[0.6875rem] leading-[1.15] transition-colors duration-200 motion-reduce:transition-none',
              isActive ? 'font-extrabold text-primary' : 'font-medium text-text-subtle hover:text-foreground',
              destination.companion && '[overflow-x:clip]',
            )}
          >
            {destination.companion ? (
              // The same element in both states, so the change between them is an animation: on the companion page the entry is
              // the member's own accent as a solid circle with the accent's contrast colour for the icon, slightly larger than
              // the other tabs and raised above the bar (a negative top margin, so the bar keeps its height; a small bottom margin keeps the ring clear of the label); anywhere else it
              // is a plain icon like the other tabs. The ring is the bar's own colour, a gap between the circle and the bar's
              // edge. Reduced motion changes it at once.
              <span
                aria-hidden="true"
                data-companion-circle={isActive ? 'active' : 'idle'}
                className={cn(
                  'box-border grid shrink-0 place-items-center rounded-full transition-[width,height,padding,margin-top,margin-bottom,background-color,color,box-shadow] duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] motion-reduce:transition-none',
                  isActive
                    ? '-mt-9 mb-2 size-12 bg-primary-fill p-3 text-primary-foreground shadow-[0_0_0_2px_var(--card),0_0_0_4px_var(--primary),0_0_0_6px_var(--card),0_6px_14px_-4px_rgb(0_0_0/0.35)]'
                    : 'mt-0 mb-0 size-5 bg-transparent p-0 text-inherit shadow-[0_0_0_0_var(--card),0_0_0_0_var(--primary),0_0_0_0_var(--card),0_0_0_0_rgb(0_0_0/0)]',
                )}
              >
                <Icon className="size-full" strokeWidth={isActive ? 2 : 1.6} />
              </span>
            ) : (
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-5 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] motion-reduce:transition-none',
                  isActive ? 'scale-110' : 'scale-100',
                )}
                strokeWidth={isActive ? 2.4 : 1.6}
              />
            )}
            {label}
          </Link>
        )
      })}
    </nav>
  )
}

/** The primary shell bars: pinned top bar at every width and bottom destinations below 1024px. The UI Kit theme workshop renders it too. */
export function PrimaryNavigation({ pathname, member, entry = null }: { pathname: string; member: AccountIdentity | null; entry?: CompanionEntry | null }) {
  return (
    <>
      <GlobalHeader pathname={pathname} member={member} entry={entry} />
      <MobileNavigation pathname={pathname} entry={entry} />
    </>
  )
}
