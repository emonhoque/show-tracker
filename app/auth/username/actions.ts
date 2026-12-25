'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { normalizeUsername, onboardingReturnPath, usernameSaveError } from '@/lib/username'
import { isProfileSetupComplete, usernameGateCookie } from '@/lib/username-gate'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

/** Claims the session member's username (MAINT-01) and returns to where they were going. */
export async function claimUsername(_: string, form: FormData) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)
  const next = onboardingReturnPath(String(form.get('next') ?? ''))

  const check = normalizeUsername(form.get('username'))
  if (!check.ok) return check.message
  const { error } = await supabase.rpc('set_my_username', { p_username: check.username })
  if (error) return usernameSaveError(error)

  // The gate cookie records a finished onboarding, so it is set only once profile setup is complete too (B-63).
  if (isProfileSetupComplete(user.user_metadata)) {
    const cookie = usernameGateCookie(user.id)
    ;(await cookies()).set(cookie.name, cookie.value, cookie.options)
  }
  redirect(next)
}
