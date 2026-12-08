'use client'

import { ErrorState } from '@/components/ui/state-panel'

export default function ErrorPage({
  retry,
}: {
  retry: () => void
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex min-h-[60dvh] max-w-[var(--app-content-width)] flex-col items-center justify-center px-4 py-8"
    >
      <ErrorState
        title="This page could not be shown"
        titleAs="h1"
        description="Something went wrong while loading it."
        onRetry={() => retry()}
        className="w-full max-w-lg"
      />
    </main>
  )
}
