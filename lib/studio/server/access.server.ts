import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { notFound } from 'next/navigation'
import { redirectSignedOut } from '@/lib/auth/refusal-page'
import type { FeatureState, StudioPart } from '@/lib/feature-access'
import { readMyFeatures } from '@/lib/feature-access.server'
import { readAsMember } from '@/lib/supabase/server'

/** Whether the caller is shown Studio: on for them, a preview for a full administrator who asked for it in this browser, or off. */
export type StudioAccess = FeatureState
export const readStudioAccess = async (db: SupabaseClient): Promise<StudioAccess> => (await readMyFeatures(db)).studio

/** The pages of one kind of creation: there are none while an administrator has that kind off for this member. */
export async function requireStudioPart(part: StudioPart) {
  const found = await readAsMember(({ supabase }) => readMyFeatures(supabase))
  if (!found.user) redirectSignedOut(found.supabase)
  if (found.value[part] === 'off') notFound()
}
