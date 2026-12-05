'use server'

import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { registrationModeSchema, registrationSettingsSchema } from '@/lib/auth/registration'
import { getMemberPage, type MemberPage } from '@/app/my-profile/settings/registration/members.server'

const registrationUpdate = z.object({
  mode: registrationModeSchema,
  revision: z.number().int().nonnegative(),
  confirmedOpen: z.boolean(),
})

export async function saveRegistrationMode(input: unknown) {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to change registration settings.' }

  const update = registrationUpdate.safeParse(input)
  if (!update.success) return { error: 'Choose a valid registration mode.' }
  const { mode, revision, confirmedOpen } = update.data
  if (mode === 'open' && !confirmedOpen) return { error: 'Confirm that you want to enable open registration.' }

  // The database authorizes against app_admins using the authenticated session.
  const { data, error } = await supabase.rpc('set_registration_mode', {
    p_mode: mode,
    p_expected_revision: revision,
  })
  if (error?.code === '42501') return { error: 'Administrator access is required.' }
  // The setter raises PT409 (HTTP 409) for a stale revision, because some PostgREST versions retry
  // 40001 until the gateway times out. Older databases raised 40001, so both mean a stale revision.
  if (error?.code === 'PT409' || error?.code === '40001') {
    return { error: 'Another administrator changed registration settings. Reload before saving.', stale: true }
  }
  const settings = registrationSettingsSchema.safeParse(data)
  if (error || !settings.success) return { error: 'Could not save registration settings. Please try again.' }
  return { settings: settings.data }
}

export async function loadMembersForSearch() {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to search members.' }

  // The existing directory RPC checks administrator access on every page.
  const members: MemberPage['members'] = []
  for (let page = 1; ; page++) {
    const result = await getMemberPage(supabase, page)
    if (!result) return { error: 'Try again in a moment.' }
    members.push(...result.members)
    if (!result.has_more) return { members }
  }
}
