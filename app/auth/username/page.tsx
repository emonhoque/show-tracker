import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Alert } from '@/components/ui/alert'
import { PLACEHOLDER_DISPLAY_NAME } from '@/lib/profile'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { onboardingReturnPath } from '@/lib/username'
import { AuthScreen } from '../AuthScreen'
import { LeaveSetup } from '../LeaveSetup'
import { UsernameForm } from './UsernameForm'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export const metadata: Metadata = { title: 'Choose a Username' }

// Username onboarding (MAINT-01, DEC-137). Members without a username are sent here by the proxy on their next page
// request; the username is the only thing asked here. The return destination is a same-origin path outside /auth and /api, so
// finishing can never lead back here. A member who already has a username is sent straight on.
export default async function ChooseUsername({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)

  const { next: requested } = await searchParams
  const next = onboardingReturnPath(typeof requested === 'string' ? requested : null)

  const { data: profile } = await supabase.from('profiles').select('username, display_name').eq('id', user.id).maybeSingle()
  if (profile?.username) redirect(next)

  const title = 'Choose your username'
  const description = 'Other members find your profile by it. It is not used to sign in.'
  if (!profile) {
    return (
      <AuthScreen title={title} description={description}>
        <Alert tone="danger">Your member profile is unavailable. Contact an administrator if this persists.</Alert>
        <LeaveSetup />
      </AuthScreen>
    )
  }
  return (
    <AuthScreen title={title} description={description}>
      <UsernameForm displayName={profile.display_name === PLACEHOLDER_DISPLAY_NAME ? '' : profile.display_name} next={next} />
      <LeaveSetup />
    </AuthScreen>
  )
}
