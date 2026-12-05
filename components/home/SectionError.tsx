'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { ErrorState } from '@/components/ui/state-panel'

/** A section whose data could not be loaded. Retry re-runs the server reads for the whole page. */
export function SectionError({ title, description }: { title: string; description: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <ErrorState
      title={title}
      description={description}
      retryLabel={pending ? 'Retrying…' : 'Try again'}
      onRetry={pending ? undefined : () => startTransition(() => router.refresh())}
    />
  )
}
