import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Alert } from '@/components/ui/alert'
import { getGoogleAvatar } from '@/lib/auth/google-avatar'
import { safeNextPath } from '@/lib/auth/redirect'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthScreen } from '../AuthScreen'
import { LeaveSetup } from '../LeaveSetup'
import { OnboardingFlow } from '../OnboardingFlow'
import { ProfileForm } from './ProfileForm'

export const metadata: Metadata = { title: 'Set Up Profile' }

export default async function SetupProfile({ searchParams }: PageProps<'/auth/setup-profile'>) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const { next: requested } = await searchParams
  const next = safeNextPath(typeof requested === 'string' ? requested : null)
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const { data: profile } = await supabase.from('profiles')
    .select('display_name, avatar_url, username')
    .eq('id', user.id)
    .maybeSingle()

  const title = 'Set up your profile'
  const description = 'Choose how your group sees you. You can change this in Settings.'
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
      <ProfileForm displayName={profile.display_name} avatarUrl={profile.avatar_url} username={profile.username}
        googleAvatarUrl={profile.avatar_url ? null : getGoogleAvatar(user)} next={next} />
    </OnboardingFlow>
  )
}
