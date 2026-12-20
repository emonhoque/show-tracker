import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { MerchCardSkeleton } from '@/components/MerchCardSkeleton'
import { Skeleton } from '@/components/ui/skeleton'
import '@/components/detail/detail.css'

/*
 * V2.1.6: while a page's first request is out, the page holds the shape of what is about to arrive instead of a lone
 * spinner. Each is decorative (aria-hidden) inside one polite status region that names the page, so a screen reader hears
 * one short message, and each is about as tall as the finished page's first screen so nothing below it jumps.
 */

/** `tall` holds a screen's height (V2.1.5 layout stability): the footer stays below the fold until the page arrives. */
function Region({ label, tall = false, children }: { label: string; tall?: boolean; children: React.ReactNode }) {
  return (
    <div role="status" className={tall ? 'detail-flow content-start min-h-dvh' : 'detail-flow content-start min-h-[50dvh]'}>
      <span className="sr-only">{label}…</span>
      <div aria-hidden="true" className="detail-flow">{children}</div>
    </div>
  )
}

function MastheadSkeleton({ figures = 3 }: { figures?: number }) {
  return (
    <div className="detail-header" data-figures="">
      <Skeleton className="detail-art" />
      <div className="detail-identity space-y-2">
        <Skeleton className="h-8 w-48 max-w-full rounded-chip" />
        <Skeleton className="h-4 w-32 rounded-chip" />
      </div>
      <div className="detail-actions"><Skeleton className="h-11 w-full max-w-72 rounded-control" /></div>
      <div className="detail-figures">
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: figures }, (_, index) => <Skeleton key={index} className="h-12 rounded-control" />)}
        </div>
      </div>
    </div>
  )
}

export function MyShowsLoading() {
  return (
    <Region label="Loading your shows" tall>
      <MastheadSkeleton />
      <Skeleton className="h-14 rounded-card" />
      <ShowCardSkeleton compact />
      <ShowCardSkeleton compact />
    </Region>
  )
}

export function BadgesLoading() {
  return (
    <Region label="Loading your badges">
      <Skeleton className="h-52 rounded-card" />
      <Skeleton className="h-10 rounded-control" />
      <div className="ach-grid">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-44 rounded-card" />)}</div>
    </Region>
  )
}

export function RecapLoading() {
  return (
    <Region label="Loading your Recap">
      <Skeleton className="h-10 w-full rounded-control" />
      <Skeleton className="h-72 rounded-card" />
      <Skeleton className="h-6 w-32 rounded-chip" />
      <Skeleton className="h-28 rounded-card" />
      <Skeleton className="h-28 rounded-card" />
    </Region>
  )
}

export function MerchLoading() {
  return (
    <Region label="Loading your merch" tall>
      <Skeleton className="h-24 rounded-card" />
      <Skeleton className="h-11 rounded-control" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => <MerchCardSkeleton key={index} />)}
      </div>
    </Region>
  )
}

export function ShowsLoading() {
  return (
    <Region label="Loading shows">
      <Skeleton className="h-12 rounded-control" />
      <ShowCardSkeleton />
      <ShowCardSkeleton />
      <ShowCardSkeleton />
    </Region>
  )
}
