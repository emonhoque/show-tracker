import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FeatureState } from '@/lib/feature-access'
import { readMyFeatures } from '@/lib/feature-access.server'

/** Whether the caller is shown Studio: on for them, a preview for a full administrator who asked for it in this browser, or off. The Journal is apart from it. */
export type StudioAccess = FeatureState
export const readStudioAccess = async (db: SupabaseClient): Promise<StudioAccess> => (await readMyFeatures(db)).studio
