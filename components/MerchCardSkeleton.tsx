'use client'

import { Skeleton } from '@/components/ui/skeleton'
import './merch.css'

export function MerchCardSkeleton() {
  return (
    <div className="merch-card" aria-hidden="true">
      <Skeleton className="w-full aspect-square rounded-none" />
      <div className="merch-card-body">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3.5 w-1/2" />
        <Skeleton className="h-5 w-20 rounded-md" />
        <Skeleton className="h-4 w-16 mt-1" />
      </div>
    </div>
  )
}
