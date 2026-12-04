'use client'

import { Music } from 'lucide-react'
import { EmptyState } from '@/components/ui/state-panel'

interface ReleaseEmptyStateProps {
  days: number
  weeks?: number
}

export function ReleaseEmptyState({ days, weeks = 0 }: ReleaseEmptyStateProps) {
  const range = weeks > 0 ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'}` : `${days} days`

  return (
    <EmptyState
      icon={Music}
      title="No recent releases"
      description={`No new releases from tracked artists in the last ${range}. Add some artists to the community pool to see their latest releases here.`}
    />
  )
}
