import { Skeleton } from '@/components/ui/skeleton'

function Loading({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

export function FeaturedSkeleton() {
  return (
    <Loading label="Loading your next show" className="home-skeleton-featured">
      <Skeleton className="h-[220px] rounded-card" />
    </Loading>
  )
}

export function RowsSkeleton({ label, rows, rowHeight }: { label: string; rows: number; rowHeight: number }) {
  return (
    <Loading label={label} className="home-list">
      {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className="rounded-card" style={{ height: rowHeight }} />)}
    </Loading>
  )
}

export function StatsSkeleton() {
  return (
    <Loading label="Loading your activity">
      <Skeleton className="h-[88px] rounded-card" />
    </Loading>
  )
}

export function ReleasesSkeleton() {
  return (
    <Loading label="Loading new music" className="release-tiles"><div className="release-grid">
      {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="aspect-square rounded-card" />)}
    </div></Loading>
  )
}
