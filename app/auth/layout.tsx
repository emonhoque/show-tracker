import type { Metadata } from 'next'
import { BrandMark } from '@/components/BrandMark'
import { LegalLinks } from '@/components/LegalLinks'
import './auth.css'

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-layout">
      <p className="flex flex-col items-center gap-1.5 text-[1.0625rem] font-extrabold tracking-[-0.035em]"><BrandMark className="size-12" />Show Tracker</p>
      {children}
      <LegalLinks />
    </main>
  )
}
