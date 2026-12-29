import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FeatureState } from '@/lib/feature-access'
import { readMyFeatures } from '@/lib/feature-access.server'
import { VENUE_GUIDE_COLUMNS, type VenueGuide } from '@/lib/venue-guide'

/**
 * Whether members are shown the detailed venue guides (DEC-971, MIG-130). An administrator says who has them, in Access Management; until then
 * they are off, and an administrator can look at them alone. Everything that hands a venue to a member asks here and passes the venue through `venueAsShown`:
 * the venue page and the companion read (Concert Day, Festival Mode and the copy for offline use). Administration reads the guide by itself.
 */
export type GuideAccess = FeatureState
export const readGuideAccess = async (db: SupabaseClient): Promise<GuideAccess> => (await readMyFeatures(db)).venue_guides

const COLUMNS = new Set(VENUE_GUIDE_COLUMNS.split(', '))
/** The venue as this caller is shown it: without any field of the guide while the guides are off, marked while they are a preview. */
export function venueAsShown<T extends Partial<VenueGuide>>(venue: T, access: GuideAccess): T {
  if (access === 'on') return venue
  if (access === 'preview') return { ...venue, guide_preview: true }
  return Object.fromEntries(Object.entries(venue).filter(([key]) => !COLUMNS.has(key))) as T
}
