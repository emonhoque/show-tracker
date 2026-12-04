'use server'

import { redirect } from 'next/navigation'
import { getGoogleAvatar } from '@/lib/auth/google-avatar'
import { safeNextPath } from '@/lib/auth/redirect'
import { displayNameSchema } from '@/lib/profile'
import { getAuthenticatedUser } from '@/lib/supabase/server'

export async function saveProfile(_: string, form: FormData) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const next = safeNextPath(String(form.get('next') ?? ''))
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const name = displayNameSchema.safeParse(form.get('display_name'))
  if (!name.success) return 'Enter a display name of 1–50 characters.'

  let savedProfile = false
  const googleAvatar = form.get('keep_google_avatar') === 'yes' ? getGoogleAvatar(user) : null
  if (googleAvatar) {
    const { data, error } = await supabase.from('profiles')
      .update({ display_name: name.data, avatar_url: googleAvatar })
      .eq('id', user.id)
      .is('avatar_url', null)
      .select('id')
      .maybeSingle()
    if (error) return 'Could not save your profile photo. Please try again.'
    savedProfile = Boolean(data)
  }

  if (!savedProfile) {
    const { data, error } = await supabase.from('profiles')
      .update({ display_name: name.data })
      .eq('id', user.id)
      .select('id')
      .maybeSingle()
    if (error || !data) return 'Could not save your profile. Please try again.'
  }

  // This preference controls the prompt only. Profile access is enforced by RLS.
  const completion = await supabase.auth.updateUser({ data: { profile_setup_complete: true } })
  if (completion.error) return 'Your profile was saved. Try again to finish setup.'

  redirect(next)
}
