'use client'

// The venue of a show in one field (V2.2.5): type, pick it from the list, and its place and time zone stand below. One that is missing is
// added in place. Typed text alone is no choice, so a show is never matched to a venue by its name.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { MapPin, Plus, Search } from 'lucide-react'
import type { NewVenue, ShowEditorLookups, VenueOption } from '@/components/show-editor/lookups'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { failureText } from '@/lib/failure-text'
import { placeLabel } from '@/lib/place-label'
import type { VenueChoice } from '@/lib/show-editor/draft'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { zoneName } from '@/lib/time'
import { validateCity, validateVenue } from '@/lib/validation'
import { COUNTRIES, suggestVenueRegion } from '@/lib/venue-region'
import { knownTimeZones, suggestTimeZone } from '@/lib/venue-time-zone'
import { ZoneSuggestionNote, askTimeZone, type ZoneSuggestion } from '@/components/venue/ZoneSuggestion'

const USUAL_ZONES = [SHOW_TIME_ZONE, 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris']
const zoneLabel = (zone: string) => `${zoneName(new Date(), zone)} (${zone.split('/').at(-1)!.replaceAll('_', ' ')})`

export function VenuePicker({ value, onChange, lookups, error, disabled }: {
  value: VenueChoice
  onChange: (venue: VenueChoice) => void
  lookups: ShowEditorLookups
  error?: string
  disabled?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [adding, setAdding] = useState<NewVenue | null>(null)
  /** The latest search with the text it answers, so a late answer to an older text is never shown. */
  const [found, setFound] = useState<{ q: string; failed: boolean; items: VenueOption[] }>({ q: '', failed: false, items: [] })
  const chosen = value.kind !== 'text'
  const typed = value.name.trim()

  // A show knows only the venue's id and name: the rest is read once, for the line below the field and the show's clock.
  const known = value.kind !== 'linked' || value.time_zone !== undefined
  const latest = useRef({ value, onChange })
  useEffect(() => { latest.current = { value, onChange } })
  useEffect(() => {
    if (known || !value.id) return
    const controller = new AbortController()
    lookups.readVenue(value.id, controller.signal).then((venue) => {
      const { value: now, onChange: change } = latest.current
      if (venue && now.id === venue.id) change({ ...venue, name: now.name, city: now.city })
    }).catch(() => {})
    return () => controller.abort()
  }, [known, value.id, lookups])

  useEffect(() => {
    if (chosen || typed.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      lookups.searchVenues(typed.slice(0, 100), controller.signal)
        .then((items) => setFound({ q: typed, failed: false, items }))
        .catch((caught: Error) => { if (caught.name !== 'AbortError') setFound({ q: typed, failed: true, items: [] }) })
    }, 250)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [chosen, typed, lookups])

  const answered = found.q === typed && typed.length >= 2
  const results = answered ? found.items : []
  const listed = open && !chosen && !adding && typed.length >= 2 && !disabled
  const last = results.length // the entry that adds a new venue

  const choose = (venue: VenueChoice) => {
    const { kind, id: venueId, name, city, address, region, country, time_zone } = venue
    onChange({ kind, id: venueId, name, city, address, region, country, time_zone })
    setOpen(false)
    setAdding(null)
    setActive(-1)
  }
  const startAdding = () => {
    setAdding({ name: typed, city: value.city, region: '', country: '', time_zone: '', address: '' })
    setOpen(false)
    setTimeout(() => document.getElementById(`${id}-city`)?.focus(), 0)
  }
  const pick = (index: number) => (index < results.length ? choose(results[index]) : startAdding())
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      // Enter chooses a venue; it never sends the form from here.
      event.preventDefault()
      if (listed && answered && (active >= 0 || results.length <= 1)) pick(Math.max(active, 0))
      return
    }
    if (event.key === 'Escape' && listed) { event.preventDefault(); event.stopPropagation(); setOpen(false); return }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (!listed) { setOpen(true); return }
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    setActive((current) => (current < 0 && step < 0 ? last : (current + step + last + 1) % (last + 1)))
  }

  const place = chosen ? [placeLabel(value), value.address, value.time_zone === undefined ? null : zoneName(new Date(), value.time_zone)].filter(Boolean).join(' · ')
    : typed && value.city ? value.city : ''

  return (
    <div className="show-editor-venue">
      <Field label="Venue" required error={listed ? undefined : error}>
        <VenueInput inputRef={input} chosen={chosen} value={value.name} placeholder="Search or add a venue" maxLength={200} disabled={disabled} autoComplete="off"
          role="combobox" aria-expanded={listed} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={listed && active >= 0 ? `${id}-${active}` : undefined}
          aria-describedby={place ? `${id}-place` : undefined}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
          onChange={(event) => { onChange({ kind: 'text', id: null, name: event.target.value, city: value.kind === 'text' ? value.city : '' }); setOpen(true); setActive(-1); setAdding(null) }} />
      </Field>
      {place && !adding && !listed && <p id={`${id}-place`} className="show-editor-hint">{place}</p>}
      <p className="sr-only" role="status">{listed && answered ? `${results.length} ${results.length === 1 ? 'venue' : 'venues'} found` : ''}</p>

      {/* Pressing an entry must not take the focus from the field first, or the list would be gone before the press ends. */}
      <ul id={`${id}-list`} role="listbox" aria-label="Venues" hidden={!listed} className="show-editor-results" onMouseDown={(event) => event.preventDefault()}>
        {listed && results.map((venue, index) => (
          <li key={venue.id ?? index} id={`${id}-${index}`} role="option" aria-selected={active === index} onClick={() => pick(index)}>
            <MapPin aria-hidden="true" />
            <span>
              <strong>{venue.name}</strong>
              <small>{[placeLabel(venue), venue.address, venue.alias && `also called ${venue.alias}`, venue.shows !== undefined && `${venue.shows} ${venue.shows === 1 ? 'show' : 'shows'}`].filter(Boolean).join(' · ')}</small>
            </span>
          </li>
        ))}
        {listed && (
          <li id={`${id}-${last}`} role="option" aria-selected={active === last} onClick={() => pick(last)}>
            <Plus aria-hidden="true" /><span>Add “{typed}” as a new venue</span>
          </li>
        )}
      </ul>
      {listed && answered && found.failed && <p role="alert" className="text-xs font-medium text-danger">Venues could not be searched. Try again.</p>}

      {adding && (
        <NewVenueFields id={id} venue={adding} onChange={setAdding} onCancel={() => { setAdding(null); input.current?.focus() }}
          onAdd={async () => { choose(await lookups.createVenue({ ...adding, name: adding.name.trim(), city: adding.city.trim(), region: adding.region.trim(), address: adding.address.trim() })); input.current?.focus(); setOpen(false) }} />
      )}
    </div>
  )
}

