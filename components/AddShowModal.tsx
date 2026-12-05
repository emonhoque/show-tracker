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
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field, FieldError } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import type { SeriesRef, Show, ShowArtist } from '@/lib/types'
import { ShowArtistsManager } from '@/components/ShowArtistsManager'
import { TicketProviderField } from '@/components/TicketProviderField'
import { SeriesField } from '@/components/SeriesField'

interface AddShowModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowAdded: () => void
  /**
   * "Add date" from a series: starts from this show's details (never its date or time, which stay blank) and puts
   * the new show in `seriesId`. The caller remounts the modal (a new `key`) each time it opens with a different start.
   */
  startFrom?: Show | null
  seriesId?: string
}

export function AddShowModal({ open, onOpenChange, onShowAdded, startFrom, seriesId }: AddShowModalProps) {
  const [formData, setFormData] = useState({
    title: startFrom?.title ?? '',
    date_local: '',
    time_local: '',
    city: startFrom?.city ?? 'Boston',
    venue: startFrom?.venue ?? '',
    ticket_url: startFrom?.ticket_url ?? '',
    ticket_provider: startFrom?.ticket_provider ?? '',
    poster_url: startFrom?.poster_url ?? '',
    notes: startFrom?.notes ?? '',
    series_id: seriesId ?? ''
  })
  const [createdSeries, setCreatedSeries] = useState<SeriesRef | null>(null)
  const [showArtists, setShowArtists] = useState<ShowArtist[]>(startFrom?.show_artists ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(startFrom?.poster_url ?? null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    // Validate and sanitize all inputs
    const titleValidation = validateTitle(formData.title)
    if (!titleValidation.isValid) {
      setError(titleValidation.error!)
      return
    }

    const venueValidation = validateVenue(formData.venue)
    if (!venueValidation.isValid) {
      setError(venueValidation.error!)
      return
    }

    const cityValidation = validateCity(formData.city)
    if (!cityValidation.isValid) {
      setError(cityValidation.error!)
      return
    }

    const dateValidation = validateDate(formData.date_local)
    if (!dateValidation.isValid) {
      setError(dateValidation.error!)
      return
    }

    const timeValidation = validateTime(formData.time_local)
    if (!timeValidation.isValid) {
      setError(timeValidation.error!)
      return
    }

    const urlValidation = validateUrl(formData.ticket_url)
    if (!urlValidation.isValid) {
      setError(urlValidation.error!)
      return
    }

    const notesValidation = validateNotes(formData.notes)
    if (!notesValidation.isValid) {
      setError(notesValidation.error!)
      return
    }

    setSaving(true)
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
          throw new Error(errorData.error || 'Failed to upload poster')
        }
        
        const uploadData = await uploadResponse.json()
        posterUrl = uploadData.url
        setUploading(false)
      }

      const response = await fetch('/api/shows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, poster_url: posterUrl, show_artists: showArtists })
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to create show')
      }

      // Reset form and close modal
      setFormData({
        title: '',
        date_local: '',
        time_local: '',
        city: 'Boston',
        venue: '',
        ticket_url: '',
        ticket_provider: '',
        poster_url: '',
        notes: '',
        series_id: seriesId ?? ''
      })
      setShowArtists([])
      setSelectedFile(null)
      setPreviewUrl(null)
      onOpenChange(false)
      onShowAdded()
    } catch (error) {
      console.error('Error creating show:', error)
      const message = error instanceof Error ? error.message : 'Failed to create show'
      // A series made from this form already exists even though the show did not save: say so, and keep it selected.
      setError(createdSeries && createdSeries.id === formData.series_id
        ? `${message} The series “${createdSeries.name}” was created and is still selected, so saving again adds this show to it.`
        : message)
    } finally {
      setSaving(false)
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
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl)
    }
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
            <DialogTitle className="text-lg">Add New Show</DialogTitle>
            <DialogDescription className="text-sm">
              Create a new show for the group. All fields marked with * are required.
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 py-4 flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin" style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            <Field label="Title" required>
                <Input
                  value={formData.title}
                  onChange={(e) => handleChange('title', e.target.value)}
                  placeholder="Show title"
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
            
            <Field label="Location" required>
                <Input
                  value={formData.city}
                  onChange={(e) => handleChange('city', e.target.value)}
                  placeholder="Location name"
                  required
              />
              </Field>
            
            <Field label="Venue" required>
                <Input
                  value={formData.venue}
                  onChange={(e) => handleChange('venue', e.target.value)}
                  placeholder="Venue name"
                  required
              />
              </Field>

            <SeriesField value={formData.series_id} onChange={(next) => handleChange('series_id', next)}
              onCreated={setCreatedSeries} disabled={saving} />

            {/* Show Artists Management */}
            <ShowArtistsManager
              showArtists={showArtists}
              onArtistsChange={setShowArtists}
            />
            
            <Field label="Ticket URL">
                <Input
                  type="url"
                  value={formData.ticket_url}
                  onChange={(e) => handleChange('ticket_url', e.target.value)}
                placeholder="https://..." />
              </Field>

            <TicketProviderField
              value={formData.ticket_provider}
              ticketUrl={formData.ticket_url}
              onChange={(key) => handleChange('ticket_provider', key)}
            />
            
            <ImageDropzone
                id="poster-upload"
                label="Poster Image"
                hint="JPEG, PNG, WebP (max 10MB)"
                previewUrl={previewUrl}
                hasImage={Boolean(selectedFile || previewUrl)}
                onSelect={handleFileSelect}
                onRemove={removeFile}
                dragHandlers={{ onDragOver: handleDragOver, onDragEnter: handleDragEnter, onDragLeave: handleDragLeave, onDrop: handleDrop }}
              />
            
            <Field label="Notes">
                <Textarea
                  value={formData.notes}
                  onChange={(e) => handleChange('notes', e.target.value)}
                  placeholder="Additional information..."
                  className="resize-none"
                  rows={3}
                />
              </Field>
            
            {error && (
              <FieldError>{error}</FieldError>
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
              {uploading ? 'Uploading...' : saving ? 'Saving...' : 'Add Show'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
