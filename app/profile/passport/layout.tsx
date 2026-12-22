import type { Metadata } from 'next'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Passport') }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
