'use client'

import { Car, ChevronRight, Footprints, TrainFront, type LucideIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { useLinkServices } from '@/components/links/LinkServices'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { LINK_SERVICES } from '@/lib/link-services'
import { directionsUrl, mapsUrl, type TravelMode } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'
import { formatCheckedOn, isFromOpenRouteService, isFromOpenStreetMap, readGuidePlace, type VenueGuide } from '@/lib/venue-guide'
import './venue-ways.css'

export type WaysVenue = { name: string; address?: string | null; city?: string | null; region?: string | null; country?: string | null } & Partial<VenueGuide>

const WAYS: Record<TravelMode, { label: string; directions: string; icon: LucideIcon }> = {
  transit: { label: 'Transit', directions: 'Transit directions', icon: TrainFront },
  driving: { label: 'Drive', directions: 'Driving directions', icon: Car },
  walking: { label: 'Walk', directions: 'Walking directions', icon: Footprints },
}
const MODES = Object.keys(WAYS) as TravelMode[]
/** "14 Lake St" is an address that a maps app finds; "Cash only" is a remark. */
const STREET = /^\d+\w*\s+\p{L}/u

/**
 * The way to a venue (FT-0144, FT-0143, FT-0146; "Pick your way", DEC-969): the member says how they are coming and sees only that, as a line
 * from the station or the car park to the door, with one button into their own maps app. What matters at the door stands beside it. Where nothing
 * is written down there is nothing to pick, so the three directions stand alone. A visit asks no map service and nothing about the member.
 */
export function VenueWays({ venue, heading: Heading = 'h3' }: { venue: WaysVenue; heading?: 'h3' | 'h4' }) {
  const { maps } = useLinkServices().services
  const [service, other] = maps === 'apple' ? (['apple', 'google'] as const) : (['google', 'apple'] as const)
  const label = (id: string) => LINK_SERVICES.maps.find((one) => one.id === id)!.label
  const stations = venue.stations ?? [], parking = venue.parking_places ?? []
  const byTransit = stations.length > 0 || !!venue.transit_note, byCar = parking.length > 0 || !!venue.parking_note
  const [way, setWay] = useState<TravelMode>(!byTransit && byCar ? 'driving' : 'transit')
  const [pick, setPick] = useState(0)
  const start = useRef<HTMLElement>(null)

  const places = (way === 'transit' ? stations : way === 'driving' ? parking : []).map(readGuidePlace)
  const at = Math.min(pick, places.length - 1)
  const place = places[at]
  const note = way === 'transit' ? venue.transit_note : way === 'driving' ? venue.parking_note : null
  // A car park with an address is where the drive ends; everything else ends at the venue.
  const lot = way === 'driving' && place?.detail && STREET.test(place.detail) ? { name: `${place.name}, ${place.detail}`, city: placeLabel({ city: venue.city ?? '', region: venue.region, country: venue.country }) } : null
  const { directions, icon: Icon } = WAYS[way]
  const choose = (index: number) => { setPick(index); start.current?.focus() }

  const opens = <span className="sr-only"> (opens {label(service)} in a new tab)</span>
  const otherMaps = <a className="venue-ways-link" href={mapsUrl(other, venue)} target="_blank" rel="noopener noreferrer">{label(other)}<span className="sr-only"> (opens in a new tab)</span></a>
  const official = [venue.website_url && { href: venue.website_url, text: 'Official site' }, venue.directions_url && { href: venue.directions_url, text: 'The venue’s own directions' }].filter((link) => !!link)
  const door = [venue.entry_note && { title: 'At the door', text: venue.entry_note }, venue.access_note && { title: 'Accessibility', text: venue.access_note }].filter((fact) => !!fact)
  const routed = isFromOpenRouteService(venue.places_source) && (stations.length > 0 || parking.length > 0)
  const mapped = isFromOpenStreetMap(venue.coordinates_source)

  return (
    <div className="venue-ways">
      {venue.guide_preview && <p className="venue-ways-preview">Preview: members do not see this guide yet, only the address and directions.</p>}
      <div className="venue-ways-parts">
        {byTransit || byCar ? (
          <div className="venue-ways-way">
            <SegmentedControl label="How you are coming" className="venue-ways-modes" value={way} onValueChange={(next) => { setWay(next); setPick(0) }}
              options={MODES.map((mode) => { const { label: name, icon: ModeIcon } = WAYS[mode]; return { value: mode, label: name, icon: <ModeIcon aria-hidden="true" /> } })} />
            {place ? (
              <ol className="venue-ways-route" aria-label={`From ${place.name} to ${venue.name}`}>
                <li>
                  <span className="venue-ways-dot" aria-hidden="true" />
                  <span className="venue-ways-stop"><b ref={start} tabIndex={-1}>{place.name}</b>{place.detail && <span>{place.detail}</span>}</span>
                </li>
                <li><Footprints aria-hidden="true" /><span className="venue-ways-walk">{place.minutes === null ? 'Then on foot' : `${place.minutes} ${place.minutes === 1 ? 'minute' : 'minutes'} on foot`}</span></li>
                <li>
                  <span className="venue-ways-dot" data-end="" aria-hidden="true" />
                  <span className="venue-ways-stop"><b>{venue.name}</b>{venue.address && <span>{venue.address}</span>}</span>
                </li>
              </ol>
            ) : <p>{way === 'walking' ? 'From where you are to the door.' : note ? '' : way === 'driving' ? 'No parking is written down for this venue yet.' : 'No station is written down for this venue yet.'}</p>}
            {note && <p>{note}</p>}
            <div className="venue-ways-go">
              <Button asChild>
                <a href={directionsUrl(service, lot ?? venue, way)} target="_blank" rel="noopener noreferrer"><Icon aria-hidden="true" />{lot ? `Drive to ${place.name}` : directions}{opens}</a>
              </Button>
              {otherMaps}
            </div>
            {places.length > 1 && (
              <ul className="venue-ways-others" aria-label={way === 'transit' ? 'Other stations' : 'Other parking'}>
                {places.map(({ name, detail, minutes }, index) => index !== at && (
                  <li key={`${index}-${name}`}>
                    <button type="button" onClick={() => choose(index)}>
                      <span className="venue-ways-stop"><b>{name}</b>{detail && <span>{detail}</span>}</span>
                      {minutes !== null && <span className="venue-ways-walk">{minutes} min walk</span>}
                      <ChevronRight aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="venue-ways-go" role="group" aria-label={`Directions in ${label(service)}`}>
            {MODES.map((mode) => {
              const { label: name, icon: ModeIcon } = WAYS[mode]
              return <Button key={mode} asChild variant="outline"><a href={directionsUrl(service, venue, mode)} target="_blank" rel="noopener noreferrer"><ModeIcon aria-hidden="true" />{name}{opens}</a></Button>
            })}
            {otherMaps}
          </div>
        )}
        {door.length > 0 && (
          <section className="venue-ways-door">
            <Heading>Before you go in</Heading>
            <dl>{door.map(({ title, text }) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
          </section>
        )}
      </div>
      {official.length > 0 && (
        <p className="venue-ways-official">
          {official.map(({ href, text }) => <a key={href} className="venue-ways-link" href={href} target="_blank" rel="noopener noreferrer">{text}<span className="sr-only"> (opens in a new tab)</span></a>)}
        </p>
      )}
      {(venue.guide_checked_on || routed || mapped) && (
        <p className="venue-ways-foot">
          {venue.guide_checked_on && <span>Checked {formatCheckedOn(venue.guide_checked_on)}. Times and prices can change.</span>}
          {routed && <OpenRouteServiceLine />}
          {mapped && !routed && <span>Location © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></span>}
        </p>
      )}
    </div>
  )
}

/** The line openrouteservice's terms ask for beside its results, word for word, with their licence. */
export const OpenRouteServiceLine = () => (
  <span>
    Walking times are estimates. © <a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">openrouteservice</a> by HeiGIT | Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>
  </span>
)
