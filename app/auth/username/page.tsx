import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Alert } from '@/components/ui/alert'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { onboardingReturnPath } from '@/lib/username'
import { AuthScreen } from '../AuthScreen'
import { LeaveSetup } from '../LeaveSetup'
import { OnboardingFlow } from '../OnboardingFlow'
import { UsernameForm } from './UsernameForm'

export const metadata: Metadata = { title: 'Choose a Username' }

// Username onboarding (MAINT-01, DEC-137). Members without a username are sent here by the proxy on their next page
// request; appearance comes first (it saves itself and Continue writes nothing), then the username, the only thing
// required here. The return destination is a same-origin path outside /auth and /api, so
// finishing can never lead back here. A member who already has a username is sent straight on.
export default async function ChooseUsername({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const { next: requested } = await searchParams
  const next = onboardingReturnPath(typeof requested === 'string' ? requested : null)

  const { data: profile } = await supabase.from('profiles').select('username').eq('id', user.id).maybeSingle()
  if (profile?.username) redirect(next)

  const title = 'Choose your username'
  const description = 'Your username is how other members find your profile. Choose one to continue.'
  if (!profile) {
    return (
      <AuthScreen onboarding title={title} description={description}>
        <Alert tone="danger">Your member profile is unavailable. Contact an administrator if this persists.</Alert>
        <LeaveSetup />
      </AuthScreen>
    )
  }
  return (
    <OnboardingFlow title={title} description={description} footer={<LeaveSetup />}>
      <UsernameForm next={next} />
    </OnboardingFlow>
  )
}
