'use client'

import { useEffect, useRef, useState } from 'react'
import { knownTimeZones, normalizeTimeZoneInput, suggestTimeZone } from '@/lib/venue-time-zone'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { ArtistSpotifyDialog } from '@/components/ArtistSpotifyDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { isSpotifyArtistUrl, type ArtistIdentity, type VenueIdentity } from '@/lib/entities'
import { UPLOAD_HINT } from '@/lib/image-limits'
import { checkPickedImage, uploadImage } from '@/lib/image-upload-client'

// Edit dialogs for the artist and venue pages (Phase 6, DEC-137). Any member may correct an identity; renaming never
// changes a link (pages are keyed by UUID) or the billed names already saved on shows. Artwork is uploaded to the
// trusted store through the same route as show posters, and is sent only when the member changed it.


function useArtwork(initial: string | null) {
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
    return uploadImage('poster', selectedFile)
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

export function ArtistEditDialog(props: DialogProps<ArtistIdentity>) {
  return <ArtistEditForm key={`${props.open}-${props.value.id}`} {...props} />
}

function ArtistEditForm({ open, onOpenChange, value, onSaved }: DialogProps<ArtistIdentity>) {
  const [name, setName] = useState(value.artist_name)
  const [note, setNote] = useState(value.disambiguation ?? '')
  const artwork = useArtwork(value.image_url)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  // The Spotify profile is changed in its own dialog (a link is saved at once, never mixed with unsaved name or note edits),
  // so this form keeps the artist as it now stands to show the profile and to give that dialog the values it must match.
  const [current, setCurrent] = useState(value)
  const [spotifyOpen, setSpotifyOpen] = useState(false)
  const [spotifyNote, setSpotifyNote] = useState('')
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
    if (saving) return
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
      setError(caught instanceof Error ? caught.message : 'Could not save the artist.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="form"
          busy={saving}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          <DialogHeader>
            <DialogTitle>Edit artist</DialogTitle>
            <DialogDescription>
              Changes apply everywhere this artist is linked. Names already billed on shows stay as they were.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit}>
            <DialogBody>
              <Field label="Name" required>
                <Input ref={nameRef} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label="Note to tell artists apart" description="Optional, for example the city or genre.">
                <Input value={note} maxLength={80} onChange={(event) => setNote(event.target.value)} />
              </Field>
              {/* Which Spotify profile this artist is linked to, and a way to search Spotify and choose another. The change is its own
                  dialog and is saved on its own; a profile already used by another artist cannot be chosen. */}
              <Field label="Spotify artist" description={spotifyNote || 'Search Spotify and choose the right profile. A profile that belongs to another artist can’t be chosen.'}>
                <div>
                <Input readOnly aria-readonly="true" aria-label="Spotify artist"
                  value={!current.spotify_id ? 'Not linked to Spotify'
                    : profileName?.id === current.spotify_id ? (profileName.name ?? 'Linked to Spotify') : 'Linked to Spotify'} />
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setSpotifyOpen(true)}>
                    <SpotifyIcon />{current.spotify_id ? 'Change Spotify profile' : 'Link to Spotify'}
                  </Button>
                  {isSpotifyArtistUrl(current.spotify_url) && (
                    <a className="spotify-link" href={current.spotify_url} target="_blank" rel="noopener noreferrer">Open on Spotify<span className="sr-only"> (opens in a new tab)</span></a>
                  )}
                </div>
                </div>
              </Field>
              {artwork.dropzone('artist-artwork-upload', 'Artwork', `Optional. ${UPLOAD_HINT}.`)}
            </DialogBody>
            <DialogFooter error={error || artwork.error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save artist'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ArtistSpotifyDialog open={spotifyOpen} onOpenChange={setSpotifyOpen} artist={current}
        onDone={(updated, message) => {
          setCurrent(updated)
          setSpotifyNote(message)
          onSaved(updated)
        }} />
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="artist" onDiscard={() => onOpenChange(false)} />
    </>
  )
}

/** Edits a venue; with an empty `id` it adds one instead (Venue Management, MAINT-22), through the same form and checks. */
export function VenueEditDialog(props: DialogProps<VenueIdentity> & { canSetTimeZone?: boolean }) {
  return <VenueEditForm key={`${props.open}-${props.value.id}`} {...props} />
}

