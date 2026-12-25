'use client'

import { Map as MapIcon, Navigation } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { appleMapsUrl, mapsSearchUrl, placeText } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'

/**
 * Directions to the venue (FT-0172): its address and one-tap links to Google Maps and Apple Maps, built from the venue's own
 * text. No live transit data and no location access (PL-24 stays a separate feature).
 */
export function GettingThere({ venue, fallback }: {
  venue: { name: string; address: string | null; city: string | null; region?: string | null; country?: string | null } | null
  /** The show's own venue text, when it is not linked to a venue. */
  fallback: { name: string; city: string | null }
}) {
  const place = venue ?? { name: fallback.name, address: null, city: fallback.city }
  return (
    <div className="grid gap-3">
      <address className="not-italic">
        <span className="block font-semibold">{place.name}</span>
        {place.address && <span className="block text-sm text-muted-foreground">{place.address}</span>}
        {place.city && place.city !== place.address && <span className="block text-sm text-muted-foreground">{placeLabel(place)}</span>}
      </address>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href={mapsSearchUrl(place)} target="_blank" rel="noopener noreferrer">
            <Navigation aria-hidden="true" />Google Maps<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={appleMapsUrl(place)} target="_blank" rel="noopener noreferrer">
            <MapIcon aria-hidden="true" />Apple Maps<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
        {place.address && <CopyButton what="Address" text={placeText(place)} variant="outline">Copy address</CopyButton>}
      </div>
      {!place.address && <p className="text-sm text-muted-foreground">No street address is saved for this venue, so the maps search by its name.</p>}
    </div>
  )
}
