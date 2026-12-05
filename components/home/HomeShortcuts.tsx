import Link from 'next/link'
import { BarChart3, Ticket, Trophy } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'

/**
 * Mobile quick access to three Profile sections (same destinations and icons as the Profile tabs).
 * Shows and Music are not repeated: the bottom navigation already has them. Hidden from 1024px,
 * where the desktop navigation and dashboard are unchanged.
 */
const shortcuts = [
  { href: '/my-profile', label: 'My Shows', icon: Ticket },
  { href: '/my-profile/badges', label: 'Badges', icon: Trophy },
  { href: '/my-profile/recap', label: 'Recap', icon: BarChart3 },
] as const

export function HomeShortcuts() {
  return (
    <nav aria-label="Profile shortcuts" className="home-shortcuts">
      {shortcuts.map(({ href, label, icon: Icon }) => (
        <ActionButton key={href} asChild className="home-shortcut">
          <Link href={href}>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </Link>
        </ActionButton>
      ))}
    </nav>
  )
}
