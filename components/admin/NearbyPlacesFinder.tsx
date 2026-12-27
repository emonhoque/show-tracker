'use client'

// "Find nearby" in a venue's guide (FT-0143, DEC-969): asks for stations, parking and minutes on foot once, and offers them to be kept. Nothing is
// written down before the administrator chooses it, and nothing is saved before the guide is. When the service has no answer, the fields stay.
import { useRef, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { OpenRouteServiceLine } from '@/components/venue/VenueWays'
import { countLabel } from '@/lib/admin-directories'
import { failureText } from '@/lib/failure-text'
import { isListed, type FoundPlace, type NearbyPlaces } from '@/lib/venue-guide'

type Kind = 'stations' | 'parking'
const KINDS: Array<[Kind, string, string]> = [['stations', 'Stations', 'No station with a name within 20 minutes or so.'], ['parking', 'Parking', 'No parking with a name close by.']]

export function NearbyPlacesFinder({ coordinates, notReady, listed, disabled, onAdd, children }: {
  coordinates: string
  /** Why these coordinates cannot be searched yet; null when they can. */
  notReady: string | null
  /** The two fields as they stand, one place on each line. */
  listed: Record<Kind, string>
  disabled: boolean
  onAdd: (places: Record<Kind, FoundPlace[]>) => void
  children?: ReactNode
}) {
  const [state, setState] = useState<{ phase: 'idle' | 'asking' } | { phase: 'failed'; text: string } | { phase: 'found'; found: NearbyPlaces; for: string } | { phase: 'added'; count: number }>({ phase: 'idle' })
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const search = useRef<HTMLButtonElement>(null)
  const found = state.phase === 'found' && state.for === coordinates ? state.found : null

  const ask = async () => {
    setState({ phase: 'asking' })
    try {
      const response = await fetch('/api/admin/nearby-places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coordinates }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.stations) throw new Error(data.error || 'The search failed. Write the stations and parking yourself.')
      const places = data as NearbyPlaces
      // The nearest stations are nearly always the right ones. A car park can be private, so each is a choice.
      setChosen(new Set(places.stations.filter(({ name }) => !isListed(listed.stations, name)).slice(0, 3).map(({ name }) => `stations ${name}`)))
      setState({ phase: 'found', found: places, for: coordinates })
    } catch (caught) {
      setState({ phase: 'failed', text: failureText(caught, 'The search failed. Write the stations and parking yourself.') })
    }
  }
  const toggle = (key: string) => setChosen((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next })
  const keep = () => {
    const of = (kind: Kind) => found![kind].filter(({ name }) => chosen.has(`${kind} ${name}`))
    onAdd({ stations: of('stations'), parking: of('parking') })
    setState({ phase: 'added', count: chosen.size })
    search.current?.focus()
  }

  return (
    <fieldset className="venue-guide-part">
      <legend>Stations and parking nearby</legend>
      <div className="nearby-ask">
        <Button ref={search} type="button" variant="outline" onClick={() => void ask()} loading={state.phase === 'asking'} disabled={!!notReady || disabled}><Search aria-hidden="true" />{state.phase === 'asking' ? 'Searching…' : 'Find nearby'}</Button>
        <p className="admin-card-lede">{notReady ?? 'Looks around the coordinates above for stations and parking, with minutes on foot.'}</p>
      </div>
      <p role="status" className="admin-card-lede empty:hidden">
        {state.phase === 'added' && `${state.count === 1 ? 'One place was' : `${state.count} places were`} added below. Check them, then save the guide.`}
        {found && `Found ${countLabel(found.stations.length, 'station')} and ${countLabel(found.parking.length, 'place')} to park.`}
      </p>
      {state.phase === 'failed' && <Alert tone="warning">{state.text}</Alert>}
      {found && !found.timed && <Alert tone="warning">The walking times could not be read. You can still add the places and write the minutes yourself.</Alert>}
      {found && (
        <>
          {KINDS.map(([kind, title, none]) => (
            <div key={kind} role="group" aria-label={title} className="nearby-found">
              <h4>{title}</h4>
              {found[kind].length === 0 ? <p className="admin-card-lede">{none}</p> : (
                <ul>
                  {found[kind].map((place) => {
                    const key = `${kind} ${place.name}`
                    return (
                      <li key={key}>
                        <label className="venue-dates-answer" data-focus-proxy="">
                          <input type="checkbox" checked={chosen.has(key)} onChange={() => toggle(key)} />
                          <span><strong>{place.name}</strong><small>{[place.detail, place.minutes !== null && `${place.minutes} min walk`, isListed(listed[kind], place.name) && 'listed already'].filter(Boolean).join(' · ')}</small></span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
              {kind === 'parking' && found.parking.length > 0 && <p className="admin-card-lede">Check that a car park is open to everyone before you add it.</p>}
            </div>
          ))}
          <div className="nearby-ask"><Button type="button" onClick={keep} disabled={chosen.size === 0 || disabled}>{chosen.size === 0 ? 'Choose what to add' : `Add ${chosen.size}`}</Button></div>
          <p className="nearby-source"><OpenRouteServiceLine /></p>
        </>
      )}
      {children}
    </fieldset>
  )
}
