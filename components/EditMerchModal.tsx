'use client'

import { useState, useEffect, useRef } from 'react'
import Image from 'next/image'
import { ActionButton, Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { CheckboxField, Field } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'
import { MerchArtistPicker, MerchShowPicker, type MerchShowOption } from '@/components/MerchPickers'
import { requestAchievementCheck } from '@/lib/achievements/client'
import { ConcealableField } from '@/components/FinancialPrivacy'
import {
  validateMerchName,
  validateArtistName,
  validateMerchNotes,
} from '@/lib/validation'
import { MERCH_CATEGORIES, PURCHASE_SOURCES, parsePriceToMinor } from '@/lib/merch'
import { MerchItem, Show } from '@/lib/types'
import './merch.css'
import { X, Upload, Star, Sparkles, Palette } from 'lucide-react'

const MAX_IMAGES = 5
const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

interface EditMerchModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: MerchItem | null
  onItemUpdated: () => void
}

function formFromItem(item: MerchItem) {
  return {
    name: item.name,
    artist_name: item.artist_name,
    category: item.category,
    variant: item.variant || '',
    quantity: String(item.quantity),
    condition: item.condition,
    purchase_date: item.purchase_date || '',
    purchase_price: item.purchase_price_minor ? String(item.purchase_price_minor / 100) : '',
    purchase_source: item.purchase_source || '',
    notes: item.notes || '',
    is_signed: item.is_signed,
    is_limited_edition: item.is_limited_edition,
    is_custom: item.is_custom,
  }
}

