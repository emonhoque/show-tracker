'use client'

import { useState } from 'react'
import {
  validateTitle,
  validateVenue,
  validateCity,
  validateUrl,
  validateNotes,
  validateDate,
  validateTime
} from '@/lib/validation'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { failureText } from '@/lib/failure-text'
import type { SeriesRef, Show, ShowArtist } from '@/lib/types'
import { ShowFormFields, usePosterPicker, useShowFormRefs, type ShowFormValues, type ShowTextField } from '@/components/ShowFormFields'
import { SimilarShowsNotice } from '@/components/SimilarShowsNotice'
import { uploadImage } from '@/lib/image-upload-client'
import { emptyPresaleDraft, presaleDraftEntered, presaleDraftError, savePresaleDraft } from '@/components/PresaleFields'
import { useToast } from '@/components/ui/toast'
import { DEMO_UI } from '@/lib/demo/presentation'

interface AddShowModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the show as it was saved, where the answer held it. */
  onShowAdded: (created: Show | null) => void
  /**
   * "Add date" from a series: starts from this show's details (never its date or time, which stay blank) and puts
   * the new show in `seriesId`. The caller remounts the modal (a new `key`) each time it opens with a different start.
   */
  startFrom?: Show | null
  seriesId?: string
  /** The caller drops the form when it closes, so closing with something typed asks first. Elsewhere the text waits for the next opening. */
  asksBeforeClosing?: boolean
}

