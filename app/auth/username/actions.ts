'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { normalizeUsername, onboardingReturnPath, usernameSaveError } from '@/lib/username'
import { usernameGateCookie } from '@/lib/username-gate'

/** Claims the session member's username (MAINT-01) and returns to where they were going. */
export async function claimUsername(_: string, form: FormData) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')
  const next = onboardingReturnPath(String(form.get('next') ?? ''))

  const check = normalizeUsername(form.get('username'))
  if (!check.ok) return check.message
  const { error } = await supabase.rpc('set_my_username', { p_username: check.username })
  if (error) return usernameSaveError(error)

  const cookie = usernameGateCookie(user.id)
  ;(await cookies()).set(cookie.name, cookie.value, cookie.options)
  redirect(next)
}
