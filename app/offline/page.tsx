import type { Metadata } from 'next'
import { OfflineShell } from '@/components/offline/OfflineShell'
import '../shows/shows.css'
import '@/components/companion/companion.css'

export const metadata: Metadata = { title: 'Saved shows' }

// The offline page (FT-0275). Built once, the same for everyone: force-static makes the root layout read no cookies or
// session here, so the stored page holds no member data. public/sw.js stores it (without credentials) with its scripts and
// serves it for any page when the network fails; the member's saved copy is read in the browser (components/offline).
// The proxy does not run for this address (proxy.ts).
export const dynamic = 'force-static'

export default function OfflinePage() {
  return <OfflineShell />
}
