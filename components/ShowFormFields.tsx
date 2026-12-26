'use client'

// The fields Add Show and Edit Show share (DR-377): details, lineup, tickets, poster and notes. Each dialog keeps its
// own state, validation, save call, conflict and revision handling, and its unsaved-changes guard.
import { useRef, useState, type ChangeEvent, type DragEvent, type ReactNode, type RefObject } from 'react'
import { Input, Textarea } from '@/components/ui/input'
import { DialogBody, DialogSection } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/select'
import { Field } from '@/components/ui/form'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { ShowArtistsManager } from '@/components/ShowArtistsManager'
import { VenueField, type VenueValue } from '@/components/VenueField'
import { TicketProviderField } from '@/components/TicketProviderField'
import { SeriesField } from '@/components/SeriesField'
import { PresaleFormSection, type PresaleDraft } from '@/components/PresaleFields'
import { UPLOAD_HINT } from '@/lib/image-limits'
import { checkPickedImage } from '@/lib/image-upload-client'
import { startTimes } from '@/lib/show-start-times'
import { TitleSuggestion } from '@/components/TitleSuggestion'
import type { SeriesRef, ShowArtist } from '@/lib/types'

export interface ShowFormValues {
  title: string
  date_local: string
  time_local: string
  city: string
  venue: string
  venue_id: string | null
  ticket_url: string
  ticket_provider: string
  poster_url: string
  notes: string
  series_id: string
}

/** The fields a plain text change can set (the venue is set as a whole through `onVenueChange`). */
export type ShowTextField = Exclude<keyof ShowFormValues, 'venue_id'>

export interface ShowFormRefs {
  title: RefObject<HTMLInputElement | null>
  date: RefObject<HTMLInputElement | null>
  time: RefObject<HTMLSelectElement | null>
  venue: RefObject<HTMLInputElement | null>
  city: RefObject<HTMLInputElement | null>
  ticketUrl: RefObject<HTMLInputElement | null>
  notes: RefObject<HTMLTextAreaElement | null>
}

export interface PosterPicker {
  file: File | null
  previewUrl: string | null
  /** Takes a chosen or dropped image: type and original-size limit only; resizing happens when the form is saved. */
  take: (file: File) => void
  /** Drops the chosen file and the preview; the caller clears the stored poster value. */
  remove: () => void
  /** Starts over from another saved poster (or none), without a chosen file. */
  reset: (previewUrl: string | null) => void
}

/**
 * The poster half of the form: the chosen file, its preview and the drop handling. `onMessage` receives the problem
 * with a refused image, or an empty string when an image was taken.
 */
export function usePosterPicker(initialPreview: string | null, onMessage: (message: string) => void): PosterPicker {
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialPreview)
  const release = () => { if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl) }
  return {
    file,
    previewUrl,
    take: (next) => {
      const problem = checkPickedImage(next)
      if (problem) {
        onMessage(problem)
        return
      }
      release()
      setFile(next)
      onMessage('')
      setPreviewUrl(URL.createObjectURL(next))
    },
    remove: () => {
      setFile(null)
      release()
      // Saving now stores no poster, so the preview must not fall back to the saved one.
      setPreviewUrl(null)
    },
    reset: (next) => {
      setFile(null)
      setPreviewUrl(next)
    },
  }
}

export function useShowFormRefs(): ShowFormRefs {
  return {
    title: useRef<HTMLInputElement>(null),
    date: useRef<HTMLInputElement>(null),
    time: useRef<HTMLSelectElement>(null),
    venue: useRef<HTMLInputElement>(null),
    city: useRef<HTMLInputElement>(null),
    ticketUrl: useRef<HTMLInputElement>(null),
    notes: useRef<HTMLTextAreaElement>(null),
  }
}

interface ShowFormFieldsProps {
  form: ShowFormValues
  onChange: (field: ShowTextField, value: string) => void
  onVenueChange: (next: VenueValue) => void
  fieldRefs: ShowFormRefs
  /** Locks the venue and group pickers while saving. */
  disabled: boolean
  titlePlaceholder: string
  /** A title this form opened with. It is not commented on until the member writes another (FT-0371). */
  savedTitle?: string
  /** The show's own group, kept listed in the group picker while editing. */
  currentSeries?: SeriesRef | null
  onSeriesCreated: (series: SeriesRef) => void
  /** Shown after the date, time, venue and group: a notice about what the member has entered so far. */
  detailsNotice?: ReactNode
  showArtists: ShowArtist[]
  onArtistsChange: (artists: ShowArtist[]) => void
  /** The lineup as saved, so a changed entry can ask whether it is the same act (Edit only). */
  savedArtists?: ShowArtist[]
  /** A past show has no ticket section (Edit only). */
  hideTickets?: boolean
  poster: PosterPicker
  posterId: string
  onRemovePoster: () => void
  /** A past show can carry a photos invite; the poster section is titled to say so (Edit only). */
  googlePhotos?: { value: string; onChange: (value: string) => void }
  /** The optional, collapsed Presale section before the poster. Omitted where presales cannot be added (the public demo, a past show). */
  presale?: { draft: PresaleDraft; onChange: (next: PresaleDraft) => void; existingNote?: boolean }
}