function VenueInput({ inputRef, chosen, ...props }: React.ComponentProps<typeof Input> & { inputRef: React.Ref<HTMLInputElement>; chosen: boolean }) {
  const Icon = chosen ? MapPin : Search
  return (
    <span className="show-editor-search">
      <Icon aria-hidden="true" />
      <Input ref={inputRef} {...props} />
    </span>
  )
}

export function NewVenueFields({ id, venue, onChange, onAdd, onCancel, named }: {
  id: string
  /** The name can be changed here as well; the picker takes it from its own field. */
  named?: boolean
  venue: NewVenue
  onChange: (venue: NewVenue) => void
  onAdd: () => Promise<void>
  onCancel: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ city?: string; country?: string; other?: string }>({})
  const set = (patch: Partial<NewVenue>) => onChange({ ...venue, ...patch })
  /** What the place itself says is filled in where nothing was chosen. It stays a suggestion the person sees and can change. */
  const [found, setFound] = useState<ZoneSuggestion | null>(null)
  const suggested = useRef(''), asked = useRef(0), latest = useRef({ venue, onChange })
  useEffect(() => { latest.current = { venue, onChange } })
  const suggest = async (patch: Partial<NewVenue> = {}) => {
    const place = { ...venue, ...patch }
    const region = suggestVenueRegion(place.city)
    if (region && !place.region && !place.country) Object.assign(place, region)
    if (JSON.stringify(place) !== JSON.stringify(venue)) onChange(place)
    if (!place.city.trim() || (place.time_zone && place.time_zone !== suggested.current)) return
    const turn = ++asked.current
    const answer = await askTimeZone(place).catch((): ZoneSuggestion => ({ zone: suggestTimeZone(place.city, { region: place.region, country: place.country || null }), options: [], note: '' }))
    const { venue: now, onChange: change } = latest.current
    // A later question, or a zone chosen by hand meanwhile, wins.
    if (turn !== asked.current || (now.time_zone && now.time_zone !== suggested.current)) return
    suggested.current = answer.zone ?? ''
    setFound(answer.note ? answer : null)
    if (now.time_zone !== suggested.current) change({ ...now, time_zone: suggested.current })
  }
  const add = async () => {
    const city = validateCity(venue.city)
    const name = validateVenue(venue.name)
    if (!city.isValid || !name.isValid || (venue.region.trim() && !venue.country)) {
      setError({ city: city.isValid ? undefined : city.error, other: name.isValid ? undefined : name.error, country: venue.region.trim() && !venue.country ? 'Choose a country as well.' : undefined })
      return
    }
    setBusy(true)
    setError({})
    try { await onAdd() } catch (caught) { setError({ other: failureText(caught, 'Could not add the venue.') }); setBusy(false) }
  }
  const others = knownTimeZones().filter((zone) => !USUAL_ZONES.includes(zone))
  return (
    <div role="group" aria-label="New venue" className="show-editor-inset" onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); void add() } }}>
      {named && (
        <Field label="Name" required>
          <Input value={venue.name} maxLength={200} onChange={(event) => set({ name: event.target.value })} disabled={busy} />
        </Field>
      )}
      <Field label="City" required error={error.city}>
        <Input id={`${id}-city`} value={venue.city} maxLength={100} placeholder="Chicago, IL" onChange={(event) => set({ city: event.target.value })} onBlur={() => void suggest()} disabled={busy} />
      </Field>
      <div className="show-editor-pair">
        <Field label="State or region">
          <Input value={venue.region} maxLength={60} onChange={(event) => set({ region: event.target.value })} onBlur={() => void suggest()} disabled={busy} />
        </Field>
        <Field label="Country" error={error.country}>
          <NativeSelect value={venue.country} onChange={(event) => void suggest({ country: event.target.value })} disabled={busy}>
            <option value="">Not set</option>
            {COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <Field label="Time zone" description="The show time is read in it.">
        <NativeSelect value={venue.time_zone} onChange={(event) => { setFound(null); set({ time_zone: event.target.value }) }} disabled={busy}>
          <option value="">Not set (Eastern Time)</option>
          <optgroup label="Common">{USUAL_ZONES.map((zone) => <option key={zone} value={zone}>{zoneLabel(zone)}</option>)}</optgroup>
          <optgroup label="All">{others.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}</optgroup>
        </NativeSelect>
      </Field>
      <ZoneSuggestionNote suggestion={found} disabled={busy} onChoose={(zone) => { setFound(null); set({ time_zone: zone }) }} />
      <Field label="Street address">
        <Input value={venue.address} maxLength={200} onChange={(event) => set({ address: event.target.value })} disabled={busy} />
      </Field>
      {error.other && <p role="alert" className="text-xs font-medium text-danger">{error.other}</p>}
      <div className="show-editor-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => void add()} loading={busy}>Use this venue</Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  )
}
