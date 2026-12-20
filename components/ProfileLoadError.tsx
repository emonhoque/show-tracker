import { ErrorState } from '@/components/ui/state-panel'

/**
 * Full-page error for a page that cannot start because the member's profile did not load. `page` names the page, so the
 * message says what the member was opening and the recovery action is plainly a retry of that page.
 */
export function ProfileLoadError({ onRetry, page }: { onRetry: () => void; page?: string }) {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto grid min-h-[60dvh] max-w-[var(--app-content-width)] place-items-center px-4 py-8">
      <h1 className="sr-only">{page ? `${page} could not be opened` : 'Profile error'}</h1>
      <ErrorState title="Your profile could not be loaded"
        description={page ? `${page} needs your profile to open. Check your connection and try again.` : 'Check your connection and try again.'}
        onRetry={onRetry} />
    </main>
  )
}
