import Link from '@/components/PressLink'
import { ArrowLeft } from 'lucide-react'
import { BrandMark } from '@/components/BrandMark'
import { LegalLinks } from '@/components/LegalLinks'
import { Button } from '@/components/ui/button'
import { DEMO_UI } from '@/lib/demo/presentation'
import './legal.css'

// The privacy policy and terms of service. Anyone can read them without signing in (LEGAL_PATHS in
// lib/supabase/public-paths.ts), including the identity providers that review the application, so they render outside
// the member shell (AppNavigation) and hold no member data. "/" is the one way back: Home for a member, sign-in for
// anyone else (proxy.ts).
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="legal-layout">
      <header className="legal-header">
        <p className="inline-flex items-center gap-2 font-bold"><BrandMark className="size-6" />Show Tracker</p>
        <Button asChild variant="link" className="min-h-9">
          <Link href="/"><ArrowLeft aria-hidden="true" /> Back to Show Tracker</Link>
        </Button>
      </header>
      <main id="main-content" tabIndex={-1}>{children}</main>
      <footer className="legal-footer">
        <LegalLinks />
        <p>{DEMO_UI ? 'Show Tracker public demo' : 'EDM Adoption Clinic'}</p>
      </footer>
    </div>
  )
}
