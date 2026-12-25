'use client'

import { Music } from 'lucide-react'
import { EmptyState } from '@/components/ui/state-panel'

export function ReleaseEmptyState({ range, tracking }: { range: string; tracking: 'none' | 'some' }) {
  return (
    <EmptyState
      icon={Music}
      title="No recent releases"
      description={tracking === 'none'
        ? 'No artists are tracked yet. Track artists to see their latest releases here.'
        : `No new releases from tracked artists in the last ${range}.`}
    />
  )
}
