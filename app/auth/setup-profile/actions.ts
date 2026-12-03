'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { safeNextPath } from '@/lib/auth/redirect'
import { getAuthenticatedUser } from '@/lib/supabase/server'

const profileSchema = z.object({
  display_name: z.string().trim().min(1).max(50),
  avatar_url: z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(2048)]),
})

export async function saveProfile(_: string, form: FormData) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const next = safeNextPath(String(form.get('next') ?? ''))
  if (user.user_metadata.profile_setup_complete === true) redirect(next)

  const profile = profileSchema.safeParse({
    display_name: form.get('display_name'),
    avatar_url: String(form.get('avatar_url') ?? '').trim(),
  })
  if (!profile.success) return 'Enter a display name of 1–50 characters and an optional HTTPS avatar URL.'

  const { data, error } = await supabase.from('profiles')
    .update({ display_name: profile.data.display_name, avatar_url: profile.data.avatar_url || null })
    .eq('id', user.id)
    .select('id')
    .maybeSingle()
  if (error || !data) return 'Could not save your profile. Please try again.'

  // This preference controls the prompt only. Profile access is enforced by RLS.
  const completion = await supabase.auth.updateUser({ data: { profile_setup_complete: true } })
  if (completion.error) return 'Your profile was saved. Try again to finish setup.'

  redirect(next)
}
