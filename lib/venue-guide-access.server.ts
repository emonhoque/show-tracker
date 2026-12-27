import 'server-only'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { VENUE_GUIDE_COLUMNS, type VenueGuide } from '@/lib/venue-guide'

/**
 * Whether members are shown the detailed venue guides (DEC-971, MIG-130). An administrator turns them on for everyone; until then they are off, and
 * an administrator can look at them alone. Everything that hands a venue to a member asks here and passes the venue through `venueAsShown`:
 * the venue page and the companion read (Concert Day, Festival Mode and the copy for offline use). Administration reads the guide by itself.
 */
export type GuideAccess = 'on' | 'preview' | 'off'

/** "Preview for me", kept by this browser. It gives nobody anything: the database shows a preview to administrators only. */
export const GUIDE_PREVIEW_COOKIE = 'st-guide-preview'
export async function wantsGuidePreview(): Promise<boolean> {
  // Outside a request (a test, a script) there is no browser that could have asked.
  try { return (await cookies()).get(GUIDE_PREVIEW_COOKIE)?.value === '1' } catch { return false }
}

/** Read on the caller's own session. An answer that cannot be read counts as off, so a guide never appears by accident. */
export async function readGuideAccess(db: SupabaseClient): Promise<GuideAccess> {
  try {
    const { data, error } = await db.rpc('venue_guide_access', { p_preview: await wantsGuidePreview() })
    return !error && (data === 'on' || data === 'preview') ? data : 'off'
  } catch { return 'off' }
}

const COLUMNS = new Set(VENUE_GUIDE_COLUMNS.split(', '))
/** The venue as this caller is shown it: without any field of the guide while the guides are off, marked while they are a preview. */
export function venueAsShown<T extends Partial<VenueGuide>>(venue: T, access: GuideAccess): T {
  if (access === 'on') return venue
  if (access === 'preview') return { ...venue, guide_preview: true }
  return Object.fromEntries(Object.entries(venue).filter(([key]) => !COLUMNS.has(key))) as T
}