export function AddShowModal({ open, onOpenChange, onShowAdded, startFrom, seriesId, asksBeforeClosing = false }: AddShowModalProps) {
  const [initial] = useState<ShowFormValues>({
    title: startFrom?.title ?? '',
    date_local: '',
    time_local: '',
    city: startFrom?.city ?? 'Boston',
    venue: startFrom?.venue ?? '',
    venue_id: startFrom?.venue_id ?? null,
    ticket_url: startFrom?.ticket_url ?? '',
    ticket_provider: startFrom?.ticket_provider ?? '',
    poster_url: startFrom?.poster_url ?? '',
    notes: startFrom?.notes ?? '',
    series_id: seriesId ?? ''
  })
  const [formData, setFormData] = useState(initial)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [createdSeries, setCreatedSeries] = useState<SeriesRef | null>(null)
  const [showArtists, setShowArtists] = useState<ShowArtist[]>(startFrom?.show_artists ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const poster = usePosterPicker(startFrom?.poster_url ?? null, setError)
  const refs = useShowFormRefs()
  const { showToast } = useToast()
  // The optional Presale section: added to the new show once it is saved, only when something was typed.
  const [presale, setPresale] = useState(emptyPresaleDraft)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || uploading) return
    setError('')

    // Validate and sanitize all inputs
    const titleValidation = validateTitle(formData.title)
    if (!titleValidation.isValid) {
      setError(titleValidation.error!)
      refs.title.current?.focus()
      return
    }

    const venueValidation = validateVenue(formData.venue)
    if (!venueValidation.isValid) {
      setError(venueValidation.error!)
      refs.venue.current?.focus()
      return
    }

    const cityValidation = validateCity(formData.city)
    if (!cityValidation.isValid) {
      setError(cityValidation.error!)
      refs.city.current?.focus()
      return
    }

    const dateValidation = validateDate(formData.date_local)
    if (!dateValidation.isValid) {
      setError(dateValidation.error!)
      refs.date.current?.focus()
      return
    }

    const timeValidation = validateTime(formData.time_local)
    if (!timeValidation.isValid) {
      setError(timeValidation.error!)
      refs.time.current?.focus()
      return
    }

    const urlValidation = validateUrl(formData.ticket_url)
    if (!urlValidation.isValid) {
      setError(urlValidation.error!)
      refs.ticketUrl.current?.focus()
      return
    }

    const notesValidation = validateNotes(formData.notes)
    if (!notesValidation.isValid) {
      setError(notesValidation.error!)
      refs.notes.current?.focus()
      return
    }

    // A presale that was typed is checked now, so a problem with it never leaves a saved show behind.
    const presaleEntered = !DEMO_UI && presaleDraftEntered(presale)
    if (presaleEntered) {
      const presaleProblem = presaleDraftError(presale)
      if (presaleProblem) {
        setError(presaleProblem)
        return
      }
    }

    setSaving(true)
    try {
      // Upload poster if file is selected
      let posterUrl = formData.poster_url
      if (poster.file) {
        setUploading(true)
        try {
          posterUrl = await uploadImage('poster', poster.file)
        } finally {
          setUploading(false)
        }
      }

      const response = await fetch('/api/shows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, poster_url: posterUrl, show_artists: showArtists })
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Could not create show')
      }

      // The presale needs the new show's id. If it is refused (for example a start less than 30 minutes away) the show stays
      // saved, and the member is told where to add the presale instead.
      const created = await response.json().catch(() => null) as Show | null
      if (presaleEntered) {
        try {
          if (!created?.id) throw new Error('The new show could not be found.')
          await savePresaleDraft(created.id, presale)
        } catch (presaleError) {
          showToast({
            title: 'Show added, presale not saved',
            description: `${failureText(presaleError, 'Could not save the presale.')} Add it from the show page.`,
            type: 'error', duration: 8000,
          })
        }
      }

      // Reset form and close modal
      setFormData({
        title: '',
        date_local: '',
        time_local: '',
        city: 'Boston',
        venue: '',
        venue_id: null,
        ticket_url: '',
        ticket_provider: '',
        poster_url: '',
        notes: '',
        series_id: seriesId ?? ''
      })
      setShowArtists([])
      setPresale(emptyPresaleDraft())
      poster.remove()
      onOpenChange(false)
      onShowAdded(created?.id ? created : null)
    } catch (error) {
      console.error('Error creating show:', error)
      const message = failureText(error, 'Could not create show')
      // A series made from this form already exists even though the show did not save: say so, and keep it selected.
      setError(createdSeries && createdSeries.id === formData.series_id
        ? `${message} The group “${createdSeries.name}” was created and is still selected, so saving again adds this show to it.`
        : message)
    } finally {
      setSaving(false)
    }
  }

  const handleChange = (field: ShowTextField, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const typed = (Object.keys(initial) as (keyof ShowFormValues)[]).some((field) => formData[field] !== initial[field]) ||
    JSON.stringify(showArtists) !== JSON.stringify(startFrom?.show_artists ?? []) || presaleDraftEntered(presale) || poster.file !== null
  const requestClose = () => {
    if (saving || uploading) return
    if (asksBeforeClosing && typed) setDiscardOpen(true)
    else onOpenChange(false)
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
      <DialogContent size="complex" busy={saving || uploading}>
        <DialogHeader>
          <DialogTitle>Add show</DialogTitle>
          <DialogDescription>
            Create a new show. All fields marked with * are required.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <ShowFormFields
            form={formData}
            onChange={handleChange}
            onVenueChange={(next) => setFormData((prev) => ({ ...prev, ...next }))}
            fieldRefs={refs}
            disabled={saving}
            titlePlaceholder="Artist: Tour Name (Recommended)"
            savedTitle={initial.title}
            onSeriesCreated={setCreatedSeries}
            detailsNotice={
              <SimilarShowsNotice
                date={formData.date_local}
                title={formData.title}
                time={formData.time_local}
                venue={formData.venue}
                city={formData.city}
                venueId={formData.venue_id}
                showArtists={showArtists}
              />
            }
            showArtists={showArtists}
            onArtistsChange={setShowArtists}
            presale={DEMO_UI ? undefined : { draft: presale, onChange: setPresale }}
            poster={poster}
            posterId="poster-upload"
            onRemovePoster={() => {
              poster.remove()
              setFormData(prev => ({ ...prev, poster_url: '' }))
            }}
          />

          <DialogFooter error={error}>
            <Button
              type="button"
              variant="outline"
              onClick={requestClose}
              disabled={saving || uploading}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving || uploading}>
              {uploading ? 'Uploading…' : saving ? 'Saving…' : 'Add show'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="show" onDiscard={() => onOpenChange(false)} />
    </>
  )
}
