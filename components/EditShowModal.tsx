'use client'

import { useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field, FieldError } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { SeriesRef, Show, ShowArtist } from '@/lib/types'
import { formatInTimeZone } from 'date-fns-tz'
import { ShowArtistsManager } from '@/components/ShowArtistsManager'
import { VenueField } from '@/components/VenueField'
import { TicketProviderField } from '@/components/TicketProviderField'
import { SeriesField } from '@/components/SeriesField'
import { needsSameActAnswer } from '@/lib/entities'

interface EditShowModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  show: Show | null
  onShowUpdated: () => void
  isPast?: boolean
}

export function EditShowModal({ open, onOpenChange, show, onShowUpdated, isPast = false }: EditShowModalProps) {
  const [formData, setFormData] = useState({
    title: '',
    date_local: '',
    time_local: '',
    city: 'Boston',
    venue: '',
    venue_id: null as string | null,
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
  const [reloading, setReloading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  // Populate form when show changes. Adjusted during render (not in an
  // effect) per the React docs' "reset state when a prop changes" pattern.
  const [lastShow, setLastShow] = useState<Show | null>(null)
  if (show && show !== lastShow) {
    setLastShow(show)
    const bostonDate = formatInTimeZone(show.date_time, 'America/New_York', 'yyyy-MM-dd')

    setFormData({
      title: show.title,
      date_local: bostonDate,
      time_local: show.time_local, // Use the stored time_local directly
      city: show.city,
      venue: show.venue,
      venue_id: show.venue_id ?? null,
      ticket_url: show.ticket_url || '',
      ticket_provider: show.ticket_provider || '',
      google_photos_url: show.google_photos_url || '',
      poster_url: show.poster_url || '',
      notes: show.notes || '',
      series_id: show.series_id || ''
    })
    setCreatedSeries(null)
    setShowArtists(show.show_artists || [])
    setStored({ artists: show.show_artists || [], revision: show.lineup_revision ?? null })
    setLineupConflict(false)
    setSelectedFile(null)
    setPreviewUrl(show.poster_url || null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!show) return

    // Validate required fields
    if (!formData.title || !formData.date_local || !formData.time_local || !formData.city || !formData.venue) {
      setError('Fill in all required fields')
      return
    }

    const lineupChanged = JSON.stringify(showArtists) !== JSON.stringify(stored.artists)
    const unanswered = showArtists.find((entry) => entry.same_act === undefined
      && needsSameActAnswer(stored.artists.find((before) => before.entry_id && before.entry_id === entry.entry_id), entry))
    if (unanswered) {
      setError(`Say whether “${unanswered.artist}” is the same act or a different one.`)
      return
    }

    setSaving(true)
    setLineupConflict(false)
    try {
      // Upload poster if file is selected
      let posterUrl = formData.poster_url
      if (selectedFile) {
        setUploading(true)
        const uploadFormData = new FormData()
        uploadFormData.append('file', selectedFile)
        
        const uploadResponse = await fetch('/api/upload-poster', {
          method: 'POST',
          body: uploadFormData
        })
        
        if (!uploadResponse.ok) {
          const errorData = await uploadResponse.json()
          throw new Error(errorData.error || 'Could not upload poster')
        }
        
        const uploadData = await uploadResponse.json()
        posterUrl = uploadData.url
        setUploading(false)
      }

      const response = await fetch(`/api/shows/${show.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData, poster_url: posterUrl,
          ...(lineupChanged ? { show_artists: showArtists, lineup_revision: stored.revision } : {}),
        })
      })

      if (!response.ok) {
        const errorData = await response.json()
        if (response.status === 409 && errorData.reason === 'lineup') setLineupConflict(true)
        throw new Error(errorData.error || 'Could not update show')
      }

      // Close modal and refresh
      onOpenChange(false)
      onShowUpdated()
    } catch (error) {
      console.error('Error updating show:', error)
      const message = error instanceof Error ? error.message : 'Could not update show'
      setError(createdSeries && createdSeries.id === formData.series_id
        ? `${message} The series “${createdSeries.name}” was created and is still selected, so saving again adds this show to it.`
        : message)
    } finally {
      setSaving(false)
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

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      // Validate file type
      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
      if (!allowedTypes.includes(file.type)) {
        setError('Invalid file type. Only JPEG, PNG, and WebP images are allowed.')
        return
      }

      // Validate file size (max 10MB)
      const maxSize = 10 * 1024 * 1024 // 10MB
      if (file.size > maxSize) {
        setError('File too large. Maximum size is 10MB.')
        return
      }

      setSelectedFile(file)
      setError('')
      
      // Create preview URL
      const url = URL.createObjectURL(file)
      setPreviewUrl(url)
    }
  }

  const removeFile = () => {
    setSelectedFile(null)
    if (previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl)
    }
    // Saving now stores no poster, so the preview must not fall back to the saved one.
    setPreviewUrl(null)
    setFormData(prev => ({ ...prev, poster_url: '' }))
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    
    const files = e.dataTransfer.files
    if (files && files.length > 0) {
      const file = files[0]
      if (file) {
        // Validate file type
        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
        if (!allowedTypes.includes(file.type)) {
          setError('Invalid file type. Only JPEG, PNG, and WebP images are allowed.')
          return
        }

        // Validate file size (max 10MB)
        const maxSize = 10 * 1024 * 1024 // 10MB
        if (file.size > maxSize) {
          setError('File too large. Maximum size is 10MB.')
          return
        }

        setSelectedFile(file)
        setError('')
        
        // Create preview URL
        const url = URL.createObjectURL(file)
        setPreviewUrl(url)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-md mx-auto h-[85vh] sm:h-[90vh] flex flex-col">
        <form onSubmit={handleSubmit} className="flex flex-col h-full">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="text-lg">Edit show</DialogTitle>
            <DialogDescription className="text-sm">
              Update the show details. All fields marked with * are required.
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 py-4 flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin" style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            <Field label="Title" required>
                <Input
                  value={formData.title}
                  onChange={(e) => handleChange('title', e.target.value)}
                  placeholder="SABAI & Hoang: Second Chance Tour"
                  required
              />
              </Field>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
              <Field label="Date" required className="min-w-0">
                <Input
                  type="date"
                  value={formData.date_local}
                  onChange={(e) => handleChange('date_local', e.target.value)}
                  required
              />
              </Field>
              
              <Field label="Time" required className="min-w-0">
                <NativeSelect value={formData.time_local} onChange={(e) => handleChange('time_local', e.target.value)}>
                  <option value="">Select time</option>
                  {Array.from({ length: 24 }, (_, index) => {
                    const hour = (15 + index) % 24
                    const timeString = `${hour.toString().padStart(2, '0')}:00`
                    const displayTime = new Date(`2000-01-01T${timeString}`).toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })
                    return <option key={timeString} value={timeString}>{displayTime}</option>
                  })}
                </NativeSelect>
              </Field>
            </div>
            
            <VenueField
              value={{ venue_id: formData.venue_id, venue: formData.venue, city: formData.city }}
              onChange={(next) => setFormData((prev) => ({ ...prev, ...next }))}
              disabled={saving}
            />

            <SeriesField value={formData.series_id} onChange={(next) => handleChange('series_id', next)}
              onCreated={setCreatedSeries} disabled={saving} current={show?.series ?? null} />

            {/* Show Artists Management */}
            <ShowArtistsManager
              showArtists={showArtists}
              onArtistsChange={setShowArtists}
              savedArtists={stored.artists}
            />
            
            {!isPast && (
              <Field label="Ticket URL">
                <Input
                  type="url"
                  value={formData.ticket_url}
                  onChange={(e) => handleChange('ticket_url', e.target.value)}
                placeholder="https://..." />
              </Field>
            )}

            {!isPast && (
              <TicketProviderField
                value={formData.ticket_provider}
                ticketUrl={formData.ticket_url}
                onChange={(key) => handleChange('ticket_provider', key)}
              />
            )}
            
            {isPast && (
              <Field label="Google Photos invite">
                <Input
                  type="url"
                  value={formData.google_photos_url}
                  onChange={(e) => handleChange('google_photos_url', e.target.value)}
                placeholder="https://photos.app.goo.gl/..." />
              </Field>
            )}
            
            
            {!isPast && (
              <ImageDropzone
                id="poster-upload-edit"
                replaceLabel="Drop to replace poster"
                label="Poster"
                hint="JPEG, PNG, WebP (max 10MB)"
                previewUrl={previewUrl}
                hasImage={Boolean(selectedFile || previewUrl)}
                onSelect={handleFileSelect}
                onRemove={removeFile}
                dragHandlers={{ onDragOver: handleDragOver, onDragEnter: handleDragEnter, onDragLeave: handleDragLeave, onDrop: handleDrop }}
              />
            )}
            
            <Field label="Notes">
                <Textarea
                  value={formData.notes}
                  onChange={(e) => handleChange('notes', e.target.value)}
                  placeholder="Additional information…"
                  className="resize-none"
                  rows={3}
                />
              </Field>

            {error && (
              <FieldError>{error}</FieldError>
            )}
            {lineupConflict && (
              <Alert tone="warning">
                <p>Reloading replaces your lineup changes with the current lineup. Everything else you typed stays.</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void reloadLineup()} loading={reloading}>
                  Reload lineup
                </Button>
              </Alert>
            )}
          </div>
          
          <DialogFooter className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || uploading} className="w-full sm:w-auto">
              {uploading ? 'Uploading…' : saving ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
