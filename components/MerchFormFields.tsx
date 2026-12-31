'use client'

// The merchandise form shared by Add Merch and Edit Merch (DR-374): the fields, their validation, the images block,
// the request body and the "going" show list. Each dialog keeps its own draft or prefill state, its unsaved-changes
// guard and its own create or save call.
import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react'
import Image from 'next/image'
import { Palette, Sparkles, Star, Upload, X } from 'lucide-react'
import { ConcealableField } from '@/components/FinancialPrivacy'
import { MerchArtistPicker, MerchShowPicker, type MerchShowOption } from '@/components/MerchPickers'
import { ActionButton } from '@/components/ui/button'
import { DialogBody, DialogSection } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { IMAGE_ACCEPT } from '@/lib/image-limits'
import { checkPickedImage, uploadImage } from '@/lib/image-upload-client'
import { MERCH_CATEGORIES, PURCHASE_SOURCES, parsePriceToMinor } from '@/lib/merch'
import type { Show } from '@/lib/types'
import { validateArtistName, validateMerchName, validateMerchNotes } from '@/lib/validation'
import './merch.css'

export const MAX_MERCH_IMAGES = 5

export interface MerchFormValues {
  name: string
  artist_name: string
  category: string
  variant: string
  quantity: string
  condition: string
  purchase_date: string
  purchase_price: string
  purchase_source: string
  notes: string
  is_signed: boolean
  is_limited_edition: boolean
  is_custom: boolean
}

