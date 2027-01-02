'use client'

import { useEffect, useRef, useState, type ComponentProps } from 'react'
import dynamic from 'next/dynamic'
import { failureText } from '@/lib/failure-text'
import { ZoneSuggestionNote, askTimeZone, type ZoneSuggestion } from '@/components/venue/ZoneSuggestion'
import { knownTimeZones, normalizeTimeZoneInput } from '@/lib/venue-time-zone'
import { COUNTRIES, countryInputProblem, countryName, normalizeCountryInput, suggestVenueRegion } from '@/lib/venue-region'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { StreamingProfiles, StreamingServicePanel } from '@/components/artists/StreamingProfiles'
import type { StreamingPlatform } from '@/components/artists/PlatformLinks'
import { isPlaceholderVenueText, type ArtistIdentity, type VenueIdentity } from '@/lib/entities'
import type { StampVenue } from '@/lib/passport-stamps'
import type { StampChoice } from '@/components/passport/StampPicker'
import type { VenueField } from '@/lib/venue-details'
import { UPLOAD_HINT } from '@/lib/image-limits'
import { checkPickedImage, uploadImage } from '@/lib/image-upload-client'
import { fetchNew } from '@/lib/create-once'

// Edit dialogs for the artist and venue pages (Phase 6, DEC-137). Any member may correct an identity; renaming never
// changes a link (pages are keyed by UUID) or the billed names already saved on shows. Artwork is uploaded to the
// trusted store, in the folder of artists or venues, and is sent only when the member changed it.


function useArtwork(kind: 'artist' | 'venue', initial: string | null) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(initial)
  const [changed, setChanged] = useState(false)
  const [error, setError] = useState('')
  const take = (file: File | undefined) => {
    if (!file) return
    const problem = checkPickedImage(file)
    if (problem) return setError(problem)
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
    setSelectedFile(file)
    setPreviewUrl(URL.createObjectURL(file))
    setChanged(true)
    setError('')
  }
  const remove = () => {
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
    setSelectedFile(null)
    setPreviewUrl(null)
    setChanged(true)
  }
  /** The value to send: undefined when unchanged, null when removed, or the uploaded URL. */
  const resolve = async (): Promise<string | null | undefined> => {
    if (!changed) return undefined
    if (!selectedFile) return null
    return uploadImage(kind, selectedFile)
  }
  const dropzone = (id: string, label: string, hint: string) => (
    <ImageDropzone
      id={id}
      label={label}
      hint={hint}
      previewUrl={previewUrl}
      previewAlt={`${label} preview`}
      hasImage={Boolean(previewUrl)}
      onSelect={(event) => take(event.target.files?.[0])}
      onRemove={remove}
      dragHandlers={{
        onDragOver: (event) => { event.preventDefault(); event.stopPropagation() },
        onDragEnter: (event) => { event.preventDefault(); event.stopPropagation() },
        onDragLeave: (event) => { event.preventDefault(); event.stopPropagation() },
        onDrop: (event) => { event.preventDefault(); event.stopPropagation(); take(event.dataTransfer.files[0]) },
      }}
    />
  )
  return { changed, error, resolve, dropzone }
}

interface DialogProps<T> {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: T
  onSaved: (value: T) => void
}

/** `mayManage` shows the Apple Music and SoundCloud rows for whoever manages artists of the Streaming profiles section (Spotify is open to members). */
export function ArtistEditDialog(props: DialogProps<ArtistIdentity> & { mayManage?: boolean }) {
  return <ArtistEditForm key={`${props.open}-${props.value.id}`} {...props} />
}

