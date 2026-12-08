'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { NativeSelect } from '@/components/ui/select'
import { SERIES_DESCRIPTION_MAX, SERIES_NAME_MAX, SERIES_TYPE_LABELS } from '@/lib/series'
import { SERIES_TYPES, type SeriesRef } from '@/lib/types'

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_SIZE = 10 * 1024 * 1024

interface SeriesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The series being edited; omit to create one. */
  series?: SeriesRef | null
  onSaved: (series: SeriesRef) => void
}

/**
 * Creates or edits a series: name, optional description, optional artwork (uploaded to the trusted store through
 * the same route as show posters). Nothing else about a series is editable; membership is set from the shows.
 */
export function SeriesDialog(props: SeriesDialogProps) {
  // Remounts the form when it opens for a different series, so no state is copied in an effect.
  return <SeriesDialogForm key={`${props.open}-${props.series?.id ?? 'new'}`} {...props} />
}

function SeriesDialogForm({ open, onOpenChange, series, onSaved }: SeriesDialogProps) {
  const [name, setName] = useState(series?.name ?? '')
  const [type, setType] = useState<string>(series?.type ?? '')
  const [description, setDescription] = useState(series?.description ?? '')
  const [artworkUrl, setArtworkUrl] = useState(series?.artwork_url ?? '')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(series?.artwork_url ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  const isDirty = Boolean(series) && (
    name !== (series?.name ?? '') ||
    type !== (series?.type ?? '') ||
    description !== (series?.description ?? '') ||
    Boolean(selectedFile) ||
    artworkUrl !== (series?.artwork_url ?? '')
  )

  const requestClose = () => {
    if (saving) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const takeFile = (file: File | undefined) => {
    if (!file) return
    if (!ALLOWED_TYPES.includes(file.type)) return setError('Invalid file type. Only JPEG, PNG, and WebP images are allowed.')
    if (file.size > MAX_SIZE) return setError('File too large. Maximum size is 10MB.')
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
    setSelectedFile(file)
    setPreviewUrl(URL.createObjectURL(file))
    setError('')
  }
  const removeArtwork = () => {
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
    setSelectedFile(null)
    setPreviewUrl(null)
    setArtworkUrl('')
  }

  const handleSubmit = async (event: React.FormEvent) => {
    // This dialog can sit inside the Add/Edit Show form's React tree; its submit must not reach that form.
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!name.trim()) {
      setError('Give the group a name')
      nameRef.current?.focus()
      return
    }

    setSaving(true)
    try {
      let artwork = artworkUrl
      if (selectedFile) {
        const upload = new FormData()
        upload.append('file', selectedFile)
        const uploadResponse = await fetch('/api/upload-poster', { method: 'POST', body: upload })
        if (!uploadResponse.ok) throw new Error((await uploadResponse.json().catch(() => ({}))).error || 'Could not upload artwork')
        artwork = (await uploadResponse.json()).url
      }
      const response = await fetch(series ? `/api/series/${series.id}` : '/api/series', {
        method: series ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, type: type !== (series?.type ?? '') ? type : undefined, description, artwork_url: artwork }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.series) throw new Error(body.error || `Could not ${series ? 'update' : 'create'} the group`)
      onSaved(body.series as SeriesRef)
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.')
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
            <DialogTitle>{series ? 'Edit group' : 'Create group'}</DialogTitle>
            <DialogDescription>
              Keep related tour stops, festival days or other shows together.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit}>
            <DialogBody>
              <Field label="Name" required>
                <Input ref={nameRef} value={name} maxLength={SERIES_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Group name" required />
              </Field>
              <Field label="Type" required={!series}>
                <NativeSelect value={type} onChange={(event) => setType(event.target.value)} required={!series}>
                  {!series?.type && <option value="" disabled={!series}>{series ? 'No type' : 'Choose a type'}</option>}
                  {SERIES_TYPES.map((value) => <option key={value} value={value}>{SERIES_TYPE_LABELS[value]}</option>)}
                </NativeSelect>
              </Field>
              <Field label="Description">
                <Textarea value={description} maxLength={SERIES_DESCRIPTION_MAX} rows={3} className="resize-none"
                  onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
              </Field>
              <ImageDropzone
                id="series-artwork-upload"
                label="Artwork"
                hint="Optional. JPEG, PNG, WebP (max 10MB). The group uses a show poster if you leave this blank."
                previewUrl={previewUrl}
                previewAlt="Group artwork preview"
                hasImage={Boolean(previewUrl)}
                onSelect={(event) => takeFile(event.target.files?.[0])}
                onRemove={removeArtwork}
                dragHandlers={{
                  onDragOver: (event) => { event.preventDefault(); event.stopPropagation() },
                  onDragEnter: (event) => { event.preventDefault(); event.stopPropagation() },
                  onDragLeave: (event) => { event.preventDefault(); event.stopPropagation() },
                  onDrop: (event) => { event.preventDefault(); event.stopPropagation(); takeFile(event.dataTransfer.files[0]) },
                }}
              />
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : series ? 'Save group' : 'Create group'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {series && <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="group" onDiscard={() => onOpenChange(false)} />}
    </>
  )
}
