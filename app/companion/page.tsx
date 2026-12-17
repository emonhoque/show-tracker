import type { Metadata } from 'next'
import { CompanionHub } from '@/components/companion/CompanionHub'
import '../shows/shows.css'
import '@/components/companion/companion.css'

export const metadata: Metadata = { title: 'Today' }

// The companion hub (FT-0171): where the navigation's one companion entry leads when several shows or festivals are on at
// once, and an honest empty page when none is. Signed-out requests are sent to sign in by proxy.ts.
export default function CompanionPage() {
  return <CompanionHub />
}
