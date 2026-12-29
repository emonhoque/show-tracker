'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import {
  MerchFormFields, emptyMerchForm, merchFormChanged, merchFormProblem, merchRequestBody, uploadMerchImages,
  useGoingShows, useMerchFormRefs, type MerchFormValues,
} from '@/components/MerchFormFields'
import { requestAchievementCheck } from '@/lib/achievements/client'
import { failureText } from '@/lib/failure-text'
import { showDay } from '@/lib/show-calendar'
import type { MerchItem } from '@/lib/types'

interface EditMerchModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: MerchItem | null
  onItemUpdated: () => void
  onCloseAutoFocus?: (event: Event) => void
}

function formFromItem(item: MerchItem): MerchFormValues {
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

export function EditMerchModal({ open, onOpenChange, item, onItemUpdated, onCloseAutoFocus }: EditMerchModalProps) {
  const [formData, setFormData] = useState<MerchFormValues>(emptyMerchForm())
  const [initialForm, setInitialForm] = useState<MerchFormValues | null>(null)
  const [initialImageUrls, setInitialImageUrls] = useState<string[]>([])
  const [existingImageUrls, setExistingImageUrls] = useState<string[]>([])
  const [newImageFiles, setNewImageFiles] = useState<File[]>([])
  const [newImagePreviews, setNewImagePreviews] = useState<string[]>([])
  const [uploadingImages, setUploadingImages] = useState(false)
  const refs = useMerchFormRefs()
  const [saving, setSaving] = useState(false)
  const [linkingArtist, setLinkingArtist] = useState(false)
  const busy = saving || linkingArtist
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [selectedShowId, setSelectedShowId] = useState<string>('')
  const [showDropdownOpen, setShowDropdownOpen] = useState(false)
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(null)
  const [selectedArtistImage, setSelectedArtistImage] = useState<string | null>(null)
  const { showToast } = useToast()
  // The linked show stays selectable even when the member did not RSVP going to it.
  const linkedShow = useMemo(() => item?.show_id ? {
    id: item.show_id,
    title: item.show?.title || 'Linked show',
    date_time: item.show?.date_time || '',
    venue: item.show?.venue || '',
    show_artists: undefined,
  } : null, [item])
  const shows = useGoingShows(open, linkedShow)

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
    merchFormChanged(formData, initialForm!) ||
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

  const addImages = (files: File[]) => {
    setNewImageFiles(prev => [...prev, ...files])
    const newPreviews = files.map(f => URL.createObjectURL(f))
    setNewImagePreviews(prev => [...prev, ...newPreviews])
  }

  const removeExistingImage = (index: number) => {
    setExistingImageUrls(prev => prev.filter((_, i) => i !== index))
  }

  const removeNewImage = (index: number) => {
    URL.revokeObjectURL(newImagePreviews[index])
    setNewImageFiles(prev => prev.filter((_, i) => i !== index))
    setNewImagePreviews(prev => prev.filter((_, i) => i !== index))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!item) return
    setError('')

    const problem = merchFormProblem(formData, refs)
    if (problem) {
      setError(problem)
      return
    }

    setSaving(true)
    try {
      let newUploadedUrls: string[] = []
      if (newImageFiles.length > 0) {
        setUploadingImages(true)
        try {
          newUploadedUrls = await uploadMerchImages(newImageFiles)
        } finally {
          setUploadingImages(false)
        }
      }

      const allImageUrls = [...existingImageUrls, ...newUploadedUrls]

      const res = await fetch(`/api/merch/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merchRequestBody(formData, selectedArtistId, selectedShowId, allImageUrls)),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Could not update item')
      }

      newImagePreviews.forEach(url => URL.revokeObjectURL(url))

      showToast({ title: 'Item updated', type: 'success' })
      requestAchievementCheck('merch')
      onItemUpdated()
      onOpenChange(false)
    } catch (err) {
      const message = failureText(err, 'Could not update item')
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const updateField = (field: keyof MerchFormValues, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="complex"
          busy={busy}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (showDropdownOpen) {
              event.preventDefault()
              refs.showSearch.current?.focus()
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
            <MerchFormFields
              form={formData}
              onField={updateField}
              fieldRefs={refs}
              saving={saving}
              busy={busy}
              artistImage={selectedArtistImage}
              onLinkingChange={setLinkingArtist}
              onSelectArtist={(name, artistId, imageUrl) => {
                updateField('artist_name', name)
                setSelectedArtistId(artistId)
                setSelectedArtistImage(imageUrl)
              }}
              onClearArtist={() => {
                updateField('artist_name', '')
                setSelectedArtistId(null)
                setSelectedArtistImage(null)
              }}
              shows={shows}
              selectedShowId={selectedShowId}
              showFallbackTitle={item?.show?.title || 'Linked show'}
              showDropdownOpen={showDropdownOpen}
              onShowDropdownOpenChange={setShowDropdownOpen}
              onSelectShow={(s) => {
                setSelectedShowId(s.id)
                if (s.date_time && !formData.purchase_date) {
                  updateField('purchase_date', showDay(s.date_time, s.venue_time_zone))
                }
              }}
              onClearShow={() => setSelectedShowId('')}
              existingImages={existingImageUrls}
              addedImages={newImageFiles.map((file, i) => ({ file, preview: newImagePreviews[i] }))}
              onRemoveExisting={removeExistingImage}
              onRemoveAdded={removeNewImage}
              onPickImages={addImages}
              onImageProblem={setError}
            />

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
        unsaved={open && isDirty}
        onOpenChange={setDiscardOpen}
        subject="item"
        onDiscard={() => onOpenChange(false)}
      />
    </>
  )
}
