'use client'

import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function MerchCardSkeleton() {
  return (
    <Card className="w-full overflow-hidden">
      <CardContent className="p-0">
        {/* Image Skeleton */}
        <Skeleton className="w-full aspect-square rounded-none" />

        {/* Details Skeleton */}
        <div className="p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
            <Skeleton className="h-6 w-6 flex-shrink-0" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
          <div className="flex justify-between">
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
