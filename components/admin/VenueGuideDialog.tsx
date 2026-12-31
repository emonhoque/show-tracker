'use client'

// Where a venue is and what helps on the way there (FT-0296, FT-0146): administrators only. Every text is checked by the server with the
// rules an import file has, and saved only when nobody changed it since this dialog read it.
import { useEffect, useRef, useState } from 'react'
import { NearbyPlacesFinder } from '@/components/admin/NearbyPlacesFinder'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import type { VenueIdentity } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { GUIDE_FIELDS, GUIDE_NOTE_MAX, ORS_SOURCE, addPlaces, coordinateWarning, formatCheckedOn, isFromOpenRouteService, isFromOpenStreetMap, pointOf, pointText, readCoordinates, type GuideField } from '@/lib/venue-guide'
import './admin-directories.css'

type Draft = Record<GuideField, string>
type Stored = Record<GuideField, string | string[] | null>
const stored = (venue: VenueIdentity): Stored => ({
  coordinates: pointText(pointOf(venue)), coordinates_source: venue.coordinates_source ?? null, coordinates_point: venue.coordinates_point ?? null, website_url: venue.website_url ?? null, directions_url: venue.directions_url ?? null,
  stations: venue.stations ?? null, transit_note: venue.transit_note ?? null, parking_places: venue.parking_places ?? null, parking_note: venue.parking_note ?? null, places_source: venue.places_source ?? null,
  entry_note: venue.entry_note ?? null, access_note: venue.access_note ?? null,
})
const written = (value: string | string[] | null) => (Array.isArray(value) ? value.join('\n') : value ?? '')
const draftOf = (venue: VenueIdentity) => Object.fromEntries(Object.entries(stored(venue)).map(([key, value]) => [key, written(value)])) as Draft

