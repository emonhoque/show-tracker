import type { Metadata } from 'next'
import { sectionTitle } from '@/lib/page-title'

// Goals & Passport is a client page, so its browser title is set here (DEC-395).
export const metadata: Metadata = { title: sectionTitle('Goals & Passport') }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
