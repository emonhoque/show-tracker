'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import type { ArtistIdentity, VenueIdentity } from '@/lib/entities'

// Edit dialogs for the artist and venue pages (Phase 6, DEC-137). Any member may correct an identity; renaming never
// changes a link (pages are keyed by UUID) or the billed names already saved on shows. Artwork is uploaded to the
// trusted store through the same route as show posters, and is sent only when the member changed it.

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_SIZE = 10 * 1024 * 1024

function useArtwork(initial: string | null) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(initial)
  const [changed, setChanged] = useState(false)
  const [error, setError] = useState('')
  const take = (file: File | undefined) => {
    if (!file) return
    if (!ALLOWED_TYPES.includes(file.type)) return setError('Invalid file type. Only JPEG, PNG, and WebP images are allowed.')
    if (file.size > MAX_SIZE) return setError('File too large. Maximum size is 10MB.')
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
    const upload = new FormData()
    upload.append('file', selectedFile)
    const response = await fetch('/api/upload-poster', { method: 'POST', body: upload })
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not upload artwork')
    return (await response.json()).url as string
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
  const [spotifyId, setSpotifyId] = useState(value.spotify_id ?? '')
  const artwork = useArtwork(value.image_url)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  const normalizedSpotifyId =
    spotifyId.trim().match(/open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/)?.[1] ?? spotifyId.trim()
  const isDirty =
    name.trim() !== value.artist_name ||
    (note.trim() || null) !== value.disambiguation ||
    (normalizedSpotifyId || null) !== value.spotify_id ||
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
    const id = normalizedSpotifyId
    setSaving(true)
    try {
      const image = await artwork.resolve()
      const body: Record<string, unknown> = {}
      if (name.trim() !== value.artist_name) body.artist_name = name.trim()
      if ((note.trim() || null) !== value.disambiguation) body.disambiguation = note.trim() || null
      if ((id || null) !== value.spotify_id) body.spotify_id = id || null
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
              <Field label="Spotify artist" description={value.is_active ? 'Tracked artists need a Spotify artist. Stop tracking on the Music page to remove it.' : 'Optional. Paste the artist’s Spotify link or ID.'}>
                <Input value={spotifyId} maxLength={200} onChange={(event) => setSpotifyId(event.target.value)} placeholder="https://open.spotify.com/artist/…" />
              </Field>
              {artwork.dropzone('artist-artwork-upload', 'Artwork', 'Optional. JPEG, PNG, WebP (max 10MB).')}
            </DialogBody>
            <DialogFooter error={error || artwork.error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save artist'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="artist" onDiscard={() => onOpenChange(false)} />
    </>
  )
}

/** Edits a venue; with an empty `id` it adds one instead (Venue Management, MAINT-22), through the same form and checks. */
export function VenueEditDialog(props: DialogProps<VenueIdentity>) {
  return <VenueEditForm key={`${props.open}-${props.value.id}`} {...props} />
}

function VenueEditForm({ open, onOpenChange, value, onSaved }: DialogProps<VenueIdentity>) {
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

  const isDirty =
    name.trim() !== value.name ||
    city.trim() !== value.city ||
    (address.trim() || null) !== value.address ||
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
    if (!name.trim() || !city.trim()) {
      setError('Enter the venue name and city.')
      if (!name.trim()) nameRef.current?.focus()
      else cityRef.current?.focus()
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
        onSaved(data.venue)
        onOpenChange(false)
        return
      }
      const body: Record<string, unknown> = {}
      if (name.trim() !== value.name) body.name = name.trim()
      if (city.trim() !== value.city) body.city = city.trim()
      if ((address.trim() || null) !== value.address) body.address = address.trim() || null
      if (image !== undefined) body.image_url = image
      if (Object.keys(body).length === 0) { onOpenChange(false); return }
      const response = await fetch(`/api/venues/${value.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.venue) throw new Error(data.error || 'Could not save the venue.')
      onSaved(data.venue)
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
              {artwork.dropzone('venue-artwork-upload', 'Artwork', 'Optional. JPEG, PNG, WebP (max 10MB).')}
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
