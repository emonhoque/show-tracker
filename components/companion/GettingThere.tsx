'use client'

import { CopyButton } from '@/components/ui/copy-button'
import { VenueWays, type WaysVenue } from '@/components/venue/VenueWays'
import { placeText } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'
import { pointOf } from '@/lib/venue-guide'

/**
 * Directions to the venue on the day of a show (FT-0172, FT-0144): its address and the same way there as on its page. No live transit
 * data and no location access.
 */
export function GettingThere({ venue, fallback }: {
  venue: WaysVenue | null
  /** The show's own venue text, when it is not linked to a venue. */
  fallback: { name: string; city: string | null }
}) {
  const place: WaysVenue = venue ?? { name: fallback.name, address: null, city: fallback.city }
  return (
    <div className="grid gap-3">
      <address className="not-italic">
        <span className="block font-semibold">{place.name}</span>
        {place.address && <span className="block text-sm text-muted-foreground">{place.address}</span>}
        {place.city && place.city !== place.address && <span className="block text-sm text-muted-foreground">{placeLabel({ city: place.city, region: place.region, country: place.country })}</span>}
      </address>
      {place.address && <div><CopyButton what="Address" text={placeText(place)} variant="outline">Copy address</CopyButton></div>}
      <VenueWays venue={place} />
      {!place.address && !pointOf(place) && <p className="text-sm text-muted-foreground">No street address is saved for this venue, so the maps search by its name.</p>}
    </div>
  )
}
