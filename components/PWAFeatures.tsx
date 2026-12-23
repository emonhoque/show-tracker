'use client'

import { usePWAFeatures } from '@/lib/usePWAFeatures'
import { RefreshCw } from 'lucide-react'

interface PWAFeaturesProps {
  onRefresh?: () => void
}

export function PWAFeatures({ onRefresh }: PWAFeaturesProps) {
  const { isPWA, pullToRefreshState } = usePWAFeatures(onRefresh)

  if (!isPWA) return null

  return (
    <>
      {/* Pull to refresh indicator: decorative, and never intercepts a tap on the header beneath it */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 right-0 z-50 flex items-center justify-center transition-[transform,opacity] duration-(--motion-base) motion-reduce:transition-none"
        style={{
          transform: `translateY(${Math.max(0, pullToRefreshState.pullDistance - 60)}px)`,
          opacity: pullToRefreshState.pullDistance > 20 ? 1 : 0
        }}
      >
        <div className="bg-card rounded-full p-3 shadow-lg border">
          <RefreshCw
            className={`w-6 h-6 text-muted-foreground transition-transform duration-(--motion-base) motion-reduce:transition-none ${
              pullToRefreshState.isRefreshing ? 'animate-spin' : ''
            }`}
            style={{
              transform: `rotate(${pullToRefreshState.pullDistance * 2}deg)`
            }}
          />
        </div>
      </div>
    </>
  )
}
