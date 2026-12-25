'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getGoogleAvatar } from '@/lib/auth/google-avatar'
import { safeNextPath } from '@/lib/auth/redirect'
import { pronounsSchema } from '@/lib/member-profile'
import { displayNameSchema } from '@/lib/profile'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { normalizeUsername, usernameSaveError } from '@/lib/username'
import { usernameGateCookie } from '@/lib/username-gate'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export async function saveProfile(_: string, form: FormData) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)

  const next = safeNextPath(String(form.get('next') ?? ''))
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const name = displayNameSchema.safeParse(form.get('display_name'))
  if (!name.success) return 'Enter a display name of 1–50 characters.'

  // Optional pronouns (V2.1 Task 8). Blank is fine, and a blank submission never erases pronouns the account already has.
  const pronouns = pronounsSchema.safeParse(form.get('pronouns') ?? null)
  if (!pronouns.success) return pronouns.error.issues[0]?.message ?? 'Check your pronouns.'
  const pronounsChange = pronouns.data === null ? {} : { pronouns: pronouns.data }

  // New accounts choose their username here (MAINT-01). A member who already has one submits no username field.
  if (form.has('username')) {
    const check = normalizeUsername(form.get('username'))
    if (!check.ok) return check.message
    const { error } = await supabase.rpc('set_my_username', { p_username: check.username })
    if (error) return usernameSaveError(error)
  }

  let savedProfile = false
  const googleAvatar = form.get('keep_google_avatar') === 'yes' ? getGoogleAvatar(user) : null
  if (googleAvatar) {
    const { data, error } = await supabase.from('profiles')
      .update({ display_name: name.data, avatar_url: googleAvatar, ...pronounsChange })
      .eq('id', user.id)
      .is('avatar_url', null)
      .select('id')
      .maybeSingle()
    if (error) return 'Could not save your profile photo. Try again.'
    savedProfile = Boolean(data)
  }

  if (!savedProfile) {
    const { data, error } = await supabase.from('profiles')
      .update({ display_name: name.data, ...pronounsChange })
      .eq('id', user.id)
      .select('id')
      .maybeSingle()
    if (error || !data) return 'Could not save your profile. Try again.'
  }

  // Name sharing (FT-0305): the form sends it only when the member changed it, so an untouched default is never written.
  const shareName = form.get('share_name')
  if (shareName === 'yes' || shareName === 'no') {
    const { error } = await supabase.rpc('set_my_attendance_name_sharing', { p_share: shareName === 'yes' })
    if (error) return 'Your profile was saved, but not your choice about your name. Try again.'
  }

  // This flag controls which prompts appear only. Profile access is enforced by RLS.
  const completion = await supabase.auth.updateUser({ data: { profile_setup_complete: true } })
  if (completion.error) return 'Your profile was saved. Try again to finish setup.'
  // Setup is finished; with a username the onboarding gate can stop checking this account (B-63).
  if (form.has('username')) {
    const cookie = usernameGateCookie(user.id)
    ;(await cookies()).set(cookie.name, cookie.value, cookie.options)
  }

  // An iPhone or iPad that can still add the app is offered that first; the page moves on by itself anywhere else.
  redirect(form.get('home_screen') === 'yes' ? '/auth/home-screen?' + new URLSearchParams({ next }) : next)
}
