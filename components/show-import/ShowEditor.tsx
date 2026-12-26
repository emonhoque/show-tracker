'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, ImageOff, Trash2 } from 'lucide-react'
import { TicketProviderField } from '@/components/TicketProviderField'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { BILLINGS, type Billing, type ImportManifest } from '@/lib/show-import/contract'
import type { LoadedPoster } from '@/lib/show-import/client'
import type { ShowAssessment, ShowDraft } from '@/lib/show-import/review'
import { showPath } from '@/lib/show-share'
import { bostonToUTC, zoneName } from '@/lib/time'
import { formatImportDate, formatImportTime } from './ShowList'

const BILLING_LABEL: Record<Billing, string> = { headliner: 'Headliner', support: 'Support', local: 'Local' }
const LEVEL_TONE = { blocked: 'danger', error: 'danger', review: 'warning', warning: 'info' } as const

export function ShowEditor({ show, manifest, assess, change, zoneFor, venueLabel, artistLabel, posterFor, onAddPoster, onAddArtist, onSave, onClose, onCloseAutoFocus }: {
  show: ShowDraft
  manifest: ImportManifest
  assess: (draft: ShowDraft) => ShowAssessment
  /** Applies a change; the package's time is read again when the venue changes. */
  change: (draft: ShowDraft, patch: Partial<ShowDraft>) => ShowDraft
  /** The time zone of a venue, null when it has none (then Eastern). */
  zoneFor: (ref: string) => string | null
  venueLabel: (ref: string) => string
  artistLabel: (ref: string) => string
  posterFor: (key: string | null) => LoadedPoster | null
  onAddPoster: (file: File) => Promise<{ key: string } | { error: string }>
  onAddArtist: (name: string) => string
  onSave: (draft: ShowDraft) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState<ShowDraft>(show)
  const [newArtist, setNewArtist] = useState('')
  const [posterError, setPosterError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const lineupList = useRef<HTMLOListElement>(null)
  const nextFocus = useRef<{ row: number; tool: 'up' | 'down' | 'remove' } | null>(null)

  const assessment = assess(draft)
  const poster = posterFor(draft.poster)
  const update = (patch: Partial<ShowDraft>) => setDraft((current) => change(current, patch))
  const updateEntry = (index: number, patch: Partial<ShowDraft['lineup'][number]>) =>
    update({ lineup: draft.lineup.map((entry, i) => i === index ? { ...entry, ...patch } : entry) })
  const move = (index: number, by: number) => {
    const lineup = [...draft.lineup]
    const [entry] = lineup.splice(index, 1)
    lineup.splice(index + by, 0, entry)
    update({ lineup })
    // At the end of the list the pressed button has nothing left to do: the opposite one takes the focus.
    const row = index + by
    nextFocus.current = { row, tool: by < 0 ? (row === 0 ? 'down' : 'up') : (row === lineup.length - 1 ? 'up' : 'down') }
  }
  const remove = (index: number) => {
    update({ lineup: draft.lineup.filter((_, i) => i !== index) })
    nextFocus.current = { row: Math.min(index, draft.lineup.length - 2), tool: 'remove' }
  }
  useEffect(() => {
    const next = nextFocus.current
    if (!next) return
    nextFocus.current = null
    const target = lineupList.current?.children[next.row]?.querySelector<HTMLElement>(`[data-tool="${next.tool}"]`)
    ;(target ?? document.getElementById(`${id}-new`))?.focus()
  }, [draft.lineup, id])
  const zone = zoneFor(draft.venue)
  const fromPackage = draft.package_clock
  // The package's own time is named only where it reads differently at the venue.
  const timeNote = `${zoneName(fromPackage ? bostonToUTC(fromPackage.date, fromPackage.time) : new Date(), zone)}${fromPackage && fromPackage.time !== draft.time ? ` (package: ${formatImportTime(fromPackage.time)} Eastern)` : ''}`
  const edited = JSON.stringify(draft) !== JSON.stringify(show) || newArtist.trim() !== ''
  const requestClose = () => { if (edited) setDiscardOpen(true); else onClose() }
  const inLineup = new Set(draft.lineup.map((entry) => entry.artist))
  const addable = manifest.artists.filter((artist) => !inLineup.has(artist.ref))

  const choosePoster = async (file: File | undefined) => {
    if (!file) return
    setPosterError('')
    const result = await onAddPoster(file)
    if ('error' in result) setPosterError(result.error)
    else update({ poster: result.key })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
      <DialogContent size="complex" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Review {show.title.trim() || show.import_id}</DialogTitle>
          <DialogDescription>Changes stay in this review until you import. Nothing is saved to Show Tracker yet.</DialogDescription>
        </DialogHeader>
        <DialogBody className="import-editor">
          {assessment.issues.length > 0 && (
            <ul className="import-issues" aria-label="What needs attention">
              {assessment.issues.map((issue, index) => (
                <li key={index}><Alert tone={issue.existing ? 'info' : LEVEL_TONE[issue.level]}>{issue.message}</Alert></li>
              ))}
            </ul>
          )}

          <DialogSection title="Show">
            <div className="import-editor-grid">
              <Field label="Title" required className="import-span">
                <Input value={draft.title} maxLength={100} onChange={(event) => update({ title: event.target.value })} />
              </Field>
              <Field label="Date" required description="At the venue">
                <Input type="date" value={draft.date} onChange={(event) => update({ date: event.target.value })} />
              </Field>
              <Field label="Start time" required description={timeNote}>
                <Input type="time" value={draft.time} onChange={(event) => update({ time: event.target.value })} />
              </Field>
              <Field label="Venue" required className="import-span" description="Venue decisions are made in the list of venues, artists and groups.">
                <NativeSelect value={draft.venue} onChange={(event) => update({ venue: event.target.value })}>
                  {manifest.venues.map((venue) => <option key={venue.ref} value={venue.ref}>{venueLabel(venue.ref)}</option>)}
                </NativeSelect>
              </Field>
              <Field label="Group" className="import-span">
                <NativeSelect value={draft.group ?? ''} onChange={(event) => update({ group: event.target.value || null })}>
                  <option value="">No group</option>
                  {(manifest.groups ?? []).map((group) => <option key={group.ref} value={group.ref}>{group.name} ({group.type})</option>)}
                </NativeSelect>
              </Field>
            </div>
          </DialogSection>

          <DialogSection title="Lineup">
            {draft.lineup.length === 0 && <p className="import-muted">No artists. A show can be imported without a lineup.</p>}
            <ol className="import-lineup" ref={lineupList}>
              {draft.lineup.map((entry, index) => (
                <li key={entry.artist} className="import-lineup-row">
                  <span className="import-lineup-name">{artistLabel(entry.artist)}</span>
                  <div className="import-lineup-fields">
                    <label className="sr-only" htmlFor={`${id}-billing-${index}`}>Billing for {artistLabel(entry.artist)}</label>
                    <NativeSelect id={`${id}-billing-${index}`} value={entry.billing} onChange={(event) => updateEntry(index, { billing: event.target.value as Billing })}>
                      {BILLINGS.map((billing) => <option key={billing} value={billing}>{BILLING_LABEL[billing]}</option>)}
                    </NativeSelect>
                    <label className="sr-only" htmlFor={`${id}-billed-${index}`}>Billed name for {artistLabel(entry.artist)}</label>
                    <Input id={`${id}-billed-${index}`} placeholder="Billed as (optional)" value={entry.billed_name} maxLength={200} onChange={(event) => updateEntry(index, { billed_name: event.target.value })} />
                  </div>
                  <div className="import-lineup-tools">
                    <Button variant="ghost" size="icon-sm" disabled={index === 0} data-tool="up" onClick={() => move(index, -1)} aria-label={`Move ${artistLabel(entry.artist)} up`}><ArrowUp /></Button>
                    <Button variant="ghost" size="icon-sm" disabled={index === draft.lineup.length - 1} data-tool="down" onClick={() => move(index, 1)} aria-label={`Move ${artistLabel(entry.artist)} down`}><ArrowDown /></Button>
                    <Button variant="ghost" size="icon-sm" data-tool="remove" onClick={() => remove(index)} aria-label={`Remove ${artistLabel(entry.artist)}`}><Trash2 /></Button>
                  </div>
                </li>
              ))}
            </ol>
            <div className="import-lineup-add">
              {addable.length > 0 && (
                <>
                  <label className="sr-only" htmlFor={`${id}-add`}>Add an artist from the package</label>
                  <NativeSelect id={`${id}-add`} value="" onChange={(event) => {
                    if (event.target.value) update({ lineup: [...draft.lineup, { artist: event.target.value, billing: 'support', billed_name: '' }] })
                  }}>
                    <option value="">Add an artist from the package…</option>
                    {addable.map((artist) => <option key={artist.ref} value={artist.ref}>{artist.name}</option>)}
                  </NativeSelect>
                </>
              )}
              <form className="import-search-form" onSubmit={(event) => {
                event.preventDefault()
                const name = newArtist.trim()
                if (!name) return
                const ref = onAddArtist(name)
                update({ lineup: [...draft.lineup, { artist: ref, billing: 'support', billed_name: '' }] })
                setNewArtist('')
              }}>
                <label className="sr-only" htmlFor={`${id}-new`}>Add an artist not in the package</label>
                <Input id={`${id}-new`} placeholder="Add an artist not in the package" value={newArtist} maxLength={200} onChange={(event) => setNewArtist(event.target.value)} />
                <Button type="submit" variant="outline" size="sm" disabled={!newArtist.trim()}>Add</Button>
              </form>
            </div>
          </DialogSection>

          <DialogSection title="Tickets and notes">
            <div className="import-editor-grid">
              <Field label="Ticket link" className="import-span">
                <Input type="url" value={draft.ticket_url} onChange={(event) => update({ ticket_url: event.target.value })} placeholder="https://" />
              </Field>
              <div className="import-span">
                <TicketProviderField value={draft.ticket_provider} ticketUrl={draft.ticket_url} onChange={(key) => update({ ticket_provider: key })} />
              </div>
              <Field label="Notes" className="import-span">
                <Textarea rows={3} value={draft.notes} onChange={(event) => update({ notes: event.target.value })} />
              </Field>
            </div>
          </DialogSection>

          <DialogSection title="Poster">
            <div className="import-poster-edit">
              <div className="import-poster-preview">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL of the chosen file; nothing to optimize */}
                {poster?.url ? <img src={poster.url} alt={`Poster for ${draft.title}`} /> : <ImageOff aria-hidden="true" />}
              </div>
              <div className="import-poster-meta">
                {poster ? (
                  <p className="import-muted">{poster.name} · {poster.width} × {poster.height}{poster.problem ? '' : ` · ${(poster.bytes.length / 1_000_000).toFixed(1)} MB`}</p>
                ) : (
                  <p className="import-muted">{draft.poster ? `${draft.poster} is not usable.` : 'No poster.'}</p>
                )}
                <div className="import-actions">
                  <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>{draft.poster ? 'Replace poster' : 'Choose poster'}</Button>
                  {draft.poster && <Button variant="ghost" size="sm" onClick={() => update({ poster: null })}>Remove poster</Button>}
                </div>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { void choosePoster(event.target.files?.[0]); event.target.value = '' }} />
                {posterError && <p className="import-error" role="alert">{posterError}</p>}
              </div>
            </div>
          </DialogSection>

          {draft.review_flags.length > 0 && (
            <DialogSection title="Notes from the package">
              <ul className="import-flags">{draft.review_flags.map((flag, index) => <li key={index}>{flag}</li>)}</ul>
              <CheckboxField label="I have checked these points" checked={draft.flags_checked} onChange={(event) => update({ flags_checked: event.target.checked })} />
            </DialogSection>
          )}

          {assessment.duplicates.length > 0 && (
            <DialogSection title="Duplicate check">
              <div className="import-compare">
                <div className="import-compare-card" data-own="">
                  <Badge variant="info">This import</Badge>
                  <span className="import-show-title">{draft.title}</span>
                  <span className="import-muted">{formatImportDate(draft.date)} · {formatImportTime(draft.time)}</span>
                  <span className="import-muted">{venueLabel(draft.venue)}</span>
                </div>
                {assessment.duplicates.map((duplicate) => (
                  <div key={duplicate.id} className="import-compare-card">
                    <Badge variant={duplicate.kind === 'confirmed' ? 'danger' : 'warning'}>
                      {duplicate.id.startsWith('pkg:') ? `In this package: ${duplicate.id.slice(4)}` : 'In Show Tracker'}
                    </Badge>
                    <span className="import-show-title">{duplicate.title}</span>
                    <span className="import-muted">{formatImportDate(duplicate.date)} · {formatImportTime(duplicate.time)}</span>
                    <span className="import-muted">{duplicate.venue}</span>
                    <span className="import-muted">{duplicate.reasons.join('; ')}</span>
                    {!duplicate.id.startsWith('pkg:') && (
                      <a className="import-link" href={showPath({ id: duplicate.id, slug: duplicate.slug })} target="_blank" rel="noreferrer">
                        Open the existing show<ExternalLink aria-hidden="true" />
                      </a>
                    )}
                    {duplicate.kind === 'confirmed' ? (
                      <p className="import-error">The same show cannot be imported twice. Deselect it or change it if it is a different show.</p>
                    ) : (
                      <CheckboxField
                        label="This is a different show"
                        checked={draft.separate.includes(duplicate.id)}
                        onChange={(event) => update({ separate: event.target.checked ? [...draft.separate, duplicate.id] : draft.separate.filter((x) => x !== duplicate.id) })}
                      />
                    )}
                  </div>
                ))}
              </div>
            </DialogSection>
          )}

          <CheckboxField
            label="Include this show in the import"
            description={assessment.status === 'ready' ? undefined : 'It can be imported once nothing above needs attention.'}
            checked={draft.selected}
            disabled={assessment.status === 'blocked' && !draft.selected}
            onChange={(event) => update({ selected: event.target.checked })}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={requestClose}>Cancel</Button>
          <Button onClick={() => onSave({ ...draft, edited: draft.edited || JSON.stringify({ ...draft, selected: show.selected }) !== JSON.stringify(show) })}>Done</Button>
        </DialogFooter>
        <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="show" onDiscard={onClose} />
      </DialogContent>
    </Dialog>
  )
}
