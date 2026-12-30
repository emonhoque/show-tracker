import type { Metadata } from 'next'
import { FeaturePage } from '@/components/features/FeaturePage'
import { CompanionHub } from '@/components/companion/CompanionHub'
import { readSharedCompanionNav } from '@/lib/auth/account'
import { PageAnswers } from '@/lib/page-answers.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import '../shows/shows.css'
import '@/components/companion/companion.css'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export const metadata: Metadata = { title: 'Today' }

// The companion hub (FT-0171): where the navigation's one companion entry leads when several shows or festivals are on at
// once, and an honest empty page when none is. Signed-out requests are sent to sign in by proxy.ts.
// The list is read on the server, from the same request-scoped read the navigation shell already made, so the page does not
// ask the browser to fetch what the server just had (the session is still verified with the Auth server here).
export default async function CompanionPage() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)
  return <PageAnswers reads={[]}><FeaturePage feature="concert_day"><CompanionHub initialEvents={await readSharedCompanionNav()} /></FeaturePage></PageAnswers>
}