function VenueEditForm({ open, onOpenChange, value, onSaved, canSetTimeZone = false }: DialogProps<VenueIdentity> & { canSetTimeZone?: boolean }) {
  const [name, setName] = useState(value.name)
  const [city, setCity] = useState(value.city)
  const [address, setAddress] = useState(value.address ?? '')
  const artwork = useArtwork(value.image_url)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const cityRef = useRef<HTMLInputElement>(null)
  const creating = value.id === ''
  // The venue's time zone (FT-0321): administrators only. The directory does not carry it, so the current value is read when the form opens.
  const [savedZone, setSavedZone] = useState<string | null | undefined>(creating ? null : value.time_zone)
  const [zone, setZone] = useState(value.time_zone ?? '')
  const zoneTouched = useRef(false)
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

  const isDirty =
    name.trim() !== value.name ||
    city.trim() !== value.city ||
    (address.trim() || null) !== value.address ||
    artwork.changed ||
    zoneChanged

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
    setSaving(true)
    try {
      const image = await artwork.resolve()
      if (creating) {
        const response = await fetch('/api/venues', {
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
        onSaved(data.venue)
        onOpenChange(false)
        return
      }
      const body: Record<string, unknown> = {}
      if (name.trim() !== value.name) body.name = name.trim()
      if (city.trim() !== value.city) body.city = city.trim()
      if ((address.trim() || null) !== value.address) body.address = address.trim() || null
      if (image !== undefined) body.image_url = image
      if (Object.keys(body).length === 0 && !zoneChanged) { onOpenChange(false); return }
      let venue: VenueIdentity = value
      if (Object.keys(body).length > 0) {
        const response = await fetch(`/api/venues/${value.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok || !data.venue) throw new Error(data.error || 'Could not save the venue.')
        venue = data.venue
      }
      if (zoneChanged) {
        const zoneResponse = await fetch(`/api/venues/${value.id}/time-zone`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_zone: zoneValue }) })
        const zoneData = await zoneResponse.json().catch(() => ({}))
        if (!zoneResponse.ok) throw new Error(zoneData.error || 'Could not save the time zone.')
        venue = { ...venue, time_zone: zoneValue ?? null }
      }
      onSaved(venue)
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the venue.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="form"
          busy={saving}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          <DialogHeader>
            <DialogTitle>{creating ? 'Add venue' : 'Edit venue'}</DialogTitle>
            <DialogDescription>
              {creating
                ? 'Shows link to the venue when they are added or edited. Check that it is not already listed under another name.'
                : 'The venue and city saved on each show stay as they were until that show is edited.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit}>
            <DialogBody>
              <Field label="Name" required>
                <Input ref={nameRef} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label="City" required>
                <Input ref={cityRef} value={city} maxLength={100} onChange={(event) => setCity(event.target.value)} required />
              </Field>
              <Field label="Street address" description="Optional. Used for Open in Maps.">
                <Input value={address} maxLength={200} onChange={(event) => setAddress(event.target.value)} />
              </Field>
              {canSetTimeZone && (
                <Field label="Time zone" description="Optional. Calendar files then show the show in this zone, and a show’s time is read in it. Empty means unknown.">
                  <div className="flex gap-2">
                    <Input list="venue-time-zones" value={zone} maxLength={64} placeholder="For example America/Chicago"
                      onChange={(event) => { zoneTouched.current = true; setZone(event.target.value) }} />
                    <Button type="button" variant="outline" disabled={saving}
                      onClick={() => { const suggestion = suggestTimeZone(city); zoneTouched.current = true; if (suggestion) setZone(suggestion); else setError('No time zone suggestion for that city. Choose one from the list.') }}>
                      Suggest from city
                    </Button>
                    <datalist id="venue-time-zones">{knownTimeZones().map((name) => <option key={name} value={name} />)}</datalist>
                  </div>
                </Field>
              )}
              {artwork.dropzone('venue-artwork-upload', 'Artwork', `Optional. ${UPLOAD_HINT}.`)}
            </DialogBody>
            <DialogFooter error={error || artwork.error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : creating ? 'Add venue' : 'Save venue'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="venue" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
