import 'server-only'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { abroadKey } from '@/lib/weather/abroad.server'
import { placeOf, type Coordinates, type VenueWhere } from '@/lib/weather/places.server'

/** The city a venue's forecast can be asked for, or null: a place nobody knows, or one abroad while there is no key for the service there. */
export function forecastPlace(venue: VenueWhere | null | undefined): (Coordinates & { abroad: boolean }) | null {
  const abroad = venue?.country !== 'US'
  if (abroad && !abroadKey() && !isDemoMode()) return null
  const city = placeOf(venue)
  return city && { ...city, abroad }
}
