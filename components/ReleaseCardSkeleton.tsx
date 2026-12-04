'use client'

import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function ReleaseCardSkeleton() {
  return (
    <Card className="w-full mb-4">
      <CardContent className="p-4">
        {/* Mobile Layout Skeleton */}
        <div className="block md:hidden space-y-3">
          {/* Header with Title and Release Type */}
          <div className="flex justify-between items-start">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-6 w-16" />
          </div>

          {/* Album Art */}
          <div className="w-full max-w-xs mx-auto">
            <Skeleton className="w-full h-48 rounded-lg" />
          </div>

          {/* Artist and Release Details */}
          <div>
            <Skeleton className="h-6 w-1/2 mb-1" />
            <div className="flex items-center gap-4">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-16" />
            </div>
          </div>

          {/* Action Buttons */}
          <Skeleton className="w-full h-10" />
        </div>

        {/* Desktop Layout Skeleton */}
        <div className="hidden md:flex items-start gap-4">
          {/* Album Art */}
          <Skeleton className="w-24 h-24 rounded-lg flex-shrink-0" />

          {/* Main Content */}
          <div className="flex-1 min-w-0 space-y-3">
            {/* Header with Title and Release Type */}
            <div className="flex justify-between items-start">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-6 w-16 flex-shrink-0" />
            </div>

            {/* Artist and Release Details */}
            <div className="space-y-2">
              <Skeleton className="h-5 w-1/3" />
              <div className="flex items-center gap-4">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-16" />
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <Skeleton className="w-24 h-10 flex-shrink-0" />
        </div>
      </CardContent>
    </Card>
  )
}
