'use client'

import { useState, useEffect, useRef } from 'react'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { CheckboxField, Field } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'
import {
  validateMerchName,
  validateArtistName,
  validateMerchNotes,
} from '@/lib/validation'
import { MERCH_CATEGORIES, PURCHASE_SOURCES, parsePriceToMinor } from '@/lib/merch'
import { Show, ShowArtist, SpotifyArtist } from '@/lib/types'
import './merch.css'
import { X, Upload, Search, Star, Sparkles, Palette, Ticket } from 'lucide-react'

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

export function AddMerchModal({
  open,
  onOpenChange,
  onItemAdded,
  prefillArtist,
  prefillArtistSpotifyId,
  prefillShowId,
  prefillShowTitle,
}: AddMerchModalProps) {
  const [formData, setFormData] = useState({
    name: '',
    artist_name: prefillArtist || '',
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
  const [imageFiles, setImageFiles] = useState<File[]>([])
  const [imagePreviews, setImagePreviews] = useState<string[]>([])
  const [uploadingImages, setUploadingImages] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [shows, setShows] = useState<Pick<Show, 'id' | 'title' | 'date_time' | 'venue' | 'show_artists'>[]>([])
  const [selectedShowId, setSelectedShowId] = useState<string>(prefillShowId || '')
  const [showSearch, setShowSearch] = useState('')
  const [showDropdownOpen, setShowDropdownOpen] = useState(false)
  const showDropdownRef = useRef<HTMLDivElement>(null)
  const [artistSearch, setArtistSearch] = useState('')
  const [artistResults, setArtistResults] = useState<SpotifyArtist[]>([])
  const [searchingArtist, setSearchingArtist] = useState(false)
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

  // Close show dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (showDropdownRef.current && !showDropdownRef.current.contains(e.target as Node)) {
        setShowDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Reset form when modal opens with prefill values. Adjusted during render
  // (not in an effect) per the React docs' "reset state when a prop changes"
  // pattern.
  const [lastResetKey, setLastResetKey] = useState<string | null>(null)
  const resetKey = `${open}:${prefillArtist ?? ''}:${prefillShowId ?? ''}`
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey)
    if (open) {
      setFormData(prev => ({
        ...prev,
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
      }))
      setImageFiles([])
      setImagePreviews([])
      setSelectedShowId(prefillShowId || '')
      setShowSearch('')
      setShowDropdownOpen(false)
      setArtistSearch('')
      setArtistResults([])
      setSelectedArtistId(null)
      setSelectedArtistImage(null)
      setError('')
    }
  }

  // Auto-link prefilled artist to Spotify/DB when modal opens
  useEffect(() => {
    if (!open || !prefillArtistSpotifyId) return
    const linkArtist = async () => {
      try {
        const res = await fetch('/api/artists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spotifyId: prefillArtistSpotifyId }),
        })
        if (res.ok) {
          const dbArtist = await res.json()
          setSelectedArtistId(dbArtist.id)
          setSelectedArtistImage(dbArtist.image_url || null)
        }
      } catch {
        // Non-critical
      }
    }
    linkArtist()
  }, [open, prefillArtistSpotifyId])

  const handleArtistSearch = async () => {
    const q = artistSearch.trim()
    if (!q) return
    setSearchingArtist(true)
    try {
      const res = await fetch(`/api/artists/search?q=${encodeURIComponent(q)}`)
      if (res.ok) {
        const data = await res.json()
        setArtistResults(data.artists || [])
      }
    } catch {
      // Non-critical
    } finally {
      setSearchingArtist(false)
    }
  }

  const handleSelectArtist = async (artist: SpotifyArtist) => {
    updateField('artist_name', artist.name)
    setSelectedArtistImage(artist.images?.[0]?.url || null)
    setArtistSearch('')
    setArtistResults([])
    // Upsert to artists table to get DB id
    try {
      const res = await fetch('/api/artists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spotifyId: artist.id }),
      })
      if (res.ok) {
        const dbArtist = await res.json()
        setSelectedArtistId(dbArtist.id)
      }
    } catch {
      // Still keep the name even if DB upsert fails
    }
  }

  const clearArtist = () => {
    updateField('artist_name', '')
    setSelectedArtistId(null)
    setSelectedArtistImage(null)
    setArtistSearch('')
    setArtistResults([])
  }

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    const remaining = MAX_IMAGES - imageFiles.length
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
      setImageFiles(prev => [...prev, ...validFiles])
      const newPreviews = validFiles.map(f => URL.createObjectURL(f))
      setImagePreviews(prev => [...prev, ...newPreviews])
    }
    // Reset input so the same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeImage = (index: number) => {
    URL.revokeObjectURL(imagePreviews[index])
    setImageFiles(prev => prev.filter((_, i) => i !== index))
    setImagePreviews(prev => prev.filter((_, i) => i !== index))
  }

  const uploadImages = async (): Promise<string[]> => {
    const urls: string[] = []
    for (const file of imageFiles) {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/upload-merch-image', { method: 'POST', body: fd })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to upload image')
      }
      const data = await res.json()
      urls.push(data.url)
    }
    return urls
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    // Validate required fields
    const nameValidation = validateMerchName(formData.name)
    if (!nameValidation.isValid) {
      setError(nameValidation.error!)
      return
    }

    const artistValidation = validateArtistName(formData.artist_name)
    if (!artistValidation.isValid) {
      setError(artistValidation.error!)
      return
    }

    const notesValidation = validateMerchNotes(formData.notes)
    if (!notesValidation.isValid) {
      setError(notesValidation.error!)
      return
    }

    // Validate image URL if provided
    // (no URL validation needed — images are uploaded as files)

    // Validate price if provided
    if (formData.purchase_price) {
      const priceMinor = parsePriceToMinor(formData.purchase_price)
      if (priceMinor === null) {
        setError('Please enter a valid price')
        return
      }
    }

    setSaving(true)
    try {
      // Upload images to Vercel Blob first
      let imageUrls: string[] = []
      if (imageFiles.length > 0) {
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
        throw new Error(data.error || 'Failed to add item')
      }

      // Clean up object URLs
      imagePreviews.forEach(url => URL.revokeObjectURL(url))

      showToast({ title: 'Item added to merch', type: 'success' })
      onItemAdded()
      onOpenChange(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to add item'
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const updateField = (field: string, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="merch-dialog">
        <DialogHeader>
          <DialogTitle>Add Merch Item</DialogTitle>
          <DialogDescription>
            Add a new item to your merch.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="merch-form">
          {error && (
            <div className="merch-form-error" role="alert">
              {error}
            </div>
          )}

                    <div className="merch-form-section">
            <h3>Item</h3>
            <div>
              <span className="text-sm font-medium text-foreground">Artist<span aria-hidden="true" className="ms-0.5 text-danger">*</span></span>
              {formData.artist_name ? (
                <div className="mt-1 flex items-center gap-2 p-2 border border-border rounded-md bg-muted/30">
                  {selectedArtistImage && (
                    <Image src={selectedArtistImage} alt="" width={32} height={32} className="rounded-full object-cover w-8 h-8" />
                  )}
                  <span className="text-sm font-medium flex-1">{formData.artist_name}</span>
                  <button type="button" onClick={clearArtist} className="text-muted-foreground hover:text-foreground" aria-label="Clear selected artist">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="mt-1 space-y-1">
                  <div className="flex gap-1">
                    <Input
                      type="text"
                      value={artistSearch}
                      onChange={(e) => setArtistSearch(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleArtistSearch() } }}
                      placeholder="Search Spotify for artist..."
                    />
                    <Button type="button" size="sm" variant="outline" onClick={handleArtistSearch} disabled={searchingArtist} className="px-2" aria-label="Search for artist">
                      <Search className="w-4 h-4" />
                    </Button>
                  </div>
                  {artistResults.length > 0 && (
                    <div className="max-h-40 overflow-y-auto border border-border rounded-md divide-y divide-border">
                      {artistResults.map(a => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => handleSelectArtist(a)}
                          className="flex items-center gap-2 w-full p-2 text-left hover:bg-muted transition-colors"
                        >
                          {a.images?.[0]?.url && (
                            <Image src={a.images[0].url} alt="" width={32} height={32} className="rounded-full object-cover w-8 h-8" />
                          )}
                          <span className="text-sm">{a.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <Field label="Item Name" required>
              <Input
                type="text"
                value={formData.name}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder="e.g. Lost Lands 2024 Tour Tee"
                required
              />
            </Field>

            <div className="merch-form-grid merch-form-grid-2">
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
          </div>

          <div className="merch-form-section">
            <h3>Purchase</h3>
            <div className="merch-form-grid merch-form-grid-3">
              <Field label="Quantity">
                <Input
                  type="number"
                  min="1"
                  max="999"
                  value={formData.quantity}
                  onChange={(e) => updateField('quantity', e.target.value)}
                />
              </Field>

              <Field label="Price">
                <Input
                  type="text"
                  value={formData.purchase_price}
                  onChange={(e) => updateField('purchase_price', e.target.value)}
                  placeholder="e.g. 35.00"
                />
              </Field>
              <Field label="Purchase Date">
                <Input
                  type="date"
                  value={formData.purchase_date}
                  onChange={(e) => updateField('purchase_date', e.target.value)}
                />
              </Field>

            </div>
            <div className="merch-form-grid merch-form-grid-2">
              <Field label="Source">
                <NativeSelect value={formData.purchase_source} onChange={(e) => updateField('purchase_source', e.target.value)}>
                  <option value="">None</option>
                  {PURCHASE_SOURCES.map(src => (
                    <option key={src.value} value={src.value}>{src.label}</option>
                  ))}
                </NativeSelect>
              </Field>

              <div>
                <span className="text-sm font-medium text-foreground">Purchased at Show</span>
                <div className="mt-1 relative" ref={showDropdownRef}>
                  {selectedShowId ? (
                    <div className="flex items-center gap-2 p-2 border border-border rounded-md bg-muted/30">
                      <span className="text-sm flex-1">
                        <Ticket aria-hidden="true" className="mr-1 inline size-4 text-muted-foreground" />{(() => {
                          const s = shows.find(s => s.id === selectedShowId)
                          return s ? `${s.title} — ${s.venue}` : (prefillShowTitle || 'Selected show')
                        })()}
                      </span>
                      <button type="button" onClick={() => { setSelectedShowId(''); setShowSearch('') }} className="text-muted-foreground hover:text-foreground" aria-label="Clear selected show">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <Input
                        type="text"
                        value={showSearch}
                        onChange={(e) => { setShowSearch(e.target.value); setShowDropdownOpen(true) }}
                        onFocus={() => setShowDropdownOpen(true)}
                        placeholder="Search past shows..."
                      />
                      {showDropdownOpen && (
                        <div className="absolute z-50 w-full mt-1 bg-popover border border-border rounded-md shadow-lg max-h-48 overflow-auto">
                          {shows
                            .filter(s => {
                              if (!showSearch) return true
                              const q = showSearch.toLowerCase()
                              const artistNames = (s.show_artists || []).map((a: ShowArtist) => a.artist.toLowerCase()).join(' ')
                              return s.title.toLowerCase().includes(q) || s.venue.toLowerCase().includes(q) || artistNames.includes(q)
                            })
                            .map(s => {
                              const artists = (s.show_artists || []).map((a: ShowArtist) => a.artist).join(', ')
                              return (
                                <div
                                  key={s.id}
                                  className="px-3 py-2 text-sm cursor-pointer hover:bg-accent hover:text-accent-foreground transition-colors"
                                  onClick={() => {
                                    setSelectedShowId(s.id)
                                    setShowSearch('')
                                    setShowDropdownOpen(false)
                                    if (s.date_time) {
                                      const d = new Date(s.date_time)
                                      updateField('purchase_date', d.toISOString().split('T')[0])
                                    }
                                  }}
                                >
                                  <Ticket aria-hidden="true" className="mr-1 inline size-4 text-muted-foreground" />{s.title} — {s.venue} ({new Date(s.date_time).toLocaleDateString()}){artists ? ` · ${artists}` : ''}
                                </div>
                              )
                            })}
                          {shows.filter(s => {
                            if (!showSearch) return true
                            const q = showSearch.toLowerCase()
                            const artistNames = (s.show_artists || []).map((a: ShowArtist) => a.artist.toLowerCase()).join(' ')
                            return s.title.toLowerCase().includes(q) || s.venue.toLowerCase().includes(q) || artistNames.includes(q)
                          }).length === 0 && (
                            <div className="px-3 py-2 text-sm text-muted-foreground">No matching shows</div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="merch-form-section">
            <h3>Details</h3>
            <div className="merch-form-flags">
              <CheckboxField
                label={<span className="inline-flex items-center gap-1.5"><Star aria-hidden="true" className="size-4 text-warning" />Signed</span>}
                checked={formData.is_signed}
                onChange={(e) => updateField('is_signed', e.target.checked)}
                className="merch-form-flag"
              />
              <CheckboxField
                label={<span className="inline-flex items-center gap-1.5"><Sparkles aria-hidden="true" className="size-4 text-primary" />Limited Edition</span>}
                checked={formData.is_limited_edition}
                onChange={(e) => updateField('is_limited_edition', e.target.checked)}
                className="merch-form-flag"
              />
              <CheckboxField
                label={<span className="inline-flex items-center gap-1.5"><Palette aria-hidden="true" className="size-4 text-success" />Custom / Fan-Made</span>}
                checked={formData.is_custom}
                onChange={(e) => updateField('is_custom', e.target.checked)}
                className="merch-form-flag"
              />
            </div>

            <div>
              <span className="text-sm font-medium text-foreground">
                Images {imageFiles.length > 0 && `(${imageFiles.length}/${MAX_IMAGES})`}
              </span>
              <div className="mt-1 space-y-2">
                {imagePreviews.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {imagePreviews.map((src, i) => (
                      <div key={i} className="relative w-20 h-20 rounded-md overflow-hidden border border-border">
                        <Image src={src} alt={`Preview ${i + 1}`} fill className="object-cover" sizes="80px" />
                        <button
                          type="button"
                          onClick={() => removeImage(i)}
                          className="absolute top-0.5 right-0.5 bg-foreground/70 text-background rounded-full p-0.5 hover:bg-foreground/90"
                          aria-label={`Remove image ${i + 1}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {imageFiles.length < MAX_IMAGES && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-2 px-3 py-2 text-sm border border-dashed border-border rounded-md hover:bg-muted transition-colors w-full justify-center"
                  >
                    <Upload className="w-4 h-4" />
                    {imageFiles.length === 0 ? 'Add images' : 'Add more'}
                  </button>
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
                value={formData.notes}
                onChange={(e) => updateField('notes', e.target.value)}
                placeholder="Any additional details..."
                rows={2}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </Field>
          </div>

          <DialogFooter className="flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto"
            >
              {saving ? (uploadingImages ? 'Uploading images...' : 'Adding...') : 'Add Item'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
