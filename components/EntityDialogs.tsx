'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError } from '@/components/ui/form'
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
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Failed to upload artwork')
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
  return { error, resolve, dropzone }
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

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!name.trim()) return setError('Enter the artist name.')
    // Accept a pasted Spotify artist link as well as the bare ID.
    const id = spotifyId.trim().match(/open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/)?.[1] ?? spotifyId.trim()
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-md mx-auto max-h-[90vh] flex flex-col">
        <form onSubmit={submit} className="flex flex-col min-h-0">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="text-lg">Edit artist</DialogTitle>
            <DialogDescription className="text-sm">
              Changes apply everywhere this artist is linked. Names already billed on shows stay as they were.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4 flex-1 overflow-y-auto overflow-x-hidden">
            <Field label="Name" required>
              <Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
            </Field>
            <Field label="Note to tell artists apart" description="Optional, for example the city or genre.">
              <Input value={note} maxLength={80} onChange={(event) => setNote(event.target.value)} />
            </Field>
            <Field label="Spotify artist" description={value.is_active ? 'Tracked artists need a Spotify artist. Stop tracking on the Music page to remove it.' : 'Optional. Paste the artist’s Spotify link or ID.'}>
              <Input value={spotifyId} maxLength={200} onChange={(event) => setSpotifyId(event.target.value)} placeholder="https://open.spotify.com/artist/…" />
            </Field>
            {artwork.dropzone('artist-artwork-upload', 'Artwork', 'Optional. JPEG, PNG, WebP (max 10MB).')}
            {(error || artwork.error) && <FieldError>{error || artwork.error}</FieldError>}
          </div>
          <DialogFooter className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving} className="w-full sm:w-auto">Cancel</Button>
            <Button type="submit" disabled={saving} className="w-full sm:w-auto">{saving ? 'Saving...' : 'Save artist'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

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

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!name.trim() || !city.trim()) return setError('Enter the venue name and city.')
    setSaving(true)
    try {
      const image = await artwork.resolve()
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-md mx-auto max-h-[90vh] flex flex-col">
        <form onSubmit={submit} className="flex flex-col min-h-0">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="text-lg">Edit venue</DialogTitle>
            <DialogDescription className="text-sm">
              The venue and city saved on each show stay as they were until that show is edited.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4 flex-1 overflow-y-auto overflow-x-hidden">
            <Field label="Name" required>
              <Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} required />
            </Field>
            <Field label="City" required>
              <Input value={city} maxLength={100} onChange={(event) => setCity(event.target.value)} required />
            </Field>
            <Field label="Street address" description="Optional. Used for Open in Maps.">
              <Input value={address} maxLength={200} onChange={(event) => setAddress(event.target.value)} />
            </Field>
            {artwork.dropzone('venue-artwork-upload', 'Artwork', 'Optional. JPEG, PNG, WebP (max 10MB).')}
            {(error || artwork.error) && <FieldError>{error || artwork.error}</FieldError>}
          </div>
          <DialogFooter className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving} className="w-full sm:w-auto">Cancel</Button>
            <Button type="submit" disabled={saving} className="w-full sm:w-auto">{saving ? 'Saving...' : 'Save venue'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
