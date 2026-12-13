import type { Metadata } from 'next'
import { LegalLinks } from '@/components/LegalLinks'
import './auth.css'

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-layout">
      <p className="font-bold">Show Tracker</p>
      {children}
      <LegalLinks />
    </main>
  )
}
