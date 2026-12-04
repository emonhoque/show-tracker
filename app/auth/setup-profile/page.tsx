import { redirect } from 'next/navigation'
import { AppearancePicker } from '@/components/AppearancePicker'
import { safeNextPath } from '@/lib/auth/redirect'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { ProfileForm } from './ProfileForm'

export default async function SetupProfile({ searchParams }: PageProps<'/auth/setup-profile'>) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const { next: requested } = await searchParams
  const next = safeNextPath(typeof requested === 'string' ? requested : null)
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const { data: profile } = await supabase.from('profiles')
    .select('display_name, avatar_url')
    .eq('id', user.id)
    .maybeSingle()

  return (
    <>
      <h1 className="text-2xl font-semibold">Set up your profile</h1>
      {profile ? (
        <div className="space-y-6">
          <p className="text-sm text-muted-foreground">
            Tell the rest of the group who you are, and pick how Show Tracker looks for you. You can change either later from Profile settings.
          </p>
          <div className="space-y-3">
            <h2 className="text-lg font-semibold">Profile</h2>
            <ProfileForm displayName={profile.display_name} avatarUrl={profile.avatar_url ?? ''} next={next} />
          </div>
          <div className="border-t pt-6">
            <AppearancePicker description="Pick a color theme and light, dark, or system appearance. This follows you across devices." />
          </div>
        </div>
      ) : (
        <p role="alert">Your member profile is unavailable. Contact an administrator if this persists.</p>
      )}
    </>
  )
}
