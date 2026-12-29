import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FeatureState } from '@/lib/feature-access'
import { readMyFeatures } from '@/lib/feature-access.server'

/**
 * Whether the caller is shown the Journal: on for them, a preview for a full administrator who asked for it in this browser, or off. Who has it is set
 * in Settings, Administration, Access Management.
 */
export type JournalAccess = FeatureState
export const readJournalAccess = async (db: SupabaseClient): Promise<JournalAccess> => (await readMyFeatures(db)).journal
