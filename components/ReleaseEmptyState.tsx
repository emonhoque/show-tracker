'use client'

import { Music } from 'lucide-react'
import { EmptyState } from '@/components/ui/state-panel'

export function ReleaseEmptyState({ range }: { range: string }) {

  return (
    <EmptyState
      icon={Music}
      title="No recent releases"
      description={`No new releases from tracked artists in the last ${range}. Track more artists to see their latest releases here.`}
    />
  )
}
