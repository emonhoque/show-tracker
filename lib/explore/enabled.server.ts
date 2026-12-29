import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMyFeatures } from '@/lib/feature-access.server'

/** Whether Explore Show Tracker is available: for everyone or for nobody. An unreadable setting counts as off, so Explore never appears by accident. */
export const readExploreEnabled = async (db: SupabaseClient): Promise<boolean> => (await readMyFeatures(db)).explore === 'on'
