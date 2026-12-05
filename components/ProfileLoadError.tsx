import { ErrorState } from '@/components/ui/state-panel'

/** Full-page error for a page that cannot start because the member's profile did not load. */
export function ProfileLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center bg-background p-4">
      <ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={onRetry} />
    </div>
  )
}
