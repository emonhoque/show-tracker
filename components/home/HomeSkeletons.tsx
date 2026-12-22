import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

function Loading({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

/** The lead card and the list beside it, at the size they usually are. */
export function PlansSkeleton() {
  return (
    <Loading label="Loading your next show" className="home-top">
      <Skeleton className="home-skeleton-lead" />
      <div className="home-skeleton-side" aria-hidden="true">
        <Skeleton className="h-6 w-40" />
        {[0, 1, 2].map((row) => <Skeleton key={row} className="h-20" />)}
      </div>
    </Loading>
  )
}

export function CommunitySkeleton() {
  return (
    <Loading label="Loading the next shows" className="home-community">
      {[0, 1, 2].map((show) => <Skeleton key={show} className="h-44" />)}
    </Loading>
  )
}

export function YearSkeleton() {
  return (
    <Loading label="Loading your activity" className="home-skeleton-year">
      <Skeleton className="h-6 w-32" />
      <Skeleton className="h-24" />
      <Skeleton className="h-28" />
    </Loading>
  )
}

export function ReleasesSkeleton() {
  return (
    <Loading label="Loading new music" className="release-tiles"><div className="release-grid">
      {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="home-skeleton-release" />)}
    </div></Loading>
  )
}