export function EditMerchModal({ open, onOpenChange, item, onItemUpdated }: EditMerchModalProps) {
  const [formData, setFormData] = useState({
    name: '',
    artist_name: '',
    category: 'shirt',
    variant: '',
    quantity: '1',
    condition: 'new',
    purchase_date: '',
    purchase_price: '',
    purchase_source: '',
    notes: '',
    is_signed: false,
    is_limited_edition: false,
    is_custom: false,
  })
  const [initialForm, setInitialForm] = useState<ReturnType<typeof formFromItem> | null>(null)
  const [initialImageUrls, setInitialImageUrls] = useState<string[]>([])
  const [existingImageUrls, setExistingImageUrls] = useState<string[]>([])
  const [newImageFiles, setNewImageFiles] = useState<File[]>([])
  const [newImagePreviews, setNewImagePreviews] = useState<string[]>([])
  const [uploadingImages, setUploadingImages] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const artistSearchRef = useRef<HTMLInputElement>(null)
  const showSearchRef = useRef<HTMLInputElement>(null)
  const priceRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const [saving, setSaving] = useState(false)
  const [linkingArtist, setLinkingArtist] = useState(false)
  const busy = saving || linkingArtist
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [shows, setShows] = useState<MerchShowOption[]>([])
  const [selectedShowId, setSelectedShowId] = useState<string>('')
  const [showDropdownOpen, setShowDropdownOpen] = useState(false)
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(null)
  const [selectedArtistImage, setSelectedArtistImage] = useState<string | null>(null)
  const { showToast } = useToast()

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
          const filtered: MerchShowOption[] = pastShows
            .filter(s => s.myStatus === 'going')
            .map(s => ({ id: s.id, title: s.title, date_time: s.date_time, venue: s.venue, show_artists: s.show_artists }))
          // Ensure the currently linked show is in the list even if user didn't RSVP
          if (item?.show_id && !filtered.find(s => s.id === item.show_id)) {
            filtered.push({
              id: item.show_id,
              title: item.show?.title || 'Linked show',
              date_time: item.show?.date_time || '',
              venue: item.show?.venue || '',
              show_artists: undefined,
            })
          }
          setShows(filtered)
        }
      } catch {
        // Non-critical
      }
    }
    fetchShows()
  }, [open, item])

  // Populate form from item. Adjusted during render (not in an effect) per
  // the React docs' "reset state when a prop changes" pattern.
  const [lastItem, setLastItem] = useState<MerchItem | null>(null)
  const [lastOpen, setLastOpen] = useState(open)
  if (item !== lastItem || open !== lastOpen) {
    setLastItem(item)
    setLastOpen(open)
    if (item && open) {
      const initial = formFromItem(item)
      const urls = item.images ? item.images.map(img => img.image_url) : []
      setFormData(initial)
      setInitialForm(initial)
      setInitialImageUrls(urls)
      setExistingImageUrls(urls)
      setNewImageFiles([])
      setNewImagePreviews([])
      setSelectedShowId(item.show_id || '')
      setShowDropdownOpen(false)
      setSelectedArtistId(item.artist_id || null)
      setSelectedArtistImage(item.artist?.image_url || null)
      setError('')
      setDiscardOpen(false)
    }
  }

  const isDirty = Boolean(item && initialForm) && (
    formData.name !== initialForm!.name ||
    formData.artist_name !== initialForm!.artist_name ||
    formData.category !== initialForm!.category ||
    formData.variant !== initialForm!.variant ||
    formData.quantity !== initialForm!.quantity ||
    formData.condition !== initialForm!.condition ||
    formData.purchase_date !== initialForm!.purchase_date ||
    formData.purchase_price !== initialForm!.purchase_price ||
    formData.purchase_source !== initialForm!.purchase_source ||
    formData.notes !== initialForm!.notes ||
    formData.is_signed !== initialForm!.is_signed ||
    formData.is_limited_edition !== initialForm!.is_limited_edition ||
    formData.is_custom !== initialForm!.is_custom ||
    (selectedArtistId || null) !== (item!.artist_id || null) ||
    selectedShowId !== (item!.show_id || '') ||
    newImageFiles.length > 0 ||
    JSON.stringify(existingImageUrls) !== JSON.stringify(initialImageUrls)
  )

  const requestClose = () => {
    if (busy) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const totalImages = existingImageUrls.length + newImageFiles.length

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    const remaining = MAX_IMAGES - totalImages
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
      setNewImageFiles(prev => [...prev, ...validFiles])
      const newPreviews = validFiles.map(f => URL.createObjectURL(f))
      setNewImagePreviews(prev => [...prev, ...newPreviews])
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeExistingImage = (index: number) => {
    setExistingImageUrls(prev => prev.filter((_, i) => i !== index))
  }

  const removeNewImage = (index: number) => {
    URL.revokeObjectURL(newImagePreviews[index])
    setNewImageFiles(prev => prev.filter((_, i) => i !== index))
    setNewImagePreviews(prev => prev.filter((_, i) => i !== index))
  }

  const uploadNewImages = async (): Promise<string[]> => {
    const urls: string[] = []
    for (const file of newImageFiles) {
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
    if (!item) return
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
      let newUploadedUrls: string[] = []
      if (newImageFiles.length > 0) {
        setUploadingImages(true)
        try {
          newUploadedUrls = await uploadNewImages()
        } finally {
          setUploadingImages(false)
        }
      }

      const allImageUrls = [...existingImageUrls, ...newUploadedUrls]

      const res = await fetch(`/api/merch/${item.id}`, {
        method: 'PUT',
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
          image_urls: allImageUrls,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Could not update item')
      }

      newImagePreviews.forEach(url => URL.revokeObjectURL(url))

      showToast({ title: 'Item updated', type: 'success' })
      requestAchievementCheck('merch')
      onItemUpdated()
      onOpenChange(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update item'
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const updateField = (field: string, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="complex"
          busy={busy}
          onEscapeKeyDown={(event) => {
            if (showDropdownOpen) {
              event.preventDefault()
              showSearchRef.current?.focus()
              setShowDropdownOpen(false)
              return
            }
            if (isDirty) {
              event.preventDefault()
              setDiscardOpen(true)
            }
          }}
          onInteractOutside={(event) => {
            if (isDirty) {
              event.preventDefault()
              setDiscardOpen(true)
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit merch item</DialogTitle>
            <DialogDescription>Update the details of this item.</DialogDescription>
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
                    updateField('artist_name', name)
                    setSelectedArtistId(artistId)
                    setSelectedArtistImage(imageUrl)
                  }}
                  onClear={() => {
                    updateField('artist_name', '')
                    setSelectedArtistId(null)
                    setSelectedArtistImage(null)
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
                  fallbackTitle={item?.show?.title || 'Linked show'}
                  dropdownOpen={showDropdownOpen}
                  onDropdownOpenChange={setShowDropdownOpen}
                  disabled={busy}
                  onSelectShow={(s) => {
                    setSelectedShowId(s.id)
                    if (s.date_time && !formData.purchase_date) {
                      updateField('purchase_date', new Date(s.date_time).toISOString().split('T')[0])
                    }
                  }}
                  onClear={() => setSelectedShowId('')}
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
                    Images {totalImages > 0 && `(${totalImages}/${MAX_IMAGES})`}
                  </span>
                  <div className="space-y-2">
                    {(existingImageUrls.length > 0 || newImagePreviews.length > 0) && (
                      <div className="flex flex-wrap gap-2">
                        {existingImageUrls.map((src, i) => (
                          <div key={`existing-${i}`} className="relative h-20 w-20 overflow-hidden rounded-control border border-border">
                            <Image src={src} alt={`Image ${i + 1}`} fill className="object-cover" sizes="80px" />
                            <button
                              type="button"
                              onClick={() => removeExistingImage(i)}
                              className="absolute top-1 right-1 rounded-full bg-foreground/70 p-0.5 text-background before:absolute before:-inset-2 before:content-[''] hover:bg-foreground/90"
                              aria-label={`Remove image ${i + 1}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                        {newImagePreviews.map((src, i) => (
                          <div key={`new-${i}`} className="relative h-20 w-20 overflow-hidden rounded-control border border-border">
                            <Image src={src} alt={`New ${i + 1}`} fill className="object-cover" sizes="80px" />
                            <button
                              type="button"
                              onClick={() => removeNewImage(i)}
                              className="absolute top-1 right-1 rounded-full bg-foreground/70 p-0.5 text-background before:absolute before:-inset-2 before:content-[''] hover:bg-foreground/90"
                              aria-label={`Remove new image ${i + 1}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {totalImages < MAX_IMAGES && (
                      <ActionButton type="button" className="w-full border-dashed" onClick={() => fileInputRef.current?.click()}>
                        <Upload aria-hidden="true" />
                        {totalImages === 0 ? 'Add images' : 'Add more'}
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
              <Button
                type="button"
                variant="outline"
                onClick={requestClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving} disabled={linkingArtist}>
                {saving ? (uploadingImages ? 'Uploading images…' : 'Saving…') : 'Save changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        subject="item"
        onDiscard={() => onOpenChange(false)}
      />
    </>
  )
}
