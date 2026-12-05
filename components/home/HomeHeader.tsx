import Link from 'next/link'
import { User } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'

/**
 * Mobile-only branded header (Concept E2). It is the shared `.app-page-header` standard (sticky,
 * opaque `--card` surface, bottom border, safe-area insets, under 1024px), so it behaves like the
 * Shows, Music and Profile headers. From 1024px the fixed desktop navigation already carries the
 * brand and the account link, so this header is hidden (home.css). The greeting is not part of it.
 */
export function HomeHeader({ displayName, avatarUrl }: { displayName: string | null; avatarUrl: string | null }) {
  const known = Boolean(displayName || avatarUrl)
  return (
    <header className="app-page-header home-header">
      <Link href="/" className="home-brand">Show Tracker</Link>
      {/* Same destination and name as the desktop navigation's account link. */}
      <Link href="/my-profile/settings" aria-label="Profile settings" className="home-account">
        {known
          ? <Avatar name={displayName ?? ''} url={avatarUrl} size={32} className="text-xs" />
          : <span aria-hidden="true" className="home-account-fallback"><User /></span>}
      </Link>
    </header>
  )
}
