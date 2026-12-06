'use client'

import { ErrorState } from '@/components/ui/state-panel'

interface ReleaseErrorStateProps {
  error: string
  onRetry: () => void
}

export function ReleaseErrorState({ error, onRetry }: ReleaseErrorStateProps) {
  return <ErrorState title="Could not load releases" description={error} onRetry={onRetry} />
}
