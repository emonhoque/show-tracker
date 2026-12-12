import type { Metadata } from 'next'
import { sectionTitle } from '@/lib/page-title'

// The Shows list is a client page, so its browser title is set here (DEC-395); show pages set their own.
export const metadata: Metadata = { title: sectionTitle('Shows') }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
