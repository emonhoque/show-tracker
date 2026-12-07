import Link from 'next/link'
import { AccountMenu } from '@/components/AccountMenu'
import { GlobalSearchButton } from '@/components/GlobalSearch'

/**
 * Mobile-only branded header (Concept E2). It is the shared `.app-page-header` standard (sticky,
 * opaque `--card` surface, bottom border, safe-area insets, under 1024px), so it behaves like the
 * Shows, Music and Profile headers. From 1024px the fixed desktop navigation already carries the
 * brand and the account menu, so this header is hidden (home.css). The greeting is not part of it.
 */
export function HomeHeader({ displayName, avatarUrl }: { displayName: string | null; avatarUrl: string | null }) {
  return (
    <header className="app-page-header home-header">
      <Link href="/" className="home-brand">Show Tracker</Link>
      {/* The same account menu as the desktop navigation. Home is the only mobile page header that carries it. */}
      <div className="flex shrink-0 items-center gap-2">
        <GlobalSearchButton />
        <AccountMenu displayName={displayName} avatarUrl={avatarUrl} avatarSize={32} triggerClassName="home-account" />
      </div>
    </header>
  )
}