export function emptyMerchForm(prefillArtist?: string, prefillShowId?: string): MerchFormValues {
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

export function merchFormChanged(form: MerchFormValues, initial: MerchFormValues): boolean {
  return (Object.keys(initial) as (keyof MerchFormValues)[]).some(key => form[key] !== initial[key])
}

export interface MerchFormRefs {
  name: RefObject<HTMLInputElement | null>
  artistSearch: RefObject<HTMLInputElement | null>
  showSearch: RefObject<HTMLInputElement | null>
  price: RefObject<HTMLInputElement | null>
  notes: RefObject<HTMLTextAreaElement | null>
}

export function useMerchFormRefs(): MerchFormRefs {
  return {
    name: useRef<HTMLInputElement>(null),
    artistSearch: useRef<HTMLInputElement>(null),
    showSearch: useRef<HTMLInputElement>(null),
    price: useRef<HTMLInputElement>(null),
    notes: useRef<HTMLTextAreaElement>(null),
  }
}

/** The first problem with the form, moving focus to its field; null when it can be saved. */
export function merchFormProblem(form: MerchFormValues, refs: MerchFormRefs): string | null {
  const name = validateMerchName(form.name)
  if (!name.isValid) {
    refs.name.current?.focus()
    return name.error!
  }
  const artist = validateArtistName(form.artist_name)
  if (!artist.isValid) {
    refs.artistSearch.current?.focus()
    return artist.error!
  }
  const notes = validateMerchNotes(form.notes)
  if (!notes.isValid) {
    refs.notes.current?.focus()
    return notes.error!
  }
  if (form.purchase_price && parsePriceToMinor(form.purchase_price) === null) {
    refs.price.current?.focus()
    return 'Enter a valid price.'
  }
  return null
}

/** The body both the create and the save call send. */
export function merchRequestBody(form: MerchFormValues, artistId: string | null, showId: string, imageUrls: string[]) {
  return {
    name: form.name,
    artist_name: form.artist_name,
    artist_id: artistId || null,
    show_id: showId || null,
    category: form.category,
    variant: form.variant || null,
    quantity: form.quantity,
    condition: form.condition,
    purchase_date: form.purchase_date || null,
    purchase_price: form.purchase_price || null,
    purchase_source: form.purchase_source || null,
    is_signed: form.is_signed,
    is_limited_edition: form.is_limited_edition,
    is_custom: form.is_custom,
    notes: form.notes || null,
    image_urls: imageUrls,
  }
}

/** One at a time: each image is resized in the browser first, so processing never runs in parallel. */
export async function uploadMerchImages(files: File[]): Promise<string[]> {
  const urls: string[] = []
  for (const file of files) urls.push(await uploadImage('merch', file))
  return urls
}

/**
 * Shows the signed-in member has RSVP'd "going" to (identity comes from the session via Show.myStatus, never from
 * localStorage), plus the show an item is already linked to even when the member did not RSVP.
 */
export function useGoingShows(open: boolean, linked?: MerchShowOption | null): MerchShowOption[] {
  const [shows, setShows] = useState<MerchShowOption[]>([])
  useEffect(() => {
    if (!open) return
    const fetchShows = async () => {
      try {
        const res = await fetch('/api/shows/past?limit=100')
        if (res.ok) {
          const data = await res.json()
          const pastShows = (data.shows || []) as Show[]
          const going: MerchShowOption[] = pastShows
            .filter(s => s.myStatus === 'going')
            .map(s => ({ id: s.id, title: s.title, date_time: s.date_time, venue: s.venue, show_artists: s.show_artists }))
          if (linked && !going.find(s => s.id === linked.id)) going.push(linked)
          setShows(going)
        }
      } catch {
        // Non-critical
      }
    }
    fetchShows()
  }, [open, linked])
  return shows
}

export interface MerchAddedImage { file: File; preview: string }

interface MerchFormFieldsProps {
  form: MerchFormValues
  onField: (field: keyof MerchFormValues, value: string | boolean) => void
  fieldRefs: MerchFormRefs
  /** True while saving: locks the artist picker. `busy` (saving or linking an artist) locks the show picker. */
  saving: boolean
  busy: boolean
  artistImage: string | null
  onLinkingChange: (linking: boolean) => void
  onSelectArtist: (name: string, artistId: string | null, imageUrl: string | null) => void
  onClearArtist: () => void
  shows: MerchShowOption[]
  selectedShowId: string
  showFallbackTitle?: string
  showDropdownOpen: boolean
  onShowDropdownOpenChange: (open: boolean) => void
  onSelectShow: (show: MerchShowOption) => void
  onClearShow: () => void
  /** Images already saved with the item. Omitted by a dialog that has none (Add), which also words its previews accordingly. */
  existingImages?: string[]
  addedImages: MerchAddedImage[]
  onRemoveExisting?: (index: number) => void
  onRemoveAdded: (index: number) => void
  /** Called with the files that passed the picker's checks. */
  onPickImages: (files: File[]) => void
  onImageProblem: (message: string) => void
}

/** 36px to press (44px on coarse pointers), in the corner of the thumbnail, around a small disc. */
const removeButtonClass = 'focus-inset pointer-coarse:after:absolute pointer-coarse:after:-inset-1 pointer-coarse:after:content-[\'\'] absolute top-0 right-0 grid size-9 cursor-pointer place-items-center rounded-control text-background [&>svg]:box-content [&>svg]:rounded-full [&>svg]:bg-foreground/70 [&>svg]:p-1 hover:[&>svg]:bg-foreground/90'
const thumbClass = 'relative h-20 w-20 overflow-hidden rounded-control border border-border'

export function MerchFormFields({
  form, onField, fieldRefs, saving, busy,
  artistImage, onLinkingChange, onSelectArtist, onClearArtist,
  shows, selectedShowId, showFallbackTitle, showDropdownOpen, onShowDropdownOpenChange, onSelectShow, onClearShow,
  existingImages, addedImages, onRemoveExisting, onRemoveAdded, onPickImages, onImageProblem,
}: MerchFormFieldsProps) {
  const { name: nameRef, artistSearch: artistSearchRef, showSearch: showSearchRef, price: priceRef, notes: notesRef } = fieldRefs
  const fileInputRef = useRef<HTMLInputElement>(null)
  const existing = existingImages ?? []
  const totalImages = existing.length + addedImages.length

  const handleImageSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    const remaining = MAX_MERCH_IMAGES - totalImages
    if (remaining <= 0) return
    const valid: File[] = []
    for (const file of files.slice(0, remaining)) {
      const problem = checkPickedImage(file)
      if (problem) onImageProblem(problem)
      else valid.push(file)
    }
    if (valid.length > 0) onPickImages(valid)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <DialogBody className="merch-form-body">
      <DialogSection title="Item">
        <MerchArtistPicker
          inputRef={artistSearchRef}
          artistName={form.artist_name}
          artistImage={artistImage}
          disabled={saving}
          onLinkingChange={onLinkingChange}
          onSelectArtist={onSelectArtist}
          onClear={onClearArtist}
        />

        <Field label="Item name" required>
          <Input
            ref={nameRef}
            type="text"
            value={form.name}
            onChange={(e) => onField('name', e.target.value)}
            placeholder="e.g. Moonwake 2027 Tour Tee"
            required
          />
        </Field>

        <div className="dialog-grid-2">
          <Field label="Category" required>
            <NativeSelect value={form.category} onChange={(e) => onField('category', e.target.value)}>
              {MERCH_CATEGORIES.map(cat => (
                <option key={cat.value} value={cat.value}>{cat.label}</option>
              ))}
            </NativeSelect>
          </Field>

          <Field label="Variant">
            <Input
              type="text"
              value={form.variant}
              onChange={(e) => onField('variant', e.target.value)}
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
              value={form.quantity}
              onChange={(e) => onField('quantity', e.target.value)}
            />
          </Field>

          <ConcealableField label="Price" concealedLabel="Price hidden">
            <Input
              ref={priceRef}
              type="text"
              inputMode="decimal"
              value={form.purchase_price}
              onChange={(e) => onField('purchase_price', e.target.value)}
              placeholder="e.g. 35.00"
            />
          </ConcealableField>

          <Field label="Purchase date">
            <Input
              type="date"
              value={form.purchase_date}
              onChange={(e) => onField('purchase_date', e.target.value)}
            />
          </Field>
        </div>

        <Field label="Source">
          <NativeSelect value={form.purchase_source} onChange={(e) => onField('purchase_source', e.target.value)}>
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
          fallbackTitle={showFallbackTitle}
          dropdownOpen={showDropdownOpen}
          onDropdownOpenChange={onShowDropdownOpenChange}
          disabled={busy}
          onSelectShow={onSelectShow}
          onClear={onClearShow}
        />
      </DialogSection>

      <DialogSection title="Details">
        <div>
          <CheckboxField
            label={<span className="inline-flex items-center gap-1.5"><Star aria-hidden="true" className="size-4 text-warning" />Signed</span>}
            checked={form.is_signed}
            onChange={(e) => onField('is_signed', e.target.checked)}
          />
          <CheckboxField
            label={<span className="inline-flex items-center gap-1.5"><Sparkles aria-hidden="true" className="size-4 text-primary" />Limited edition</span>}
            checked={form.is_limited_edition}
            onChange={(e) => onField('is_limited_edition', e.target.checked)}
          />
          <CheckboxField
            label={<span className="inline-flex items-center gap-1.5"><Palette aria-hidden="true" className="size-4 text-success" />Custom or fan-made</span>}
            checked={form.is_custom}
            onChange={(e) => onField('is_custom', e.target.checked)}
          />
        </div>

        <div className="grid gap-1.5">
          <span className="text-sm font-medium text-foreground">
            Images {totalImages > 0 && `(${totalImages}/${MAX_MERCH_IMAGES})`}
          </span>
          <div className="space-y-2">
            {totalImages > 0 && (
              <div className="flex flex-wrap gap-2">
                {existing.map((src, i) => (
                  <div key={`existing-${i}`} className={thumbClass}>
                    <Image src={src} alt={`Image ${i + 1}`} fill className="object-cover" sizes="80px" />
                    <button type="button" onClick={() => onRemoveExisting?.(i)} className={removeButtonClass} aria-label={`Remove image ${i + 1}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {addedImages.map(({ preview }, i) => (
                  <div key={preview} className={thumbClass}>
                    <Image src={preview} alt={existingImages ? `New ${i + 1}` : `Preview ${i + 1}`} fill className="object-cover" sizes="80px" />
                    <button type="button" onClick={() => onRemoveAdded(i)} className={removeButtonClass} aria-label={existingImages ? `Remove new image ${i + 1}` : `Remove image ${i + 1}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {totalImages < MAX_MERCH_IMAGES && (
              <ActionButton type="button" className="w-full border-dashed" onClick={() => fileInputRef.current?.click()}>
                <Upload aria-hidden="true" />
                {totalImages === 0 ? 'Add images' : 'Add more'}
              </ActionButton>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              onChange={handleImageSelect}
              className="hidden"
            />
          </div>
        </div>

        <Field label="Notes">
          <Textarea
            ref={notesRef}
            value={form.notes}
            onChange={(e) => onField('notes', e.target.value)}
            placeholder="Any other details…"
            rows={2}
          />
        </Field>
      </DialogSection>
    </DialogBody>
  )
}