export function VenueGuideDialog({ venue, proposed, onClose, onSaved }: {
  venue: { id: string; name: string }
  /** One field to begin with: what a correction proposes. */
  proposed?: { field: GuideField; value: string } | null
  onClose: () => void
  onSaved: (venue: VenueIdentity) => void
}) {
  const [read, setRead] = useState<VenueIdentity | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    fetch(`/api/venues/${venue.id}/guide`, { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!request.signal.aborted) setRead(data?.venue ?? 'failed') })
      .catch(() => { if (!request.signal.aborted) setRead('failed') })
    return () => request.abort()
  }, [venue.id, attempt])
  if (read && read !== 'failed') return <GuideForm venue={read} proposed={proposed} onClose={onClose} onSaved={onSaved} />
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="complex">
        <DialogHeader><DialogTitle>Getting to {venue.name}</DialogTitle><DialogDescription>Its place on the map, transit, parking and entry.</DialogDescription></DialogHeader>
        <DialogBody>
          {read === 'failed'
            ? <Alert tone="danger">The guide could not be read. <Button variant="ghost" onClick={() => { setRead(null); setAttempt((value) => value + 1) }}>Try again</Button></Alert>
            : <AdminRecordsLoading label="Reading the guide" />}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function GuideForm({ venue, proposed, onClose, onSaved }: { venue: VenueIdentity; proposed?: { field: GuideField; value: string } | null; onClose: () => void; onSaved: (venue: VenueIdentity) => void }) {
  const [start] = useState(() => draftOf(venue))
  const [draft, setDraft] = useState<Draft>(() => (proposed ? { ...start, [proposed.field]: proposed.value } : start))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ text: string; field?: GuideField } | null>(null)
  const [discard, setDiscard] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const changed = GUIDE_FIELDS.filter((key) => draft[key].trim() !== start[key].trim())
  const close = () => { if (saving) return; if (changed.length > 0) setDiscard(true); else onClose() }
  const field = (key: GuideField) => ({ name: key, value: draft[key], onChange: (event: { target: { value: string } }) => { setDraft((now) => ({ ...now, [key]: event.target.value })); setError(null) } })
  const problem = (key: GuideField) => (error?.field === key ? error.text : undefined)
  const point = readCoordinates(draft.coordinates)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (changed.length === 0) return onClose()
    setSaving(true)
    setError(null)
    try {
      const was = stored(venue)
      const response = await fetch(`/api/venues/${venue.id}/guide`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected: Object.fromEntries(changed.map((key) => [key, was[key]])), set: Object.fromEntries(changed.map((key) => [key, draft[key]])) }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.venue) {
        setError({ text: data.error || 'Could not save the guide.', field: data.field })
        if (data.field) form.current?.querySelector<HTMLElement>(`[name="${data.field}"]`)?.focus()
        return
      }
      onSaved(data.venue)
    } catch (caught) {
      setError({ text: failureText(caught, 'Could not save the guide.') })
    } finally {
      setSaving(false)
    }
  }

  const lines = 'One per line, nearest first'
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) close() }}>
        <DialogContent size="complex" busy={saving}
          onEscapeKeyDown={(event) => { if (changed.length > 0) { event.preventDefault(); setDiscard(true) } }}
          onInteractOutside={(event) => { if (changed.length > 0) { event.preventDefault(); setDiscard(true) } }}>
          <DialogHeader>
            <DialogTitle>Getting to {venue.name}</DialogTitle>
            <DialogDescription>Every member sees this. Leave a field empty when you do not know: nothing is filled in for you.</DialogDescription>
          </DialogHeader>
          <form ref={form} onSubmit={save}>
            <DialogBody>
              <fieldset className="venue-guide-part">
                <legend>On the map</legend>
                <Field label="Coordinates" error={problem('coordinates')}
                  description={<>Latitude, longitude, or a link from OpenStreetMap. {venue.coordinates_checked_on && `Checked ${formatCheckedOn(venue.coordinates_checked_on)}. `}{point.ok && (
                    <a className="underline" target="_blank" rel="noopener noreferrer" href={osmUrl(point.value)}>Look at this point<span className="sr-only"> on OpenStreetMap (opens in a new tab)</span></a>
                  )}</>}>
                  <Input {...field('coordinates')} maxLength={300} placeholder="42.34670, -71.09720" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
                </Field>
                {coordinateWarning(draft.coordinates) && <p role="status" className="admin-card-lede">{coordinateWarning(draft.coordinates)}.</p>}
                <Field label="What the point marks" error={problem('coordinates_point')} description="The entrance, or only the building or grounds in general.">
                  <NativeSelect {...field('coordinates_point')} disabled={!draft.coordinates.trim()}>
                    <option value="">Not known</option>
                    <option value="entrance">The entrance</option>
                    <option value="venue">The venue in general</option>
                  </NativeSelect>
                </Field>
                <Field label="Where they are from" error={problem('coordinates_source')} description={isFromOpenStreetMap(draft.coordinates_source) ? 'The page names OpenStreetMap, as its licence asks.' : 'For example OpenStreetMap or the venue’s own website.'}>
                  <Input {...field('coordinates_source')} maxLength={120} />
                </Field>
              </fieldset>
              <NearbyPlacesFinder coordinates={point.ok ? point.value : ''} notReady={point.ok ? null : draft.coordinates.trim() ? point.error : 'Needs the coordinates of the venue.'} listed={{ stations: draft.stations, parking: draft.parking_places }} disabled={saving}
                onAdd={({ stations, parking }) => {
                  setError(null)
                  setDraft((now) => ({
                    ...now, stations: addPlaces(now.stations, stations), parking_places: addPlaces(now.parking_places, parking),
                    places_source: isFromOpenRouteService(now.places_source) ? now.places_source : [now.places_source.trim(), ORS_SOURCE].filter(Boolean).join(', '),
                  }))
                }}>
                <Field label="Where stations and parking are from" error={problem('places_source')}
                  description={isFromOpenRouteService(draft.places_source) ? 'The page names openrouteservice, as its licence asks. Clear this only when nothing from it is left.' : 'Empty when you wrote them yourself.'}>
                  <Input {...field('places_source')} maxLength={120} />
                </Field>
              </NearbyPlacesFinder>
              <fieldset className="venue-guide-part">
                <legend>Official pages</legend>
                <Field label="Website" error={problem('website_url')}><Input {...field('website_url')} type="url" inputMode="url" maxLength={500} placeholder="https://" /></Field>
                <Field label="Directions page" error={problem('directions_url')} description="The venue’s own page about getting there, if it has one."><Input {...field('directions_url')} type="url" inputMode="url" maxLength={500} placeholder="https://" /></Field>
              </fieldset>
              <fieldset className="venue-guide-part">
                <legend>Transit</legend>
                <Field label="Stations nearby" error={problem('stations')} description={`${lines}: name; lines; minutes on foot.`}><Textarea {...field('stations')} rows={3} maxLength={1600} placeholder={'Kenmore; Green Line B, C, D; 4'} /></Field>
                <Field label="Transit tips" error={problem('transit_note')}><Textarea {...field('transit_note')} rows={2} maxLength={GUIDE_NOTE_MAX} placeholder="For example when the last train leaves" /></Field>
              </fieldset>
              <fieldset className="venue-guide-part">
                <legend>Parking</legend>
                <Field label="Where to park" error={problem('parking_places')} description={`${lines}: name; address or remark; minutes on foot.`}><Textarea {...field('parking_places')} rows={3} maxLength={1600} placeholder={'Lansdowne Garage; 75 Lansdowne St; 5'} /></Field>
                <Field label="Parking tips" error={problem('parking_note')}><Textarea {...field('parking_note')} rows={2} maxLength={GUIDE_NOTE_MAX} /></Field>
              </fieldset>
              <fieldset className="venue-guide-part">
                <legend>At the door</legend>
                <Field label="Bags and entry" error={problem('entry_note')}><Textarea {...field('entry_note')} rows={2} maxLength={GUIDE_NOTE_MAX} /></Field>
                <Field label="Accessibility" error={problem('access_note')}><Textarea {...field('access_note')} rows={2} maxLength={GUIDE_NOTE_MAX} /></Field>
              </fieldset>
            </DialogBody>
            <DialogFooter error={error && !error.field ? error.text : ''}>
              <Button type="button" variant="outline" onClick={close} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save guide'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discard} unsaved={changed.length > 0} onOpenChange={setDiscard} subject="guide" onDiscard={onClose} />
    </>
  )
}

function osmUrl(point: string) {
  const [latitude, longitude] = point.split(', ')
  return `https://www.openstreetmap.org/?${new URLSearchParams({ mlat: latitude, mlon: longitude })}#map=18/${latitude}/${longitude}`
}
