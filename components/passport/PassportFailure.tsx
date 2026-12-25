'use client'

import { useRouter } from 'next/navigation'
import { ErrorState } from '@/components/ui/state-panel'

export function PassportFailure() {
  const router = useRouter()
  return <ErrorState title="Could not load your Passport" description="Check your connection and try again." onRetry={() => router.refresh()} />
}
