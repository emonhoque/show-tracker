'use client'

import { useState, useEffect, useRef } from 'react'
import Image from 'next/image'
import { ConcealableField } from '@/components/FinancialPrivacy'
import { ActionButton, Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { CheckboxField, Field } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'
import { MerchArtistPicker, MerchShowPicker, type MerchShowOption } from '@/components/MerchPickers'
import { requestAchievementCheck } from '@/lib/achievements/client'
import {
  validateMerchName,
  validateArtistName,
  validateMerchNotes,
} from '@/lib/validation'
import { MERCH_CATEGORIES, PURCHASE_SOURCES, parsePriceToMinor } from '@/lib/merch'
import { Show } from '@/lib/types'
import './merch.css'
import { X, Upload, Star, Sparkles, Palette } from 'lucide-react'

const MAX_IMAGES = 5
const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

interface AddMerchModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onItemAdded: () => void
  prefillArtist?: string
  prefillArtistSpotifyId?: string
  prefillShowId?: string
  prefillShowTitle?: string
}

function emptyMerchForm(prefillArtist?: string, prefillShowId?: string) {
  return {
    name: '',
    artist_name: prefillArtist || '',
    category: 'shirt',
    variant: '',
    quantity: '1',
    condition: 'new',
    purchase_date: '',
    purchase_price: '',
    purchase_source: prefillShowId ? 'concert' : '',
    notes: '',
    is_signed: false,
    is_limited_edition: false,
    is_custom: false,
  }
}

type MerchDraft = {
  form: ReturnType<typeof emptyMerchForm>
  images: { file: File; preview: string }[]
  showId: string
  artistId: string | null
  artistImage: string | null
}

