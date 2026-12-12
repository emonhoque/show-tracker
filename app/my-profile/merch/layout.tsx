import type { Metadata } from 'next'
import { sectionTitle } from '@/lib/page-title'

// Merch is a client page, so its browser title is set here (DEC-395).
export const metadata: Metadata = { title: sectionTitle('My Merch') }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