const stopped = (event: DragEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

export function ShowFormFields({
  form, onChange, onVenueChange, fieldRefs, disabled, titlePlaceholder, savedTitle, currentSeries, onSeriesCreated, detailsNotice,
  showArtists, onArtistsChange, savedArtists, hideTickets, poster, posterId, onRemovePoster, googlePhotos, presale,
}: ShowFormFieldsProps) {
  const { title: titleRef, date: dateRef, time: timeRef, venue: venueRef, city: cityRef, ticketUrl: ticketUrlRef, notes: notesRef } = fieldRefs
  const [chosenSeries, setChosenSeries] = useState<SeriesRef | null>(null)
  const series = [chosenSeries, currentSeries].find((known) => known && known.id === form.series_id)
  const onSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) poster.take(file)
  }
  const onDrop = (event: DragEvent) => {
    stopped(event)
    const file = event.dataTransfer.files?.[0]
    if (file) poster.take(file)
  }
  return (
    <DialogBody>
      <DialogSection title="Details">
        <Field label="Title" required>
          <Input
            ref={titleRef}
            value={form.title}
            onChange={(e) => onChange('title', e.target.value)}
            placeholder={titlePlaceholder}
            required
          />
        </Field>
        <TitleSuggestion title={form.title} savedTitle={savedTitle} showArtists={showArtists} groupType={series?.type}
          disabled={disabled} onUse={(title) => onChange('title', title)} onDone={() => titleRef.current?.focus()} />

        <div className="dialog-grid-2">
          <Field label="Date" required className="min-w-0">
            <Input
              ref={dateRef}
              type="date"
              value={form.date_local}
              onChange={(e) => onChange('date_local', e.target.value)}
              required
            />
          </Field>

          <Field label="Time" required className="min-w-0">
            <NativeSelect ref={timeRef} value={form.time_local} onChange={(e) => onChange('time_local', e.target.value)}>
              <option value="">Select time</option>
              {startTimes(form.time_local).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </Field>
        </div>

        <VenueField
          venueRef={venueRef}
          cityRef={cityRef}
          value={{ venue_id: form.venue_id, venue: form.venue, city: form.city }}
          onChange={onVenueChange}
          disabled={disabled}
        />

        <SeriesField value={form.series_id} onChange={(next, chosen) => { setChosenSeries(chosen ?? null); onChange('series_id', next) }}
          onCreated={onSeriesCreated} disabled={disabled} current={currentSeries} />

        {detailsNotice}
      </DialogSection>

      <DialogSection>
        <ShowArtistsManager showArtists={showArtists} onArtistsChange={onArtistsChange} savedArtists={savedArtists} />
      </DialogSection>

      {!hideTickets && (
        <DialogSection title="Tickets">
          <Field label="Ticket URL">
            <Input
              ref={ticketUrlRef}
              type="url"
              value={form.ticket_url}
              onChange={(e) => onChange('ticket_url', e.target.value)}
              placeholder="https://..."
            />
          </Field>

          <TicketProviderField
            value={form.ticket_provider}
            ticketUrl={form.ticket_url}
            onChange={(key) => onChange('ticket_provider', key)}
          />
        </DialogSection>
      )}

      {presale && <PresaleFormSection draft={presale.draft} onChange={presale.onChange} existingNote={presale.existingNote} />}

      <DialogSection title={googlePhotos ? 'Poster, photos and notes' : 'Poster and notes'}>
        <ImageDropzone
          id={posterId}
          replaceLabel="Drop to replace poster"
          label="Poster"
          hint={UPLOAD_HINT}
          previewUrl={poster.previewUrl}
          hasImage={Boolean(poster.file || poster.previewUrl)}
          onSelect={onSelect}
          onRemove={onRemovePoster}
          dragHandlers={{ onDragOver: stopped, onDragEnter: stopped, onDragLeave: stopped, onDrop }}
        />
        {googlePhotos && (
          <Field label="Google Photos invite">
            <Input
              type="url"
              value={googlePhotos.value}
              onChange={(e) => googlePhotos.onChange(e.target.value)}
              placeholder="https://photos.app.goo.gl/..."
            />
          </Field>
        )}

        <Field label="Notes">
          <Textarea
            ref={notesRef}
            value={form.notes}
            onChange={(e) => onChange('notes', e.target.value)}
            placeholder="Additional information…"
            className="resize-none"
            rows={3}
          />
        </Field>
      </DialogSection>
    </DialogBody>
  )
}