export function AddMerchModal({
  open,
  onOpenChange,
  onItemAdded,
  prefillArtist,
  prefillArtistSpotifyId,
  prefillShowId,
  prefillShowTitle,
}: AddMerchModalProps) {
  const [drafts, setDrafts] = useState<Record<string, MerchDraft>>({})
  const previewUrls = useRef(new Set<string>())
  const [uploadingImages, setUploadingImages] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const artistSearchRef = useRef<HTMLInputElement>(null)
  const showSearchRef = useRef<HTMLInputElement>(null)
  const priceRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [shows, setShows] = useState<MerchShowOption[]>([])
  const [showDropdownOpen, setShowDropdownOpen] = useState(false)
  const [linkingArtist, setLinkingArtist] = useState(false)
  const busy = saving || linkingArtist
  const { showToast } = useToast()
  const contextKey = prefillShowId || 'merch'
  const initialForm = emptyMerchForm(prefillArtist, prefillShowId)
  const initialDraft: MerchDraft = { form: initialForm, images: [], showId: prefillShowId || '', artistId: null, artistImage: null }
  const { form: formData, images, showId: selectedShowId, artistId: selectedArtistId, artistImage: selectedArtistImage } = drafts[contextKey] ?? initialDraft
  const hasDraft = images.length > 0 || selectedShowId !== initialDraft.showId ||
    Object.entries(initialForm).some(([key, value]) => formData[key as keyof typeof initialForm] !== value)

  const updateDraft = (update: (draft: MerchDraft) => MerchDraft) => {
    setDrafts(previous => ({ ...previous, [contextKey]: update(previous[contextKey] ?? initialDraft) }))
  }

  useEffect(() => {
    const urls = previewUrls.current
    return () => { urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [])

  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) {
      setError('')
      setShowDropdownOpen(false)
    }
  }

  // Fetch shows the signed-in member has RSVP'd "going" to (identity comes
  // from the session via Show.myStatus, never from localStorage).
  useEffect(() => {
    if (!open) return
    const fetchShows = async () => {
      try {
        const res = await fetch('/api/shows/past?limit=200')
        if (res.ok) {
          const data = await res.json()
          const pastShows = (data.shows || []) as Show[]
          const filtered = pastShows
            .filter(s => s.myStatus === 'going')
            .map(s => ({ id: s.id, title: s.title, date_time: s.date_time, venue: s.venue, show_artists: s.show_artists }))
          setShows(filtered)
        }
      } catch {
        // Non-critical
      }
    }
    fetchShows()
  }, [open])

  // Auto-link prefilled artist to Spotify/DB when modal opens with matching prefill
  useEffect(() => {
    if (!open || !prefillArtistSpotifyId || !prefillArtist) return
    if (formData.artist_name !== prefillArtist || selectedArtistId) return
    const controller = new AbortController()
    const linkArtist = async () => {
      try {
        const res = await fetch('/api/artists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spotifyId: prefillArtistSpotifyId }),
          signal: controller.signal,
        })
        if (res.ok) {
          const dbArtist = await res.json()
          if (controller.signal.aborted) return
          const defaults = emptyMerchForm(prefillArtist, prefillShowId)
          setDrafts(previous => {
            const draft = previous[contextKey] ?? {
              form: defaults, images: [], showId: prefillShowId || '', artistId: null, artistImage: null,
            }
            if (draft.form.artist_name !== prefillArtist || draft.artistId) return previous
            return { ...previous, [contextKey]: { ...draft, artistId: dbArtist.id, artistImage: dbArtist.image_url || null } }
          })
        }
      } catch {
        // Non-critical
      }
    }
    linkArtist()
    return () => controller.abort()
  }, [open, contextKey, prefillShowId, prefillArtistSpotifyId, prefillArtist, formData.artist_name, selectedArtistId])

  const clearDraft = () => {
    images.forEach(({ preview }) => {
      URL.revokeObjectURL(preview)
      previewUrls.current.delete(preview)
    })
    setDrafts(previous => {
      const next = { ...previous }
      delete next[contextKey]
      return next
    })
  }

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    const remaining = MAX_IMAGES - images.length
    if (remaining <= 0) return

    const validFiles: File[] = []
    for (const file of files.slice(0, remaining)) {
      if (!ALLOWED_TYPES.includes(file.type)) {
        setError('Only JPEG, PNG, and WebP images are allowed.')
        continue
      }
      if (file.size > MAX_FILE_SIZE) {
        setError('Each image must be under 10MB.')
        continue
      }
      validFiles.push(file)
    }

    if (validFiles.length > 0) {
      const added = validFiles.map(file => {
        const preview = URL.createObjectURL(file)
        previewUrls.current.add(preview)
        return { file, preview }
      })
      updateDraft(draft => ({ ...draft, images: [...draft.images, ...added] }))
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeImage = (index: number) => {
    const { preview } = images[index]
    URL.revokeObjectURL(preview)
    previewUrls.current.delete(preview)
    updateDraft(draft => ({ ...draft, images: draft.images.filter((_, i) => i !== index) }))
  }

  const uploadImages = async (): Promise<string[]> => {
    const urls: string[] = []
    for (const { file } of images) {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/upload-merch-image', { method: 'POST', body: fd })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not upload image')
      }
      const data = await res.json()
      urls.push(data.url)
    }
    return urls
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')

    const nameValidation = validateMerchName(formData.name)
    if (!nameValidation.isValid) {
      setError(nameValidation.error!)
      nameRef.current?.focus()
      return
    }

    const artistValidation = validateArtistName(formData.artist_name)
    if (!artistValidation.isValid) {
      setError(artistValidation.error!)
      artistSearchRef.current?.focus()
      return
    }

    const notesValidation = validateMerchNotes(formData.notes)
    if (!notesValidation.isValid) {
      setError(notesValidation.error!)
      notesRef.current?.focus()
      return
    }

    if (formData.purchase_price) {
      const priceMinor = parsePriceToMinor(formData.purchase_price)
      if (priceMinor === null) {
        setError('Enter a valid price.')
        priceRef.current?.focus()
        return
      }
    }

    setSaving(true)
    try {
      let imageUrls: string[] = []
      if (images.length > 0) {
        setUploadingImages(true)
        try {
          imageUrls = await uploadImages()
        } finally {
          setUploadingImages(false)
        }
      }

      const res = await fetch('/api/merch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          artist_name: formData.artist_name,
          artist_id: selectedArtistId || null,
          show_id: selectedShowId || null,
          category: formData.category,
          variant: formData.variant || null,
          quantity: formData.quantity,
          condition: formData.condition,
          purchase_date: formData.purchase_date || null,
          purchase_price: formData.purchase_price || null,
          purchase_source: formData.purchase_source || null,
          is_signed: formData.is_signed,
          is_limited_edition: formData.is_limited_edition,
          is_custom: formData.is_custom,
          notes: formData.notes || null,
          image_urls: imageUrls,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not add item')
      }

      clearDraft()
      showToast({ title: 'Item added to merch', type: 'success' })
      requestAchievementCheck('merch')
      onItemAdded()
      onOpenChange(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add item'
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const updateField = (field: string, value: string | boolean) => {
    updateDraft(draft => ({ ...draft, form: { ...draft.form, [field]: value } }))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent
        size="complex"
        busy={busy}
        onEscapeKeyDown={(event) => {
          if (showDropdownOpen) {
            event.preventDefault()
            showSearchRef.current?.focus()
            setShowDropdownOpen(false)
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Add merch item</DialogTitle>
          <DialogDescription>
            Add a new item to your merch.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <DialogBody>
            <DialogSection title="Item">
              <MerchArtistPicker
                inputRef={artistSearchRef}
                artistName={formData.artist_name}
                artistImage={selectedArtistImage}
                disabled={saving}
                onLinkingChange={setLinkingArtist}
                onSelectArtist={(name, artistId, imageUrl) => {
                  updateDraft(draft => ({ ...draft, form: { ...draft.form, artist_name: name }, artistId, artistImage: imageUrl }))
                }}
                onClear={() => {
                  updateDraft(draft => ({ ...draft, form: { ...draft.form, artist_name: '' }, artistId: null, artistImage: null }))
                }}
              />

              <Field label="Item name" required>
                <Input
                  ref={nameRef}
                  type="text"
                  value={formData.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  placeholder="e.g. Lost Lands 2024 Tour Tee"
                  required
                />
              </Field>

              <div className="dialog-grid-2">
                <Field label="Category" required>
                  <NativeSelect value={formData.category} onChange={(e) => updateField('category', e.target.value)}>
                    {MERCH_CATEGORIES.map(cat => (
                      <option key={cat.value} value={cat.value}>{cat.label}</option>
                    ))}
                  </NativeSelect>
                </Field>

                <Field label="Variant">
                  <Input
                    type="text"
                    value={formData.variant}
                    onChange={(e) => updateField('variant', e.target.value)}
                    placeholder="e.g. Large, Black, First Press"
                  />
                </Field>
              </div>
            </DialogSection>

            <DialogSection title="Purchase">
              <div className="dialog-grid-3">
                <Field label="Quantity">
                  <Input
                    type="number"
                    min="1"
                    max="999"
                    value={formData.quantity}
                    onChange={(e) => updateField('quantity', e.target.value)}
                  />
                </Field>

                <ConcealableField label="Price" concealedLabel="Price hidden">
                  <Input
                    ref={priceRef}
                    type="text"
                    inputMode="decimal"
                    value={formData.purchase_price}
                    onChange={(e) => updateField('purchase_price', e.target.value)}
                    placeholder="e.g. 35.00"
                  />
                </ConcealableField>

                <Field label="Purchase date">
                  <Input
                    type="date"
                    value={formData.purchase_date}
                    onChange={(e) => updateField('purchase_date', e.target.value)}
                  />
                </Field>
              </div>

              <Field label="Source">
                <NativeSelect value={formData.purchase_source} onChange={(e) => updateField('purchase_source', e.target.value)}>
                  <option value="">None</option>
                  {PURCHASE_SOURCES.map(src => (
                    <option key={src.value} value={src.value}>{src.label}</option>
                  ))}
                </NativeSelect>
              </Field>

              <MerchShowPicker
                inputRef={showSearchRef}
                shows={shows}
                selectedShowId={selectedShowId}
                fallbackTitle={prefillShowTitle}
                dropdownOpen={showDropdownOpen}
                onDropdownOpenChange={setShowDropdownOpen}
                disabled={busy}
                onSelectShow={(s) => {
                  updateDraft(draft => ({ ...draft, showId: s.id, form: {
                    ...draft.form,
                    purchase_date: s.date_time ? new Date(s.date_time).toISOString().split('T')[0] : draft.form.purchase_date,
                  } }))
                }}
                onClear={() => updateDraft(draft => ({ ...draft, showId: '' }))}
              />
            </DialogSection>

            <DialogSection title="Details">
              <div>
                <CheckboxField
                  label={<span className="inline-flex items-center gap-1.5"><Star aria-hidden="true" className="size-4 text-warning" />Signed</span>}
                  checked={formData.is_signed}
                  onChange={(e) => updateField('is_signed', e.target.checked)}
                />
                <CheckboxField
                  label={<span className="inline-flex items-center gap-1.5"><Sparkles aria-hidden="true" className="size-4 text-primary" />Limited edition</span>}
                  checked={formData.is_limited_edition}
                  onChange={(e) => updateField('is_limited_edition', e.target.checked)}
                />
                <CheckboxField
                  label={<span className="inline-flex items-center gap-1.5"><Palette aria-hidden="true" className="size-4 text-success" />Custom or fan-made</span>}
                  checked={formData.is_custom}
                  onChange={(e) => updateField('is_custom', e.target.checked)}
                />
              </div>

              <div className="grid gap-1.5">
                <span className="text-sm font-medium text-foreground">
                  Images {images.length > 0 && `(${images.length}/${MAX_IMAGES})`}
                </span>
                <div className="space-y-2">
                  {images.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {images.map(({ preview: src }, i) => (
                        <div key={src} className="relative h-20 w-20 overflow-hidden rounded-control border border-border">
                          <Image src={src} alt={`Preview ${i + 1}`} fill className="object-cover" sizes="80px" />
                          <button
                            type="button"
                            onClick={() => removeImage(i)}
                            className="absolute top-1 right-1 rounded-full bg-foreground/70 p-0.5 text-background before:absolute before:-inset-2 before:content-[''] hover:bg-foreground/90"
                            aria-label={`Remove image ${i + 1}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {images.length < MAX_IMAGES && (
                    <ActionButton type="button" className="w-full border-dashed" onClick={() => fileInputRef.current?.click()}>
                      <Upload aria-hidden="true" />
                      {images.length === 0 ? 'Add images' : 'Add more'}
                    </ActionButton>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={handleImageSelect}
                    className="hidden"
                  />
                </div>
              </div>

              <Field label="Notes">
                <Textarea
                  ref={notesRef}
                  value={formData.notes}
                  onChange={(e) => updateField('notes', e.target.value)}
                  placeholder="Any other details…"
                  rows={2}
                />
              </Field>
            </DialogSection>
          </DialogBody>

          <DialogFooter error={error}>
            {hasDraft && (
              <Button
                type="button"
                variant="ghost"
                className="merch-draft-discard sm:me-auto"
                disabled={busy}
                onClick={() => {
                  clearDraft()
                  onOpenChange(false)
                }}
              >
                Discard draft
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={linkingArtist}>
              {saving ? (uploadingImages ? 'Uploading images…' : 'Adding…') : 'Add item'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
