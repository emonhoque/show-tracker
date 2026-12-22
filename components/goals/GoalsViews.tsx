'use client'

import Link from 'next/link'
import { segmentActiveClasses, segmentClasses, segmentedListClasses } from '@/components/ui/segmented-control'
import { cn } from '@/lib/utils'

const VIEWS = [
  { key: 'goals', label: 'Goals', href: '/profile/goals' },
  { key: 'bucket-list', label: 'Bucket list', href: '/profile/goals/bucket-list' },
] as const

/** Goals and the bucket list share one Profile tab: both are what the member hopes to do, and neither needs a tab of its own. */
export function GoalsViews({ current }: { current: (typeof VIEWS)[number]['key'] }) {
  return (
    <nav aria-label="Goals and bucket list" className={segmentedListClasses}>
      {VIEWS.map((view) => (
        <Link key={view.key} href={view.href} aria-current={view.key === current ? 'page' : undefined}
          className={cn(segmentClasses, view.key === current && segmentActiveClasses)}>{view.label}</Link>
      ))}
    </nav>
  )
}