function ArtistEditForm({ open, onOpenChange, value: given, onSaved, mayManage = false }: DialogProps<ArtistIdentity> & { mayManage?: boolean }) {
  // As it stood when the form opened. The page may read its record again behind an open form, and a field nobody touched here must not then count as changed.
  const [value] = useState(given)
  const [name, setName] = useState(value.artist_name)
  const [note, setNote] = useState(value.disambiguation ?? '')
  const artwork = useArtwork('artist', value.image_url)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  // The Spotify profile is changed in its own dialog (a link is saved at once, never mixed with unsaved name or note edits),
  // so this form keeps the artist as it now stands to show the profile and to give that dialog the values it must match.
  const [current, setCurrent] = useState(value)
  const [spotifyNote, setSpotifyNote] = useState('')
  const [step, setStep] = useState<StreamingPlatform | null>(null)
  const [lastStep, setLastStep] = useState<StreamingPlatform | null>(null)
  const [linking, setLinking] = useState(false)
  const [profileName, setProfileName] = useState<{ id: string; name: string | null } | null>(null)

  useEffect(() => {
    const id = current.spotify_id
    if (!id) return
    const request = new AbortController()
    void (async () => {
      try {
        const response = await fetch(`/api/artists/${current.id}/spotify`, { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
        const data = await response.json().catch(() => ({})) as { linked?: boolean; spotify_name?: string | null }
        if (!request.signal.aborted) setProfileName({ id, name: response.ok && data.linked ? data.spotify_name ?? null : null })
      } catch {
        if (!request.signal.aborted) setProfileName({ id, name: null })
      }
    })()
    return () => request.abort()
  }, [current.id, current.spotify_id])

  const isDirty =
    name.trim() !== value.artist_name ||
    (note.trim() || null) !== value.disambiguation ||
    artwork.changed

  const requestClose = () => {
    if (saving || linking) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!name.trim()) {
      setError('Enter the artist name.')
      nameRef.current?.focus()
      return
    }
    setSaving(true)
    try {
      const image = await artwork.resolve()
      const body: Record<string, unknown> = {}
      if (name.trim() !== value.artist_name) body.artist_name = name.trim()
      if ((note.trim() || null) !== value.disambiguation) body.disambiguation = note.trim() || null
      if (image !== undefined) body.image_url = image
      if (Object.keys(body).length === 0) { onOpenChange(false); return }
      const response = await fetch(`/api/artists/${value.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.artist) throw new Error(data.error || 'Could not save the artist.')
      onSaved(data.artist)
      onOpenChange(false)
    } catch (caught) {
      setError(failureText(caught, 'Could not save the artist.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size={step ? 'complex' : 'form'}
          busy={saving || linking}
          // Opens on the title, not the Name field: on a phone a focused field raises the keyboard before anyone chose to type.
          onOpenAutoFocus={focusDialogTitle}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          {step ? (
            <StreamingServicePanel platform={step} mayManage={mayManage} artist={current} stepped onClose={() => setStep(null)} onBusy={setLinking}
              onDone={(updated, message) => { setCurrent(updated); setSpotifyNote(message); onSaved(updated) }} />
          ) : (
            <DialogHeader>
              <DialogTitle tabIndex={-1}>Edit artist</DialogTitle>
              <DialogDescription>
                Changes apply everywhere this artist is linked. Names already billed on shows stay as they were.
              </DialogDescription>
            </DialogHeader>
          )}
          <form onSubmit={submit} hidden={Boolean(step)}>
            <DialogBody>
              <Field label="Name" required>
                <Input ref={nameRef} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label="Note to tell artists apart" description="Optional, for example the city or genre.">
                <Input value={note} maxLength={80} onChange={(event) => setNote(event.target.value)} />
              </Field>
              <StreamingProfiles artist={current} mayManage={mayManage} disabled={saving}
                spotifyName={current.spotify_id && profileName?.id === current.spotify_id ? profileName.name : null}
                returnedFrom={step ? null : lastStep} onOpen={(platform) => { setLastStep(platform); setStep(platform) }} />
                {spotifyNote && <p role="status" className="streaming-profiles-note">{spotifyNote}</p>}
              {artwork.dropzone('artist-artwork-upload', 'Artwork', `Optional. ${UPLOAD_HINT}.`)}
            </DialogBody>
            <DialogFooter error={error || artwork.error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save artist'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={open && isDirty} onOpenChange={setDiscardOpen} subject="artist" onDiscard={() => onOpenChange(false)} />
    </>
  )
}

const VENUE_ARTWORK_ID = 'venue-artwork-upload'

// Drawings and lettering of the stamps: fetched only when an administrator edits a venue.
const StampField = dynamic(() => import('@/components/passport/StampPicker').then((module) => module.StampField), { ssr: false })
const VenueDatesDialog = dynamic(() => import('@/components/admin/VenueDatesDialog').then((module) => module.VenueDatesDialog), { ssr: false })
const StampPanel = dynamic(() => import('@/components/passport/StampPicker').then((module) => module.StampPanel), { ssr: false })

interface VenueEditProps extends DialogProps<VenueIdentity> {
  /** Region, country and stamp: whoever may manage venues. */
  mayManage?: boolean
  /** Full administrators: it moves the times of past shows. */
  canSetTimeZone?: boolean
  /** The field to start on, when the form was opened to fill it in. */
  startOn?: VenueField
  /** Values to begin with instead of today's: what a correction proposes. */
  proposed?: { time_zone?: string | null; region?: string | null; country?: string | null }
}

/** An input with "Suggest from city" beside it. The field's label and description belong to the input, so it takes what Field gives. */
function SuggestInput({ onSuggest, busy, action = 'Suggest from city', ...input }: ComponentProps<typeof Input> & { onSuggest: () => void; busy: boolean; action?: string; 'data-field': VenueField }) {
  return (
    <div className="flex gap-2">
      <Input {...input} />
      <Button type="button" variant="outline" disabled={busy} onClick={onSuggest}>{action}</Button>
    </div>
  )
}

/** Edits a venue; with an empty `id` it adds one instead (Venue Management, MAINT-22), through the same form and checks. */
export function VenueEditDialog(props: VenueEditProps) {
  return <VenueEditForm key={`${props.open}-${props.value.id}`} {...props} />
}

function VenueEditForm({ open, onOpenChange, value: given, onSaved, canSetTimeZone = false, mayManage = canSetTimeZone, startOn, proposed }: VenueEditProps) {
  // As it stood when the form opened, as in ArtistEditForm.
  const [value] = useState(given)
  const [name, setName] = useState(value.name)
  const [city, setCity] = useState(value.city)
  const [address, setAddress] = useState(value.address ?? '')
  const artwork = useArtwork('venue', value.image_url)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  // A venue with shows gets its time zone together with their start times (FT-0404): everything else is saved, then these are checked.
  const [dates, setDates] = useState<VenueIdentity | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const cityRef = useRef<HTMLInputElement>(null)
  const creating = value.id === ''
  // The venue's time zone (FT-0321): administrators only. The directory does not carry it, so the current value is read when the form opens.
  const [savedZone, setSavedZone] = useState<string | null | undefined>(creating ? null : value.time_zone)
  const [zone, setZone] = useState(proposed?.time_zone ?? value.time_zone ?? '')
  const zoneTouched = useRef(Boolean(proposed?.time_zone))
  useEffect(() => {
    if (!canSetTimeZone || creating || value.time_zone !== undefined) return
    let live = true
    fetch(`/api/venues/${value.id}`).then((response) => (response.ok ? response.json() : null)).then((data) => {
      if (!live || !data?.venue) return
      setSavedZone(data.venue.time_zone ?? null)
      if (!zoneTouched.current) setZone(data.venue.time_zone ?? '')
    }).catch(() => {})
    return () => { live = false }
  }, [canSetTimeZone, creating, value.id, value.time_zone])
  const zoneValue = normalizeTimeZoneInput(zone)
  const zoneChanged = canSetTimeZone && savedZone !== undefined && zoneValue !== undefined && zoneValue !== savedZone
  // The venue's region and country (WS-J, FT-0202): whoever may manage venues, read with the venue when the form opens, never inferred.
  const [savedPlace, setSavedPlace] = useState<{ region: string | null; country: string | null } | undefined>(creating ? { region: null, country: null } : value.region !== undefined ? { region: value.region ?? null, country: value.country ?? null } : undefined)
  const place = proposed?.country ? proposed : value
  const [region, setRegion] = useState(place.region ?? '')
  const [country, setCountry] = useState(countryName(place.country) ?? place.country ?? '')
  const placeTouched = useRef(Boolean(proposed?.country))
  // From the city, region and country as they stand in the form, and the venue's stored point. Several answers are offered, never chosen.
  const [zoneFound, setZoneFound] = useState<ZoneSuggestion | null>(null)
  const suggestZone = async () => {
    setError('')
    try {
      const found = await askTimeZone({ id: value.id, city, region, country })
      setZoneFound(found)
      if (found.zone) { zoneTouched.current = true; setZone(found.zone) }
    } catch (caught) {
      setZoneFound(null)
      setError(failureText(caught, 'No time zone could be suggested. Choose one from the list.'))
    }
  }
  useEffect(() => {
    if (!mayManage || creating || value.region !== undefined) return
    let live = true
    fetch(`/api/venues/${value.id}`).then((response) => (response.ok ? response.json() : null)).then((data) => {
      if (!live || !data?.venue) return
      setSavedPlace({ region: data.venue.region ?? null, country: data.venue.country ?? null })
      if (!placeTouched.current) { setRegion(data.venue.region ?? ''); setCountry(countryName(data.venue.country) ?? data.venue.country ?? '') }
    }).catch(() => {})
    return () => { live = false }
  }, [mayManage, creating, value.id, value.region])
  const countryValue = normalizeCountryInput(country)
  const regionValue = region.trim() || null
  const placeChanged = mayManage && savedPlace !== undefined && countryValue !== undefined && (regionValue !== savedPlace.region || countryValue !== savedPlace.country)

  // The venue's Passport stamp (FT-0382): whoever may manage venues, read with who has which one. A placeholder ("TBA") gets no stamp.
  const hasStamp = mayManage && !creating && !isPlaceholderVenueText(value.name)
  const [stamps, setStamps] = useState<StampVenue[] | 'failed' | null>(null)
  const [stamp, setStamp] = useState<StampChoice | null>(null)
  const [stampStep, setStampStep] = useState<'form' | 'open' | 'returned'>('form')
  const [stampRead, setStampRead] = useState(0)
  const readStampsAgain = () => { setStamps(null); setStampRead((count) => count + 1) }
  useEffect(() => {
    if (!hasStamp || !open) return
    const request = new AbortController()
    fetch('/api/venues/stamps', { signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { venues?: StampVenue[] } | null) => { if (!request.signal.aborted) setStamps(data?.venues ?? 'failed') })
      .catch(() => { if (!request.signal.aborted) setStamps('failed') })
    return () => request.abort()
  }, [hasStamp, open, stampRead])
  const stampNow = Array.isArray(stamps) ? stamps.find((venue) => venue.id === value.id)?.stamp_design ?? null : null
  const stampSubject = { name, city, country: countryValue ?? null }

  const isDirty =
    stamp !== null ||
    name.trim() !== value.name ||
    city.trim() !== value.city ||
    (address.trim() || null) !== value.address ||
    artwork.changed ||
    zoneChanged ||
    placeChanged

  const requestClose = () => {
    if (saving) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!name.trim() || !city.trim()) {
      setError('Enter the venue name and city.')
      if (!name.trim()) nameRef.current?.focus()
      else cityRef.current?.focus()
      return
    }
    if (canSetTimeZone && zoneValue === undefined) {
      setError('Choose a time zone from the list, or leave it empty.')
      return
    }
    const countryProblem = mayManage ? countryInputProblem(country) : null
    if (countryProblem) {
      setError(countryProblem)
      return
    }
    if (mayManage && regionValue && !countryValue) {
      setError('Choose a country as well as a region.')
      return
    }
    setSaving(true)
    try {
      const image = await artwork.resolve()
      if (creating) {
        const response = await fetchNew('/api/venues', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.trim(), city: city.trim(), address: address.trim() || null, image_url: image ?? null }),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok || !data.venue) throw new Error(data.error || 'Could not add the venue.')
        if (canSetTimeZone && zoneValue) {
          const zoneResponse = await fetch(`/api/venues/${data.venue.id}/time-zone`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_zone: zoneValue }) })
          if (!zoneResponse.ok) throw new Error('The venue was added, but its time zone could not be saved. Edit the venue to set it.')
          data.venue.time_zone = zoneValue
        }
        if (mayManage && (regionValue || countryValue)) {
          const placeResponse = await fetch(`/api/venues/${data.venue.id}/region`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region: regionValue, country: countryValue }) })
          if (!placeResponse.ok) throw new Error('The venue was added, but its region could not be saved. Edit the venue to set it.')
          data.venue.region = regionValue
          data.venue.country = countryValue
        }
        onSaved(data.venue)
        onOpenChange(false)
        return
      }
      const body: Record<string, unknown> = {}
      if (name.trim() !== value.name) body.name = name.trim()
      if (city.trim() !== value.city) body.city = city.trim()
      if ((address.trim() || null) !== value.address) body.address = address.trim() || null
      if (image !== undefined) body.image_url = image
      if (Object.keys(body).length === 0 && !zoneChanged && !placeChanged && !stamp) { onOpenChange(false); return }
      let venue: VenueIdentity = value
      if (Object.keys(body).length > 0) {
        const response = await fetch(`/api/venues/${value.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok || !data.venue) throw new Error(data.error || 'Could not save the venue.')
        venue = data.venue
      }
      if (placeChanged) {
        const placeResponse = await fetch(`/api/venues/${value.id}/region`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region: regionValue, country: countryValue }) })
        const placeData = await placeResponse.json().catch(() => ({}))
        if (!placeResponse.ok) throw new Error(placeData.error || 'Could not save the region.')
        venue = { ...venue, region: regionValue, country: countryValue }
      }
      if (stamp) {
        const stampResponse = await fetch(`/api/venues/${value.id}/stamp`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ design: stamp.design, swap_with: stamp.swap?.id ?? null }) })
        const stampData = await stampResponse.json().catch(() => ({}))
        if (stampResponse.status === 409) { setStamp(null); readStampsAgain() }
        if (!stampResponse.ok) throw new Error(stampData.error || 'Could not save the stamp.')
        venue = { ...venue, stamp_design: stamp.design }
      }
      if (zoneChanged) {
        const zoneResponse = await fetch(`/api/venues/${value.id}/time-zone`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_zone: zoneValue }) })
        const zoneData = await zoneResponse.json().catch(() => ({}))
        if (zoneResponse.status === 409 && zoneData.code === 'has_shows') { setDates(venue); return }
        if (!zoneResponse.ok) throw new Error(zoneData.error || 'Could not save the time zone.')
        venue = { ...venue, time_zone: zoneValue ?? null }
      }
      onSaved(venue)
      onOpenChange(false)
    } catch (caught) {
      setError(failureText(caught, 'Could not save the venue.'))
    } finally {
      setSaving(false)
    }
  }

  if (dates && open) {
    return <VenueDatesDialog venue={dates} timeZone={zoneValue ?? null}
      onClose={() => { if (dates === value) setDates(null); else { onSaved(dates); onOpenChange(false) } }}
      onSaved={() => { onSaved({ ...dates, time_zone: zoneValue ?? null }); onOpenChange(false) }} />
  }
  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size={stampStep === 'open' ? 'complex' : 'form'}
          busy={saving}
          onOpenAutoFocus={(event) => {
            const field = startOn && (event.currentTarget as HTMLElement).querySelector<HTMLElement>(startOn === 'artwork' ? `#${VENUE_ARTWORK_ID}` : `[data-field="${startOn}"]`)
            if (!field) return
            event.preventDefault()
            field.focus()
          }}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          {stampStep === 'open' && Array.isArray(stamps) && stampNow !== null && (
            <StampPanel venueId={value.id} subject={stampSubject} current={stampNow} venues={stamps} choice={stamp} onChoose={setStamp} onBack={() => setStampStep('returned')} />
          )}
          {stampStep !== 'open' && <DialogHeader>
            <DialogTitle>{creating ? 'Add venue' : 'Edit venue'}</DialogTitle>
            <DialogDescription>
              {creating
                ? 'Shows link to the venue when they are added or edited. Check that it is not already listed under another name.'
                : 'Each show keeps the venue name and city it was saved with. Import & Export can correct them for many shows at once.'}
            </DialogDescription>
          </DialogHeader>}
          <form onSubmit={submit} hidden={stampStep === 'open'}>
            <DialogBody>
              <Field label="Name" required>
                <Input ref={nameRef} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label="City" required>
                <Input ref={cityRef} value={city} maxLength={100} onChange={(event) => setCity(event.target.value)} required />
              </Field>
              <Field label="Street address" description="Optional. Used for Open in Maps.">
                <Input data-field="address" value={address} maxLength={200} onChange={(event) => setAddress(event.target.value)} />
              </Field>
              {canSetTimeZone && (
                <Field label="Time zone" description="Optional. Calendar files then show the show in this zone, and a show’s time is read in it. Empty means unknown. For a venue with shows you check their start times next.">
                  <SuggestInput data-field="time_zone" list="venue-time-zones" value={zone} maxLength={64} placeholder="For example America/Chicago" busy={saving}
                    onChange={(event) => { zoneTouched.current = true; setZone(event.target.value) }}
                    onSuggest={() => void suggestZone()} action="Suggest" />
                </Field>
              )}
              {canSetTimeZone && <ZoneSuggestionNote suggestion={zoneFound} disabled={saving} onChoose={(chosen) => { zoneTouched.current = true; setZone(chosen); setZoneFound(null) }} />}
              {mayManage && (
                <>
                  <Field label="Region" description="Optional. State, province or similar, for example MA or Ontario. Empty means not set; it is never filled in for you.">
                    <SuggestInput data-field="region" value={region} maxLength={60} placeholder="For example MA" busy={saving}
                      onChange={(event) => { placeTouched.current = true; setRegion(event.target.value) }}
                      onSuggest={() => { const suggestion = suggestVenueRegion(city); placeTouched.current = true; if (suggestion) { setRegion(suggestion.region); setCountry(countryName(suggestion.country) ?? suggestion.country) } else setError('The city text does not end in one certain state or province, so there is no suggestion. Enter it yourself.') }} />
                  </Field>
                  <Field label="Country" description="Optional. Needed when a region is set.">
                    <Input data-field="country" list="venue-countries" value={country} maxLength={64} placeholder="For example United States"
                      onChange={(event) => { placeTouched.current = true; setCountry(event.target.value) }} />
                  </Field>
                  <datalist id="venue-time-zones">{knownTimeZones().map((name) => <option key={name} value={name} />)}</datalist>
                  <datalist id="venue-countries">{COUNTRIES.map((entry) => <option key={entry.code} value={entry.name} />)}</datalist>
                </>
              )}
              {hasStamp && (
                <StampField subject={stampSubject} current={stampNow} choice={stamp} failed={stamps === 'failed'} disabled={saving} returned={stampStep === 'returned'}
                  onOpen={() => setStampStep('open')} onRetry={readStampsAgain} />
              )}
              {artwork.dropzone(VENUE_ARTWORK_ID, 'Artwork', `Optional. ${UPLOAD_HINT}.`)}
            </DialogBody>
            <DialogFooter error={error || artwork.error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : creating ? 'Add venue' : 'Save venue'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={open && isDirty} onOpenChange={setDiscardOpen} subject="venue" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
