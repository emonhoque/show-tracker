'use client'

import { Skeleton } from '@/components/ui/skeleton'

export function ReleaseCardSkeleton({ layout = 'row' }: { layout?: 'row' | 'tile' }) {
  return (
    <div className="release-card" data-layout={layout === 'tile' ? 'tile' : undefined} aria-hidden="true">
      <Skeleton className="release-art" />
      <div className="release-body">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3.5 w-3/5" />
        <div className="release-meta">
          <Skeleton className="h-3.5 w-24 max-w-full" />
        </div>
      </div>
      <Skeleton className="music-spotify-action size-[var(--action-control-size)] rounded-control" />
    </div>
  )
}
