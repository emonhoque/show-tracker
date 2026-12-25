'use client'

import { useEffect, useId, useState } from 'react'
import { Link2Off, MapPin, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { VenueIdentity } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { placeLabel } from '@/lib/place-label'

// The venue part of Add and Edit Show (Phase 6, DEC-137). A show links to a venue identity, picked from the venues
// already in Show Tracker or created from the details typed here. The show keeps its own venue and city text, which the
// server copies from the linked venue on save. Without a link the text is saved as typed and is never matched to a
// venue by name; a member can link it later.

export interface VenueValue {
  venue_id: string | null
  venue: string
  city: string
}

type VenueResult = VenueIdentity & { show_count?: number; matched_alias?: string }

export function VenueField({ value, onChange, disabled, venueRef, cityRef }: {
  value: VenueValue
  onChange: (next: VenueValue) => void
  disabled?: boolean
  venueRef?: React.Ref<HTMLInputElement>
  cityRef?: React.Ref<HTMLInputElement>
}) {
  const id = useId()
  const [fetchedVenue, setLinked] = useState<VenueIdentity | null>(null)
  /** The latest venue search, keyed by the text it answers so a stale answer is never shown. */
  const [search, setSearch] = useState<{ q: string; state: 'idle' | 'error'; items: VenueResult[] }>({ q: '', state: 'idle', items: [] })
  const [address, setAddress] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  // The linked venue's details, for display (the identity may have an address the show text does not).
  useEffect(() => {
    if (!value.venue_id || fetchedVenue?.id === value.venue_id) return
    const controller = new AbortController()
    fetch(`/api/venues/${value.venue_id}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (data?.venue) setLinked(data.venue) })
      .catch(() => {})
    return () => controller.abort()
  }, [value.venue_id, fetchedVenue?.id])

  // Venues whose name matches what the member typed, so an existing venue is reused instead of duplicated.
  useEffect(() => {
    const text = value.venue.trim()
    if (value.venue_id || text.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/venues?q=${encodeURIComponent(text.slice(0, 100))}`, { signal: controller.signal })
        if (!response.ok) throw new Error('search failed')
        const data = await response.json()
        setSearch({ q: text, state: 'idle', items: Array.isArray(data.venues) ? data.venues : [] })
      } catch (caught) {
        if ((caught as Error).name !== 'AbortError') setSearch({ q: text, state: 'error', items: [] })
      }
    }, 300)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [value.venue, value.venue_id])

  const linked = fetchedVenue && fetchedVenue.id === value.venue_id ? fetchedVenue : null
  const typed = value.venue.trim()
  const answered = search.q === typed
  const results = answered ? search.items : []
  const searchState: 'idle' | 'loading' | 'error' = typed.length < 2 ? 'idle' : answered ? search.state : 'loading'

  const choose = (venue: VenueIdentity) => {
    setLinked(venue)
    setError('')
    onChange({ venue_id: venue.id, venue: venue.name, city: venue.city })
  }

  const create = async () => {
    setError('')
    if (!value.venue.trim() || !value.city.trim()) { setError('Enter the venue name and city first.'); return }
    setCreating(true)
    try {
      const response = await fetch('/api/venues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: value.venue.trim(), city: value.city.trim(), address: address.trim() || null }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.venue) throw new Error(data.error || 'Could not create the venue.')
      choose(data.venue)
      setAddress('')
    } catch (caught) {
      setError(failureText(caught, 'Could not create the venue.'))
    } finally {
      setCreating(false)
    }
  }

  if (value.venue_id) {
    return (
      <div className="space-y-2" data-slot="venue-field">
        <p className="text-sm font-medium" id={`${id}-label`}>Venue</p>
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-card border bg-muted/40 p-3" aria-labelledby={`${id}-label`} role="group">
          <div className="flex min-w-0 items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <p className="[overflow-wrap:anywhere] font-medium">{linked?.name ?? value.venue}</p>
              <p className="[overflow-wrap:anywhere] text-sm text-muted-foreground">
                {[linked?.address, linked ? placeLabel(linked) : value.city].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={disabled}
            onClick={() => onChange({ ...value, venue_id: null })}>
            <Link2Off />
            Change venue
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3" data-slot="venue-field">
      <Field label="Venue" required>
        <Input ref={venueRef} value={value.venue} onChange={(event) => onChange({ ...value, venue: event.target.value })}
          placeholder="Venue name" maxLength={200} required disabled={disabled} />
      </Field>
      <Field label="City" required>
        <Input ref={cityRef} value={value.city} onChange={(event) => onChange({ ...value, city: event.target.value })}
          placeholder="City" maxLength={100} required disabled={disabled} />
      </Field>

      <div className="space-y-2 rounded-card border bg-muted/40 p-3">
        <p className="text-sm font-medium">Link to a venue</p>
        <p className="sr-only" role="status" aria-live="polite">
          {searchState === 'loading' ? 'Searching venues' : value.venue.trim().length >= 2 ? `${results.length} matching venues` : ''}
        </p>
        {value.venue.trim().length < 2 && <p className="text-xs text-muted-foreground">Type the venue name to find it in Show Tracker.</p>}
        {searchState === 'error' && <p className="text-sm text-danger">Could not search venues. Try again.</p>}
        {results.length > 0 && (
          <ul className="max-h-48 space-y-2 overflow-y-auto" aria-label="Matching venues">
            {results.map((venue) => (
              <li key={venue.id} className="flex items-center justify-between gap-2 rounded border bg-background p-2">
                <div className="min-w-0">
                  <p className="[overflow-wrap:anywhere] text-sm font-medium">{venue.name}</p>
                  <p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">
                    {[venue.address, placeLabel(venue)].filter(Boolean).join(' · ')}
                    {typeof venue.show_count === 'number' && ` · ${venue.show_count} ${venue.show_count === 1 ? 'show' : 'shows'}`}
                  </p>
                  {venue.matched_alias && <p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">Also called {venue.matched_alias}</p>}
                </div>
                <Button type="button" size="sm" disabled={disabled} onClick={() => choose(venue)}
                  aria-label={`Use ${venue.name}, ${placeLabel(venue)}`}>
                  Use
                </Button>
              </li>
            ))}
          </ul>
        )}
        {value.venue.trim().length >= 2 && searchState === 'idle' && (
          <div className="space-y-2 border-t pt-2">
            <Field label="Street address" description="Optional. Used for the venue page's Open in Maps link.">
              <Input value={address} onChange={(event) => setAddress(event.target.value)} maxLength={200} disabled={disabled || creating} />
            </Field>
            <Button type="button" variant="outline" size="sm" onClick={() => void create()} disabled={disabled || creating}>
              <Plus />
              {creating ? 'Creating…' : `Create venue “${value.venue.trim()}” in ${value.city.trim() || 'this city'}`}
            </Button>
          </div>
        )}
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      </div>
    </div>
  )
}
