'use client'

import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { failureText } from '@/lib/failure-text'
import { SeriesRef, Show, ShowArtist } from '@/lib/types'
import { formatInTimeZone } from 'date-fns-tz'
import { ShowFormFields, usePosterPicker, useShowFormRefs, type ShowFormValues, type ShowTextField } from '@/components/ShowFormFields'
import { uploadImage } from '@/lib/image-upload-client'
import { needsSameActAnswer } from '@/lib/entities'
import { withoutSeconds } from '@/lib/show-start-times'
import { emptyPresaleDraft, presaleDraftEntered, presaleDraftError, savePresaleDraft } from '@/components/PresaleFields'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { DEMO_UI } from '@/lib/demo/presentation'

interface EditShowModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Null while the show is read: the dialog is open and says so. */
  show: Show | null
  onShowUpdated: () => void
  isPast?: boolean
}

/** Edit adds the photos invite a past show carries to the fields both dialogs share. */
type EditShowValues = ShowFormValues & { google_photos_url: string }

export function EditShowModal({ open, onOpenChange, show, onShowUpdated, isPast = false }: EditShowModalProps) {
  const [formData, setFormData] = useState<EditShowValues>({
    title: '',
    date_local: '',
    time_local: '',
    city: 'Boston',
    venue: '',
    venue_id: null,
    ticket_url: '',
    ticket_provider: '',
    google_photos_url: '',
    poster_url: '',
    notes: '',
    series_id: ''
  })
  const [createdSeries, setCreatedSeries] = useState<SeriesRef | null>(null)
  const [showArtists, setShowArtists] = useState<ShowArtist[]>([])
  /** The stored lineup this edit started from, and its revision. The lineup is sent only when it differs. */
  const [stored, setStored] = useState<{ artists: ShowArtist[]; revision: number | null }>({ artists: [], revision: null })
  const [lineupConflict, setLineupConflict] = useState(false)
  const [detailsConflict, setDetailsConflict] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const poster = usePosterPicker(null, setError)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [initialForm, setInitialForm] = useState<EditShowValues | null>(null)
  const refs = useShowFormRefs()
  const { showToast } = useToast()
  // The optional Presale section adds a new presale to this show; those already on it are changed on the show page. Not offered
  // for a past show, or in the public demo where no reminder is ever delivered.
  const [presale, setPresale] = useState(emptyPresaleDraft)
  const canAddPresale = !isPast && !DEMO_UI

  // Populate form when show changes. Adjusted during render (not in an
  // effect) per the React docs' "reset state when a prop changes" pattern.
  const [lastShow, setLastShow] = useState<Show | null>(null)
  if (show && show !== lastShow) {
    setLastShow(show)
    // The date is the venue's own local day when it has a zone (FT-0321), so saving without a change never moves the show
    const bostonDate = formatInTimeZone(show.date_time, isCalendarTimeZone(show.venue_time_zone) ? show.venue_time_zone : SHOW_TIME_ZONE, 'yyyy-MM-dd')

    const initial = {
      title: show.title,
      date_local: bostonDate,
      time_local: withoutSeconds(show.time_local), // The stored clock itself, never rounded
      city: show.city,
      venue: show.venue,
      venue_id: show.venue_id ?? null,
      ticket_url: show.ticket_url || '',
      ticket_provider: show.ticket_provider || '',
      google_photos_url: show.google_photos_url || '',
      poster_url: show.poster_url || '',
      notes: show.notes || '',
      series_id: show.series_id || ''
    }
    setFormData(initial)
    setInitialForm(initial)
    setCreatedSeries(null)
    setShowArtists(show.show_artists || [])
    setStored({ artists: show.show_artists || [], revision: show.lineup_revision ?? null })
    setLineupConflict(false)
    setDetailsConflict(false)
    setPresale(emptyPresaleDraft())
    poster.reset(show.poster_url || null)
    setDiscardOpen(false)
  }

  const isDirty = Boolean(initialForm) && (
    (Object.keys(initialForm!) as (keyof EditShowValues)[]).some((field) => formData[field] !== initialForm![field]) ||
    JSON.stringify(showArtists) !== JSON.stringify(stored.artists) ||
    presaleDraftEntered(presale) ||
    poster.file !== null
  )

  const requestClose = () => {
    if (saving || uploading) return
    if (isDirty) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || uploading) return
    setError('')

    if (!show) return

    // Validate required fields
    if (!formData.title || !formData.date_local || !formData.time_local || !formData.city || !formData.venue) {
      setError('Fill in all required fields')
      const firstMissing = [
        [formData.title, refs.title],
        [formData.date_local, refs.date],
        [formData.time_local, refs.time],
        [formData.venue, refs.venue],
        [formData.city, refs.city],
      ] as const
      firstMissing.find(([value]) => !value)?.[1].current?.focus()
      return
    }

    const lineupChanged = JSON.stringify(showArtists) !== JSON.stringify(stored.artists)
    const unanswered = showArtists.find((entry) => entry.same_act === undefined
      && needsSameActAnswer(stored.artists.find((before) => before.entry_id && before.entry_id === entry.entry_id), entry))
    if (unanswered) {
      setError(`Say whether “${unanswered.artist}” is the same act or a different one.`)
      return
    }

    // A presale that was typed is checked before anything is saved.
    const presaleEntered = canAddPresale && presaleDraftEntered(presale)
    if (presaleEntered) {
      const presaleProblem = presaleDraftError(presale)
      if (presaleProblem) {
        setError(presaleProblem)
        return
      }
    }

    setSaving(true)
    setLineupConflict(false)
    setDetailsConflict(false)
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

      const { ticket_url, ticket_provider, poster_url, ...otherFields } = formData
      const ticketChanged = ticket_url !== initialForm?.ticket_url || ticket_provider !== initialForm?.ticket_provider
      const posterChanged = Boolean(poster.file) || poster_url !== initialForm?.poster_url
      const response = await fetch(`/api/shows/${show.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...otherFields,
          ...(ticketChanged ? { ticket_url, ticket_provider } : {}),
          ...(posterChanged ? { poster_url: posterUrl } : {}),
          expected_details: {
            ...(ticketChanged ? { ticket_url: initialForm?.ticket_url || null, ticket_provider: initialForm?.ticket_provider || null } : {}),
            ...(posterChanged ? { poster_url: initialForm?.poster_url || null } : {}),
          },
          ...(lineupChanged ? { show_artists: showArtists, lineup_revision: stored.revision } : {}),
        })
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        if (response.status === 409 && errorData.reason === 'lineup') setLineupConflict(true)
        if (response.status === 409 && errorData.reason === 'details') setDetailsConflict(true)
        throw new Error(errorData.error || 'Could not update show')
      }

      // A presale typed in the optional section is added to this show now that the changes are saved. If it is refused, the
      // changes stay saved and the member is told where to add it.
      if (presaleEntered) {
        try {
          await savePresaleDraft(show.id, presale)
        } catch (presaleError) {
          showToast({
            title: 'Changes saved, presale not saved',
            description: `${failureText(presaleError, 'Could not save the presale.')} Add it from the show page.`,
            type: 'error', duration: 8000,
          })
        }
      }

      // Close modal and refresh
      onOpenChange(false)
      onShowUpdated()
    } catch (error) {
      console.error('Error updating show:', error)
      const message = failureText(error, 'Could not update show')
      setError(createdSeries && createdSeries.id === formData.series_id
        ? `${message} The group “${createdSeries.name}” was created and is still selected, so saving again adds this show to it.`
        : message)
    } finally {
      setSaving(false)
    }
  }

  const reloadDetails = async () => {
    if (!show) return
    setReloading(true)
    try {
      const response = await fetch(`/api/shows/${show.id}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('reload failed')
      const fresh = await response.json() as Show
      const details = { ticket_url: fresh.ticket_url || '', ticket_provider: fresh.ticket_provider || '', poster_url: fresh.poster_url || '' }
      setFormData((current) => ({ ...current, ...details }))
      setInitialForm((current) => current ? { ...current, ...details } : current)
      poster.reset(details.poster_url || null)
      setDetailsConflict(false)
      setError('')
    } catch {
      setError('Could not reload the ticket information and poster. Try again.')
    } finally {
      setReloading(false)
    }
  }

  // After a conflict: take the lineup as it is now. The other fields keep what was typed.
  const reloadLineup = async () => {
    if (!show) return
    setReloading(true)
    try {
      const response = await fetch(`/api/shows/${show.id}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('reload failed')
      const fresh = await response.json() as Show
      setShowArtists(fresh.show_artists || [])
      setStored({ artists: fresh.show_artists || [], revision: fresh.lineup_revision ?? null })
      setLineupConflict(false)
      setError('')
    } catch {
      setError('Could not reload the lineup. Try again.')
    } finally {
      setReloading(false)
    }
  }

  const handleChange = (field: ShowTextField | 'google_photos_url', value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const footerError = (error || lineupConflict || detailsConflict) ? (
    <div className="grid gap-2">
      {error && <Alert tone="danger">{error}</Alert>}
      {lineupConflict && (
        <Alert tone="warning">
          <p>Reloading replaces your lineup changes with the current lineup. Everything else you typed stays.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void reloadLineup()} loading={reloading}>
            Reload lineup
          </Button>
        </Alert>
      )}
      {detailsConflict && (
        <Alert tone="warning">
          <p>Reloading uses the current ticket information and poster. Your other edits stay in the form.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void reloadDetails()} loading={reloading}>
            Reload ticket information and poster
          </Button>
        </Alert>
      )}
    </div>
  ) : undefined

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else requestClose() }}>
        <DialogContent
          size="complex"
          busy={saving || uploading}
          onEscapeKeyDown={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (isDirty) { event.preventDefault(); setDiscardOpen(true) } }}
        >
          <DialogHeader>
            <DialogTitle>Edit show</DialogTitle>
            <DialogDescription>
              Update the show details. All fields marked with * are required.
            </DialogDescription>
          </DialogHeader>

          {!show ? <div className="grid min-h-[60dvh] place-items-center"><Spinner size="lg" label="Loading show" /></div> : (
          <form onSubmit={handleSubmit}>
            <ShowFormFields
              form={formData}
              onChange={handleChange}
              onVenueChange={(next) => setFormData((prev) => ({ ...prev, ...next }))}
              fieldRefs={refs}
              disabled={saving}
              titlePlaceholder="SABAI & Hoang: Second Chance Tour"
              savedTitle={initialForm?.title}
              currentSeries={show?.series ?? null}
              onSeriesCreated={setCreatedSeries}
              showArtists={showArtists}
              onArtistsChange={setShowArtists}
              savedArtists={stored.artists}
              hideTickets={isPast}
              presale={canAddPresale ? { draft: presale, onChange: setPresale, existingNote: true } : undefined}
              poster={poster}
              posterId="poster-upload-edit"
              onRemovePoster={() => {
                poster.remove()
                setFormData(prev => ({ ...prev, poster_url: '' }))
              }}
              googlePhotos={isPast ? { value: formData.google_photos_url, onChange: (value) => handleChange('google_photos_url', value) } : undefined}
            />

            <DialogFooter error={footerError}>
              <Button
                type="button"
                variant="outline"
                onClick={requestClose}
                disabled={saving || uploading}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving || uploading}>
                {uploading ? 'Uploading…' : saving ? 'Saving…' : 'Save changes'}
              </Button>
            </DialogFooter>
          </form>
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        subject="show"
        extra={createdSeries ? `The group “${createdSeries.name}” was created and will stay.` : undefined}
        onDiscard={() => onOpenChange(false)}
      />
    </>
  )
}
