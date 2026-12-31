'use client'

// What a package adds to a show that is in Show Tracker already (V2.2.5). A value that fills an empty field is ticked; one that replaces
// something is not. Nothing is ever taken away.
import { useState } from 'react'
import { ValueChange } from '@/components/import-export/ValueChange'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { STATUS_LABELS } from '@/lib/show-lifecycle-text'
import { showPath } from '@/lib/show-share'
import { clockLabel } from '@/lib/show-start-times'
import type { LoadedPoster } from '@/lib/show-import/client'
import { describeEnrichment, type EnrichmentChoice, type EnrichmentProposal } from '@/lib/show-import/enrichment'
import type { ReviewContext, ShowDraft } from '@/lib/show-import/review'
import { isPastShow, possibleTargets, type UpdatePlan } from '@/lib/show-import/review-state'
import { getTicketProvider } from '@/lib/ticket-providers'
import { formatImportDate, writtenTime } from './words'

export function UpdateShowDialog({ show, ctx, plan, start, poster, onSave, onEditPackage, onClose }: {
  show: ShowDraft
  ctx: ReviewContext
  plan: UpdatePlan | null
  /** The show chosen in the form, when it was opened from there. */
  start?: string
  poster: LoadedPoster | null
  /** `null`: it is not this show. */
  onSave: (choice: EnrichmentChoice | null) => void
  onEditPackage: () => void
  onClose: () => void
}) {
  const safe = (targetId: string) => {
    const target = ctx.resolved.shows.find(({ id }) => id === targetId)
    return target ? describeEnrichment(ctx, show, target).proposals.filter(({ review }) => !review).map(({ key }) => key) : []
  }
  const [choice, setChoice] = useState<EnrichmentChoice>(() => {
    const targetId = start ?? plan?.target?.id ?? ''
    return start || !plan ? { targetId, approved: safe(targetId), flagsChecked: show.flags_checked } : { targetId, approved: plan.approved, flagsChecked: plan.flagsChecked }
  })
  const targets = possibleTargets(ctx, show)
  const target = targets.find(({ id }) => id === choice.targetId)
  const found = target ? describeEnrichment(ctx, show, target) : null
  /** A past show keeps its lineup here, so what the package says about it is left out on purpose. */
  const keepsLineup = Boolean(target && isPastShow(target, ctx.now) && (show.lineup.length > 0 || show.schedule.length > 0))
  const tick = (key: string, yes: boolean) => setChoice((now) => ({ ...now, approved: yes ? [...now.approved, key] : now.approved.filter((other) => other !== key) }))

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Add to a show you have</DialogTitle></DialogHeader>
        <DialogBody>
          <DialogSection aria-label="Show">
            {targets.length > 1 || !target ? (
              <Field label="Show in Show Tracker">
                <NativeSelect value={target?.id ?? ''} onChange={(event) => setChoice({ targetId: event.target.value, approved: safe(event.target.value), flagsChecked: choice.flagsChecked })}>
                  <option value="" disabled>{targets.length ? 'Choose' : 'No show on this date'}</option>
                  {targets.map((item) => <option key={item.id} value={item.id}>{item.title}, {writtenTime(item.time_local)}, {item.venue}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            {target && (
              <p className="transfer-muted">
                <a className="import-link" href={showPath(target)} target="_blank" rel="noreferrer">{target.title}</a><br />
                {formatImportDate(target.date)}, {writtenTime(target.time_local)}, {target.venue}, {target.city}
                {target.enrichment?.lifecycle_status && <><br />{STATUS_LABELS[target.enrichment.lifecycle_status]}</>}
              </p>
            )}
            {show.review_flags.length > 0 && (
              <Alert tone="info">
                {show.review_flags.map((flag, index) => <p key={index}>{flag}</p>)}
                <CheckboxField label="I checked this" checked={choice.flagsChecked} onChange={(event) => setChoice({ ...choice, flagsChecked: event.target.checked })} />
              </Alert>
            )}
          </DialogSection>
          {target && found && (
            <DialogSection title={found.proposals.length ? 'From the package' : undefined} aria-label="From the package">
              {found.proposals.length === 0 && <p className="transfer-muted">{keepsLineup ? 'Nothing to add here.' : 'Show Tracker has everything the package says about this show.'}</p>}
              <ul className="transfer-rows">
                {found.proposals.map((proposal) => {
                  const { label, from, to } = proposalWords(proposal)
                  return (
                    <li key={proposal.key} className="transfer-row">
                      <CheckboxField label={label} checked={choice.approved.includes(proposal.key)} onChange={(event) => tick(proposal.key, event.target.checked)}
                        description={(from || to) && <ValueChange from={from} to={to} />} />
                      {proposal.kind === 'poster' && (
                        <div className="import-posters">
                          {proposal.previous && isTrustedBlobUrl(proposal.previous) && <PosterPreview label="Now" url={proposal.previous} />}
                          <PosterPreview label="New" url={poster?.url ?? null} />
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              {keepsLineup && <p className="transfer-muted">The date of this show has passed, so its lineup and set times were not compared. To correct them, open the package under Import.</p>}
              {found.artistNotes.filter(({ message }) => !message.startsWith('Already')).map(({ name, message }) => <p key={name} className="transfer-muted">{name}: {message}</p>)}
            </DialogSection>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onEditPackage}>Edit entry</Button>
          <Button variant="outline" onClick={() => onSave(null)}>Not this show</Button>
          <Button disabled={!target} onClick={() => onSave(choice)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const NAMES = { ticket_url: 'Ticket link', ticket_provider: 'Ticketing', google_photos_url: 'Google Photos link', poster: 'Poster' } as const
const provider = (key: string | null) => (key ? getTicketProvider(key)?.name ?? key : '')
const clocks = ({ starts, ends, stage }: { starts: string; ends: string; stage: string }) => [`${clockLabel(starts.slice(11))}${ends ? ` to ${clockLabel(ends.slice(11))}` : ''}`, stage].filter(Boolean).join(', ')

/** One proposal in words: what it is, what stands there now and what would. Used here and in the summary. */
export function proposalWords(proposal: EnrichmentProposal): { label: string; from: string; to: string } {
  if (proposal.kind === 'artist') {
    const { entry, name, distinct } = proposal
    return { label: `Add ${name}`, from: '', to: [entry.billing === 'local' ? 'Local' : entry.billing === 'headliner' ? 'Headliner' : 'Support', entry.set_label, entry.starts && clocks(entry), distinct && 'another artist of this name is on the lineup'].filter(Boolean).join(', ') }
  }
  if (proposal.kind === 'set') return { label: `Set time of ${proposal.name}`, from: proposal.previous ? clocks(proposal.previous) : '', to: clocks(proposal.set) }
  if (proposal.kind === 'schedule') return { label: proposal.entry.kind === 'doors' ? 'Doors' : proposal.entry.label || 'Timetable entry', from: '', to: clocks(proposal.entry) }
  if (proposal.kind === 'poster') return { label: proposal.previous ? 'Replace the poster' : 'Poster', from: '', to: '' }
  const text = proposal.kind === 'ticket_provider' ? provider : (value: string | null) => value ?? ''
  return { label: NAMES[proposal.kind], from: text(proposal.previous), to: text(proposal.value) }
}

function PosterPreview({ label, url }: { label: string; url: string | null }) {
  if (!url) return null
  return (
    <figure>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small preview of a stored poster or of a local file */}
      <img src={url} alt={label === 'Now' ? 'The poster now' : 'The poster of the package'} />
      <figcaption>{label}</figcaption>
    </figure>
  )
}
