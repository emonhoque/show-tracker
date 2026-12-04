'use client'

import { Music } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'

interface ReleaseEmptyStateProps {
  days: number
  weeks?: number
}

export function ReleaseEmptyState({ days, weeks = 0 }: ReleaseEmptyStateProps) {
  const range = weeks > 0 ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'}` : `${days} days`

  return (
    <Card>
      <CardContent className="p-6 text-center">
        <Music className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
        <h3 className="text-lg font-medium mb-2">No recent releases</h3>
        <p className="text-muted-foreground mb-4">
          No new releases from tracked artists in the last {range}.
        </p>
        <p className="text-sm text-muted-foreground">
          Add some artists to the community pool to see their latest releases here!
        </p>
      </CardContent>
    </Card>
  )
}
