'use client'

// The one show form (V2.2.5, DEC-941): Add Show, Edit Show and the import review open this and nothing else, so a field added here is in all
// of them. It holds no request and saves nothing. Who opens it hands in the draft, the lookups and what the button does.
import { useId, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { ImagePlus } from 'lucide-react'
import { PresaleFields } from '@/components/PresaleFields'
import { TicketProviderField } from '@/components/TicketProviderField'
import { TitleSuggestion } from '@/components/TitleSuggestion'
import type { PosterPicker } from '@/components/show-editor/use-poster-picker'
import { LineupEditor } from '@/components/show-editor/LineupEditor'
import { EditorSection } from '@/components/show-editor/EditorSection'
import { VenuePicker } from '@/components/show-editor/VenuePicker'
import type { ShowEditorLookups } from '@/components/show-editor/lookups'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { UPLOAD_HINT } from '@/lib/image-limits'
import { PRESALE_REMINDER_LEAD_MINUTES } from '@/lib/presales'
import { presaleDraftEntered } from '@/lib/presale-draft'
import { showProblems, type CheckOptions, type ProblemField, type ShowDraft } from '@/lib/show-editor/draft'
import { startTimes } from '@/lib/show-start-times'
import type { SeriesType } from '@/lib/types'
import './show-editor.css'

export interface ShowEditorProps {
  open: boolean
  title: string
  /** Null while the show is read. */
  draft: ShowDraft | null
  onChange: (change: (draft: ShowDraft) => ShowDraft) => void
  lookups: ShowEditorLookups
  check: CheckOptions
  poster: PosterPicker
  /** Called with a draft that passed every check. */
  onSubmit: () => void
  submitLabel: string
  /** The words on the button while it works; the form cannot be closed then. */
  busyLabel?: string | null
  /** The person asked to leave: the caller asks first when something would be lost. */
  onClose: () => void
  /** The tour or festival field. */
  group: ReactNode
  /** What the chosen group is: a festival names its shows in its own way. */
  groupType?: SeriesType | null
  /** A title the show has already: no other one is suggested until this one is changed. A title from a package is no such title. */
  savedTitle?: string
  /** Above the form, for example a possible duplicate in an import. */
  notice?: ReactNode
  /** Under date and venue, about what was entered there. */
  whenNotice?: ReactNode
  /** Beside the start time where it differs from what a package says. */
  timeNote?: string
  lineupNotice?: ReactNode
  /** The show has presales already; they are changed on its page. */
  hasPresales?: boolean
  /** What went wrong while saving. */
  error?: ReactNode
  /** Announce the new show on Discord: only where an administrator can ask for it. */
  announce?: { checked: boolean; onChange: (checked: boolean) => void }
}

const stopped = (event: DragEvent) => { event.preventDefault(); event.stopPropagation() }

export function ShowEditor(props: ShowEditorProps) {
  const { open, title, draft, busyLabel, onClose } = props
  const leaving = (event: Event) => { event.preventDefault(); onClose() }
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busyLabel) onClose() }}>
      <DialogContent size="complex" className="show-editor" busy={Boolean(busyLabel)} aria-describedby={undefined} onEscapeKeyDown={leaving} onInteractOutside={leaving}>
        <DialogHeader>
          <Button type="button" variant="ghost" className="show-editor-cancel" onClick={onClose} disabled={Boolean(busyLabel)}>Cancel</Button>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {draft ? <EditorForm {...props} draft={draft} /> : <div className="grid min-h-[60dvh] place-items-center"><Spinner size="lg" label="Loading show" /></div>}
      </DialogContent>
    </Dialog>
  )
}

