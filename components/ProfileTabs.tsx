'use client'

import { useEffect, useRef } from 'react'
import Link from '@/components/PressLink'
import { usePathname } from 'next/navigation'
import { Ticket, BarChart3, BookHeart, DollarSign, ListChecks, Palette, Power, Trophy, ShoppingBag, Stamp, Target } from 'lucide-react'
import { useFeatures } from '@/components/features/FeatureVisibility'
import type { AvailableFeature } from '@/lib/feature-access'
import { featureVisible, type FeatureChoices, type FeatureId } from '@/lib/features'
import { revealTabbed } from '@/lib/reveal-tabbed'

/**
 * The member's own sections, in one order for both layouts (FT-0374): the tabs from 760px, and below that the list on the Profile
 * page (components/profile/ProfileSections), where a section's `key` finds its fact. My Shows is the Profile page itself there.
 * An optional feature's section carries its id and leaves both layouts while the member hides it (FT-0384), and every feature's section while it is off for them.
 * Studio holds the Journal's cards too, so while a member has Studio it stands where the Journal would.
 * Settings is not a section: it opens from the account menu on every page and from the gear beside the member's name.
 */
export const PROFILE_SECTIONS = [
  { href: '/profile', label: 'My Shows', icon: Ticket },
  { href: '/profile/passport', label: 'Passport', icon: Stamp, key: 'passport', available: 'passport' },
  { href: '/profile/journal', label: 'Journal', key: 'journal', feature: 'journal', icon: BookHeart },
  { href: '/profile/studio', label: 'Studio', key: 'studio', feature: 'studio', icon: Palette },
  { href: '/profile/badges', label: 'Badges', icon: Trophy, key: 'badges', available: 'badges' },
  { href: '/profile/goals', label: 'Goals', icon: Target, key: 'goals', feature: 'goals' },
  { href: '/profile/goals/bucket-list', label: 'Bucket list', icon: ListChecks, key: 'bucketList', feature: 'bucket_list' },
  { href: '/profile/recap', label: 'Recap', icon: BarChart3, key: 'recap', available: 'recap' },
  { href: '/profile/merch', label: 'Merch', icon: ShoppingBag, key: 'merch', feature: 'merch' },
  { href: '/profile/spending', label: 'Spending', icon: DollarSign, key: 'spending', feature: 'spending' },
] as const

export const shownSections = (choices: FeatureChoices, off: readonly AvailableFeature[]) => PROFILE_SECTIONS.filter((section) => !('available' in section && off.includes(section.available)) && (!('feature' in section)
  || (featureVisible(choices, section.feature satisfies FeatureId) && !(section.feature === 'journal' && featureVisible(choices, 'studio')))))

/** A section's own picture; what has no section in the profile is drawn as switched off. */
export const featureIcon = (id: AvailableFeature) => PROFILE_SECTIONS.find((section) => ('feature' in section && section.feature === id) || ('available' in section && section.available === id))?.icon ?? Power

/** The section a path belongs to: the longest address it starts with, so the bucket list is not also Goals. The Journal's pages are Studio's where that has them. */
function sectionOf(path: string, inStudio: boolean): string | null {
  const pathname = inStudio && /^\/profile\/journal(\/|$)/.test(path) ? '/profile/studio' : path
  return PROFILE_SECTIONS.map(({ href }) => href)
    .filter((href) => (href === '/profile' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0] ?? null
}

/** The dev-only UI Kit uses local navigation to preview each active state. */
export function ProfileTabs({ preview }: { preview?: { activePath: string; onSelect: (path: string) => void } } = {}) {
  const currentPath = usePathname()
  const pathname = preview?.activePath ?? currentPath
  const { choices, off } = useFeatures()
  const active = sectionOf(pathname, featureVisible(choices, 'studio'))
  const activeRef = useRef<HTMLAnchorElement>(null)

  // With large text the strip can still be wider than its space: keep the active tab in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pathname])

  return (
    <nav aria-label="Profile" className="profile-tabs app-page-header" onKeyUp={revealTabbed}>
      {shownSections(choices, off).map(({ href, label, icon: Icon }) => {
        const isActive = href === active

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
            <Icon aria-hidden="true" className="hidden lg:inline-flex w-4 h-4" />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
