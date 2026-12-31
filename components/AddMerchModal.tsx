'use client'

import { useState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import {
  MerchFormFields, emptyMerchForm, merchFormChanged, merchFormProblem, merchRequestBody, uploadMerchImages,
  useGoingShows, useMerchFormRefs, type MerchAddedImage, type MerchFormValues,
} from '@/components/MerchFormFields'
import { requestAchievementCheck } from '@/lib/achievements/client'
import { failureText } from '@/lib/failure-text'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'
import { showDay } from '@/lib/show-calendar'
import { fetchNew } from '@/lib/create-once'

interface AddMerchModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onItemAdded: () => void
  prefillArtist?: string
  prefillArtistSpotifyId?: string
  prefillShowId?: string
  prefillShowTitle?: string
}

type MerchDraft = {
  form: MerchFormValues
  images: MerchAddedImage[]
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
  const refs = useMerchFormRefs()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const shows = useGoingShows(open)
  const [showDropdownOpen, setShowDropdownOpen] = useState(false)
  const [linkingArtist, setLinkingArtist] = useState(false)
  const busy = saving || linkingArtist
  const { showToast } = useToast()
  const contextKey = prefillShowId || 'merch'
  const initialForm = emptyMerchForm(prefillArtist, prefillShowId)
  const initialDraft: MerchDraft = { form: initialForm, images: [], showId: prefillShowId || '', artistId: null, artistImage: null }
  const { form: formData, images, showId: selectedShowId, artistId: selectedArtistId, artistImage: selectedArtistImage } = drafts[contextKey] ?? initialDraft
  const hasDraft = images.length > 0 || selectedShowId !== initialDraft.showId || merchFormChanged(formData, initialForm)
  useUnsavedWork(hasDraft)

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

  const addImages = (files: File[]) => {
    const added = files.map(file => {
      const preview = URL.createObjectURL(file)
      previewUrls.current.add(preview)
      return { file, preview }
    })
    updateDraft(draft => ({ ...draft, images: [...draft.images, ...added] }))
  }

  const removeImage = (index: number) => {
    const { preview } = images[index]
    URL.revokeObjectURL(preview)
    previewUrls.current.delete(preview)
    updateDraft(draft => ({ ...draft, images: draft.images.filter((_, i) => i !== index) }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')

    const problem = merchFormProblem(formData, refs)
    if (problem) {
      setError(problem)
      return
    }

    setSaving(true)
    try {
      let imageUrls: string[] = []
      if (images.length > 0) {
        setUploadingImages(true)
        try {
          imageUrls = await uploadMerchImages(images.map(({ file }) => file))
        } finally {
          setUploadingImages(false)
        }
      }

      const res = await fetchNew('/api/merch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merchRequestBody(formData, selectedArtistId, selectedShowId, imageUrls)),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Could not add item')
      }

      clearDraft()
      showToast({ title: 'Item added to merch', type: 'success' })
      requestAchievementCheck('merch')
      onItemAdded()
      onOpenChange(false)
    } catch (err) {
      const message = failureText(err, 'Could not add item')
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const updateField = (field: keyof MerchFormValues, value: string | boolean) => {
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
            refs.showSearch.current?.focus()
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
          <MerchFormFields
            form={formData}
            onField={updateField}
            fieldRefs={refs}
            saving={saving}
            busy={busy}
            artistImage={selectedArtistImage}
            onLinkingChange={setLinkingArtist}
            onSelectArtist={(name, artistId, imageUrl) => {
              updateDraft(draft => ({ ...draft, form: { ...draft.form, artist_name: name }, artistId, artistImage: imageUrl }))
            }}
            onClearArtist={() => {
              updateDraft(draft => ({ ...draft, form: { ...draft.form, artist_name: '' }, artistId: null, artistImage: null }))
            }}
            shows={shows}
            selectedShowId={selectedShowId}
            showFallbackTitle={prefillShowTitle}
            showDropdownOpen={showDropdownOpen}
            onShowDropdownOpenChange={setShowDropdownOpen}
            onSelectShow={(s) => {
              updateDraft(draft => ({ ...draft, showId: s.id, form: {
                ...draft.form,
                purchase_date: s.date_time ? showDay(s.date_time, s.venue_time_zone) : draft.form.purchase_date,
              } }))
            }}
            onClearShow={() => updateDraft(draft => ({ ...draft, showId: '' }))}
            addedImages={images}
            onRemoveAdded={removeImage}
            onPickImages={addImages}
            onImageProblem={setError}
          />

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
