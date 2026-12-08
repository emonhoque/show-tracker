import { ErrorState } from '@/components/ui/state-panel'

/** Full-page error for a page that cannot start because the member's profile did not load. */
export function ProfileLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto grid min-h-[60dvh] max-w-[var(--app-content-width)] place-items-center px-4 py-8">
      <h1 className="sr-only">Profile error</h1>
      <ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={onRetry} />
    </main>
  )
}
