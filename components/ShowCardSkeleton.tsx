export function ShowCardSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div data-slot="skeleton" aria-hidden="true" className="show-row motion-safe:animate-pulse" data-collapsed={compact ? '' : undefined}>
      <div className="show-poster" />
      <div className="show-info">
        <div className="show-summary space-y-2">
          <div className="h-5 w-4/5 rounded-chip bg-muted" />
          <div className="h-3 w-2/3 rounded-chip bg-muted" />
          <div className="h-3 w-1/2 rounded-chip bg-muted" />
        </div>
        {!compact && <div className="show-lineup h-12 w-full rounded-chip bg-muted" />}
        <div className="show-attendance">
          <div className="h-4 w-1/2 rounded-chip bg-muted" />
        </div>
        <div className="show-rsvp">
          <div className="h-8 w-52 max-w-full rounded-control bg-muted" />
        </div>
      </div>
    </div>
  )
}
