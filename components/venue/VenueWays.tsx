'use client'

import { Accessibility, Car, CircleParking, DoorOpen, Footprints, TrainFront, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLinkServices } from '@/components/links/LinkServices'
import { Button } from '@/components/ui/button'
import { LINK_SERVICES } from '@/lib/link-services'
import { directionsUrl, mapsUrl, type TravelMode } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'
import { formatCheckedOn, isFromOpenStreetMap, readGuidePlace, type VenueGuide } from '@/lib/venue-guide'
import './venue-ways.css'

export type WaysVenue = { name: string; address?: string | null; city?: string | null; region?: string | null; country?: string | null } & Partial<VenueGuide>

const MODES: Array<{ mode: TravelMode; label: string; icon: LucideIcon }> = [
  { mode: 'transit', label: 'Transit', icon: TrainFront }, { mode: 'driving', label: 'Drive', icon: Car }, { mode: 'walking', label: 'Walk', icon: Footprints },
]
/** "14 Lake St" is an address that a maps app finds; "Cash only" is a remark. */
const STREET = /^\d+\w*\s+\p{L}/u

/**
 * The way to a venue (FT-0144, FT-0143, FT-0146): directions in the member's own maps app, then whatever an administrator wrote down about
 * stations, parking and the door. A part without anything to say is not drawn. The app asks no map service and knows no live times.
 */
export function VenueWays({ venue, heading: Heading = 'h3' }: { venue: WaysVenue; heading?: 'h3' | 'h4' }) {
  const { maps } = useLinkServices().services
  const [service, other] = maps === 'apple' ? (['apple', 'google'] as const) : (['google', 'apple'] as const)
  const label = (id: string) => LINK_SERVICES.maps.find((one) => one.id === id)!.label
  const city = placeLabel({ city: venue.city ?? '', region: venue.region, country: venue.country })
  const part = (Icon: LucideIcon, title: string, body: ReactNode) => (
    <section className="venue-ways-part"><Heading><Icon aria-hidden="true" />{title}</Heading>{body}</section>
  )
  const places = (lines: string[] | null | undefined, parking = false) => lines && lines.length > 0 && (
    <ul>
      {lines.map(readGuidePlace).map(({ name, detail, minutes }, index) => (
        <li key={`${index}-${name}`}>
          <span className="venue-ways-place">
            {parking && detail && STREET.test(detail)
              ? <a href={directionsUrl(service, { name: `${name}, ${detail}`, city }, 'driving')} target="_blank" rel="noopener noreferrer">{name}<span className="sr-only"> (directions in {label(service)}, opens in a new tab)</span></a>
              : <b>{name}</b>}
            {detail && <span>{detail}</span>}
          </span>
          {minutes !== null && <span className="venue-ways-walk">{minutes} min walk</span>}
        </li>
      ))}
    </ul>
  )
  const note = (text: string | null | undefined) => text && <p>{text}</p>
  const official = [venue.website_url && { href: venue.website_url, text: 'Official site' }, venue.directions_url && { href: venue.directions_url, text: 'The venue’s own directions' }].filter((link) => !!link)

  return (
    <div className="venue-ways">
      <div className="venue-ways-go" role="group" aria-label={`Directions in ${label(service)}`}>
        {MODES.map(({ mode, label: name, icon: Icon }) => (
          <Button key={mode} asChild variant="outline">
            <a href={directionsUrl(service, venue, mode)} target="_blank" rel="noopener noreferrer"><Icon aria-hidden="true" />{name}<span className="sr-only"> (opens {label(service)} in a new tab)</span></a>
          </Button>
        ))}
        <a className="venue-ways-link" href={mapsUrl(other, venue)} target="_blank" rel="noopener noreferrer">{label(other)}<span className="sr-only"> (opens in a new tab)</span></a>
      </div>
      {(!!venue.stations?.length || venue.transit_note) && part(TrainFront, 'By transit', <>{places(venue.stations)}{note(venue.transit_note)}</>)}
      {(!!venue.parking_places?.length || venue.parking_note) && part(CircleParking, 'Parking', <>{places(venue.parking_places, true)}{note(venue.parking_note)}</>)}
      {venue.entry_note && part(DoorOpen, 'At the door', note(venue.entry_note))}
      {venue.access_note && part(Accessibility, 'Accessibility', note(venue.access_note))}
      {official.length > 0 && (
        <p className="venue-ways-official">
          {official.map(({ href, text }) => <a key={href} className="venue-ways-link" href={href} target="_blank" rel="noopener noreferrer">{text}<span className="sr-only"> (opens in a new tab)</span></a>)}
        </p>
      )}
      {(venue.guide_checked_on || isFromOpenStreetMap(venue.coordinates_source)) && (
        <p className="venue-ways-foot">
          {venue.guide_checked_on && <span>Checked {formatCheckedOn(venue.guide_checked_on)}. Times and prices can change.</span>}
          {isFromOpenStreetMap(venue.coordinates_source) && <span>Location © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></span>}
        </p>
      )}
    </div>
  )
}
