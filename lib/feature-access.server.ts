import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ALL_OFF, featureStatesOf, type AvailableFeature, type FeatureStates } from '@/lib/feature-access'

/**
 * "Preview for me", kept by this browser under the names it always had. It gives nobody anything: the database shows a preview to full administrators
 * only. Explore has none.
 */
export const PREVIEW_COOKIES = { studio: 'st-studio-preview', journal: 'st-journal-preview', ticket_stubs: 'st-stubs-preview', dream_festivals: 'st-festivals-preview', venue_guides: 'st-guide-preview' } as const satisfies Partial<Record<AvailableFeature, string>>
export type PreviewFeature = keyof typeof PREVIEW_COOKIES

export async function wantedPreviews(): Promise<PreviewFeature[]> {
  // Outside a request (a test, a script) there is no browser that could have asked.
  try {
    const store = await cookies()
    return (Object.keys(PREVIEW_COOKIES) as PreviewFeature[]).filter((feature) => store.get(PREVIEW_COOKIES[feature])?.value === '1')
  } catch { return [] }
}

/**
 * What the caller is shown of every feature, in one question on their own session (public.my_features); within one page it is asked once. An answer that
 * cannot be read counts as off.
 */
export const readMyFeatures = cache(async (db: SupabaseClient): Promise<FeatureStates> => {
  try {
    const { data, error } = await db.rpc('my_features', { p_previews: await wantedPreviews() })
    return error ? ALL_OFF : featureStatesOf(data)
  } catch { return ALL_OFF }
})
