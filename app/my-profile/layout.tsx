import type { Metadata } from 'next'
import { sectionTitle } from '@/lib/page-title'

// My Profile is a client page, so its browser title is set here (DEC-395); every other Profile page sets its own.
export const metadata: Metadata = { title: sectionTitle('My Profile') }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
