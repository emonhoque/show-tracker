import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Alert } from '@/components/ui/alert'
import { getGoogleAvatar } from '@/lib/auth/google-avatar'
import { safeNextPath } from '@/lib/auth/redirect'
import { PLACEHOLDER_DISPLAY_NAME } from '@/lib/profile'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthScreen } from '../AuthScreen'
import { LeaveSetup } from '../LeaveSetup'
import { ProfileForm } from './ProfileForm'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

// One required screen (DEC-827): who the member is to the group. The look is part of the welcome, not of setup.
export const metadata: Metadata = { title: 'Set Up Profile' }

export default async function SetupProfile({ searchParams }: PageProps<'/auth/setup-profile'>) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)

  const { next: requested } = await searchParams
  const next = safeNextPath(typeof requested === 'string' ? requested : null)
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const { data: profile } = await supabase.from('profiles')
    .select('display_name, avatar_url, username, preferences:member_preferences(share_attendance_names)')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile) {
    return (
      <AuthScreen title="About you" description="How the group sees you. You can change all of it later.">
        <Alert tone="danger">Your member profile is unavailable. Contact an administrator if this persists.</Alert>
        <LeaveSetup />
      </AuthScreen>
    )
  }
  return (
    <AuthScreen title="About you" description="How the group sees you. You can change all of it later.">
      <ProfileForm displayName={profile.display_name === PLACEHOLDER_DISPLAY_NAME ? '' : profile.display_name}
        avatarUrl={profile.avatar_url} username={profile.username}
        googleAvatarUrl={profile.avatar_url ? null : getGoogleAvatar(user)}
        sharesName={[profile.preferences].flat()[0]?.share_attendance_names !== false} next={next} />
      <LeaveSetup />
    </AuthScreen>
  )
}