function EditorForm({ draft, onChange, lookups, check, poster, onSubmit, submitLabel, busyLabel, onClose, group, groupType, savedTitle, notice, whenNotice, timeNote, lineupNotice, hasPresales, error, announce }: ShowEditorProps & { draft: ShowDraft }) {
  const formRef = useRef<HTMLFormElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const posterId = useId()
  const busy = Boolean(busyLabel)
  /** The fields that were wrong when the button was pressed. A field keeps its message until it is right, and no other one appears while typing. */
  const [flagged, setFlagged] = useState<ReadonlySet<ProblemField>>(new Set())
  const [presaleOpen, setPresaleOpen] = useState(() => presaleDraftEntered(draft.presale))
  const [notesOpen, setNotesOpen] = useState(() => Boolean(draft.notes || draft.google_photos_url))

  const problems = flagged.size > 0 ? showProblems(draft, check).filter(({ field }) => flagged.has(field)) : []
  const problem = (field: ProblemField) => problems.find((entry) => entry.field === field)?.message
  const set = <K extends keyof ShowDraft>(field: K, value: ShowDraft[K]) => onChange((current) => ({ ...current, [field]: value }))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const found = showProblems(draft, check)
    setFlagged(new Set(found.map(({ field }) => field)))
    if (found.length === 0) return onSubmit()
    const first = found[0].field
    if (found.some(({ field }) => field === 'presale')) setPresaleOpen(true)
    if (found.some(({ field }) => field === 'notes' || field === 'google_photos_url')) setNotesOpen(true)
    // After the section of the first problem has opened.
    setTimeout(() => {
      const place = [...formRef.current?.querySelectorAll<HTMLElement>('[data-field]') ?? []].find((element) => element.dataset.field === first)
      const control = place?.querySelector<HTMLElement>('[aria-invalid="true"], input:not([type="file"]), select, textarea, button')
      control?.focus({ preventScroll: true })
      ;(place ?? control)?.scrollIntoView({ block: 'center' })
    }, 0)
  }

  const takePoster = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) poster.take(file)
    event.target.value = ''
  }
  const dropPoster = (event: DragEvent) => {
    stopped(event)
    const file = event.dataTransfer.files?.[0]
    if (file) poster.take(file)
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <DialogBody>
        {notice}
        <DialogSection aria-label="Title and poster">
          <div className="show-editor-top">
            <label className="show-editor-poster" data-filled={poster.previewUrl ? '' : undefined} title={UPLOAD_HINT} data-focus-proxy=""
              onDragOver={stopped} onDragEnter={stopped} onDragLeave={stopped} onDrop={dropPoster}>
              {/* A picked file or a stored poster of any allowed address: the image optimizer cannot read a file of this device. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {poster.previewUrl ? <img src={poster.previewUrl} alt="" /> : <><ImagePlus aria-hidden="true" className="size-5" /><span aria-hidden="true">Poster</span></>}
              <input id={posterId} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={takePoster} disabled={busy}
                aria-label={poster.previewUrl ? 'Replace poster' : 'Add poster'} />
            </label>
            <div data-field="title">
              <Field label="Show title" required error={problem('title')}>
                <Input ref={titleRef} value={draft.title} onChange={(event) => set('title', event.target.value)} placeholder="Artist: Tour name" disabled={busy} autoComplete="off" />
              </Field>
              {poster.previewUrl && (
                <Button type="button" variant="link" size="sm" className="show-editor-remove-poster" disabled={busy} onClick={() => { poster.remove(); set('poster_url', '') }}>Remove poster</Button>
              )}
            </div>
          </div>
          <TitleSuggestion title={draft.title} savedTitle={savedTitle} showArtists={draft.lineup} groupType={groupType} disabled={busy}
            onUse={(better) => set('title', better)} onDone={() => titleRef.current?.focus()} />
        </DialogSection>

        <DialogSection title="When & where">
          <div className="show-editor-pair">
            <div data-field="date">
              <Field label="Date" required error={problem('date')}>
                <Input type="date" value={draft.date} onChange={(event) => set('date', event.target.value)} disabled={busy} />
              </Field>
            </div>
            <div data-field="time">
              <Field label="Time" required error={problem('time')} description={timeNote}>
                <NativeSelect value={draft.time} onChange={(event) => set('time', event.target.value)} disabled={busy}>
                  <option value="">Select time</option>
                  {startTimes(draft.time).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </NativeSelect>
              </Field>
            </div>
          </div>
          <div data-field="venue">
            <VenuePicker value={draft.venue} onChange={(venue) => set('venue', venue)} lookups={lookups} error={problem('venue')} disabled={busy} />
          </div>
          {group}
          {whenNotice}
        </DialogSection>

        <DialogSection aria-label="Lineup">
          <LineupEditor lineup={draft.lineup} onChange={(change) => onChange((current) => ({ ...current, lineup: change(current.lineup) }))}
            saved={check.savedLineup} lookups={lookups} problem={(key) => problem(`lineup:${key}`)} disabled={busy} notice={lineupNotice} />
        </DialogSection>

        {check.tickets && (
          <DialogSection title="Tickets">
            <div data-field="ticket_url">
              <Field label="Ticket link" error={problem('ticket_url')}>
                <Input type="url" inputMode="url" value={draft.ticket_url} onChange={(event) => set('ticket_url', event.target.value)} placeholder="https://" disabled={busy} />
              </Field>
            </div>
            <TicketProviderField value={draft.ticket_provider} ticketUrl={draft.ticket_url} onChange={(provider) => set('ticket_provider', provider)} />
          </DialogSection>
        )}

        {check.presale && (
          <EditorSection title="Presale" open={presaleOpen} onOpenChange={setPresaleOpen} status={presaleDraftEntered(draft.presale) ? 'Will be added' : undefined}>
            <div data-field="presale" className="show-editor-stack">
              <p className="show-editor-hint">
                Announced in Discord, with a reminder {PRESALE_REMINDER_LEAD_MINUTES} minutes before it starts. Members who are Going or Maybe and have no ticket are reminded in Show Tracker too.{hasPresales ? ' Presales this show already has are changed on its page.' : ''}
              </p>
              <PresaleFields draft={draft.presale} onChange={(presale) => set('presale', presale)} />
              {problem('presale') && <p role="alert" className="text-xs font-medium text-danger">{problem('presale')}</p>}
            </div>
          </EditorSection>
        )}

        <EditorSection title={check.photos ? 'Notes & photos' : 'Notes'} open={notesOpen} onOpenChange={setNotesOpen}>
          <div className="show-editor-stack">
            <div data-field="notes">
              <Field label="Notes" error={problem('notes')}>
                <Textarea value={draft.notes} onChange={(event) => set('notes', event.target.value)} rows={3} className="resize-none" disabled={busy} />
              </Field>
            </div>
            {check.photos && (
              <div data-field="google_photos_url">
                <Field label="Google Photos invite" error={problem('google_photos_url')}>
                  <Input type="url" inputMode="url" value={draft.google_photos_url} onChange={(event) => set('google_photos_url', event.target.value)} placeholder="https://photos.app.goo.gl/" disabled={busy} />
                </Field>
              </div>
            )}
          </div>
        </EditorSection>

        {announce && (
          <DialogSection aria-label="Discord">
            <CheckboxField label="Announce this show on Discord" checked={announce.checked} onChange={(event) => announce.onChange(event.target.checked)} disabled={busy} />
          </DialogSection>
        )}
      </DialogBody>

      <DialogFooter error={error || (problems.length > 0 ? <Alert tone="danger">Check the marked fields.</Alert> : undefined)}>
        <Button type="button" variant="outline" className="show-editor-cancel-wide" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy}>{busyLabel ?? submitLabel}</Button>
      </DialogFooter>
    </form>
  )
}
