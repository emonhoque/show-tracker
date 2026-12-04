'use client'

import { ErrorState } from '@/components/ui/state-panel'

interface MerchErrorStateProps {
  error: string
  onRetry: () => void
}

export function MerchErrorState({ error, onRetry }: MerchErrorStateProps) {
  return <ErrorState title="Couldn't load your collection" description={error} onRetry={onRetry} />
}
