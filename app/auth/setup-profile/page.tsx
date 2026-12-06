import { redirect } from 'next/navigation'
import { AppearancePicker } from '@/components/AppearancePicker'
import { Alert } from '@/components/ui/alert'
import { getGoogleAvatar } from '@/lib/auth/google-avatar'
import { safeNextPath } from '@/lib/auth/redirect'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthScreen } from '../AuthScreen'
import { ProfileForm } from './ProfileForm'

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

  return (
    <AuthScreen onboarding title="Set up your profile"
      description="Choose how your group sees you and how Show Tracker looks on your devices. You can change both in Settings.">
      {profile ? (
        <ProfileForm displayName={profile.display_name} avatarUrl={profile.avatar_url} username={profile.username}
          googleAvatarUrl={profile.avatar_url ? null : getGoogleAvatar(user)} next={next}>
          <AppearancePicker variant="compact" />
        </ProfileForm>
      ) : (
        <Alert tone="danger">Your member profile is unavailable. Contact an administrator if this persists.</Alert>
      )}
    </AuthScreen>
  )
}
