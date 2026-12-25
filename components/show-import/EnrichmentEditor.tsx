'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogSection, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { getTicketProvider } from '@/lib/ticket-providers'
import { showPath } from '@/lib/show-share'
import type { LoadedPoster } from '@/lib/show-import/client'
import { describeEnrichment, type EnrichmentChoice, type EnrichmentProposal } from '@/lib/show-import/enrichment'
import type { ReviewContext, ShowDraft } from '@/lib/show-import/review'
import { formatImportDate, formatImportTime } from './ShowList'

export function EnrichmentEditor({ show, context, initial, suggested, poster, onSave, onClose, onCloseAutoFocus }: {
  show: ShowDraft
  context: ReviewContext
  initial?: EnrichmentChoice
  suggested?: string
  poster: LoadedPoster | null
  onSave: (choice: EnrichmentChoice | null) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const [opened] = useState<EnrichmentChoice>(initial ?? { targetId: suggested ?? '', approved: [], flagsChecked: false })
  const [choice, setChoice] = useState(opened)
  const [discardOpen, setDiscardOpen] = useState(false)
  const chosen = (value: EnrichmentChoice) => JSON.stringify([value.targetId, [...value.approved].sort(), value.flagsChecked])
  const requestClose = () => { if (chosen(choice) !== chosen(opened)) setDiscardOpen(true); else onClose() }
  const candidates = context.resolved.shows.filter((entry) => entry.date === show.date && entry.enrichment)
  const target = candidates.find((item) => item.id === choice.targetId)
  const details = target ? describeEnrichment(context, show, target) : null
  const toggle = (key: string, checked: boolean) => setChoice((current) => ({
    ...current,
    approved: checked ? [...new Set([...current.approved, key])] : current.approved.filter((saved) => saved !== key),
  }))
  const acceptSafe = () => {
    const safe = details?.proposals.filter(({ review }) => !review).map(({ key }) => key) ?? []
    setChoice((current) => ({ ...current, approved: [...new Set([...current.approved, ...safe])] }))
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
      <DialogContent size="complex" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Update an existing show</DialogTitle>
          <DialogDescription>{show.title} · {formatImportDate(show.date)}. Choose the existing show and review the proposed additions.</DialogDescription>
        </DialogHeader>
        <DialogBody className="import-editor">
          <Field label="Existing show">
            <NativeSelect value={choice.targetId} onChange={(event) => setChoice({ targetId: event.target.value, approved: [], flagsChecked: false })}>
              <option value="">Choose a show</option>
              {candidates.map((item) => <option key={item.id} value={item.id}>
                {item.title} · {formatImportTime(item.time_local)} · {item.venue}, {item.city}
              </option>)}
            </NativeSelect>
          </Field>
          {candidates.length === 0 && <Alert tone="info">No shows were found on this date. Check the date in the package details.</Alert>}
          {target && details && (
            <>
              <Link className="import-link" href={showPath(target)} target="_blank" rel="noreferrer">Open {target.title}</Link>
              {details.past && show.lineup.length > 0 && <Alert tone="info">This show has started. Bulk Import can still change its poster or ticket information.</Alert>}
              {show.review_flags.length > 0 && (
                <DialogSection title="Package review flags">
                  <ul className="import-issue-list">{show.review_flags.map((flag, i) => <li key={i}>{flag}</li>)}</ul>
                  <CheckboxField label="I have checked these points" checked={choice.flagsChecked}
                    onChange={(event) => setChoice({ ...choice, flagsChecked: event.target.checked })} />
                </DialogSection>
              )}
              <DialogSection title="Proposed changes">
                {details.proposals.some(({ review }) => !review)
                  && <Button type="button" variant="outline" size="sm" onClick={acceptSafe}>Select non-conflicting additions</Button>}
                {!details.proposals.length && <p className="import-muted">There are no changes to apply to this show.</p>}
                <ul className="import-issues">
                  {details.proposals.map((proposal) => (
                    <li key={proposal.key}>
                      <CheckboxField label={proposalLabel(proposal)} checked={choice.approved.includes(proposal.key)}
                        onChange={(event) => toggle(proposal.key, event.target.checked)} />
                      {proposal.kind === 'poster' && (
                        <div className="import-editor-grid import-enrichment-pair">
                          <PosterPreview label="Current poster" url={isTrustedBlobUrl(target.poster_url) ? target.poster_url : null} />
                          <PosterPreview label="Proposed poster" url={poster?.url ?? null} />
                        </div>
                      )}
                      {(proposal.kind === 'ticket_url' || proposal.kind === 'ticket_provider') && (
                        <dl className="import-editor-grid import-enrichment-pair">
                          <div><dt>Current</dt><dd>{ticketValue(proposal.kind, proposal.previous) || 'None'}</dd></div>
                          <div><dt>Proposed</dt><dd>{ticketValue(proposal.kind, proposal.value)}</dd></div>
                        </dl>
                      )}
                    </li>
                  ))}
                </ul>
                {target.artists.length > 0 && <p className="import-muted">Existing lineup: {target.artists.map((artist) => artist.name).join(', ')}</p>}
                {details.artistNotes.map(({ name, message }, i) => <p key={i} className="import-muted">{name} · {message}</p>)}
                {show.poster && !poster && <p className="import-muted">The package poster is missing or unreadable. Choose a replacement in Review package details.</p>}
              </DialogSection>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={requestClose}>Cancel</Button>
          {initial && <Button variant="outline" onClick={() => onSave(null)}>Clear match</Button>}
          <Button onClick={() => onSave(choice)} disabled={!target || (show.review_flags.length > 0 && !choice.flagsChecked)}>Done</Button>
        </DialogFooter>
        <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="show" onDiscard={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function proposalLabel(proposal: EnrichmentProposal) {
  if (proposal.kind === 'artist') {
    return `Add ${proposal.name} as ${proposal.entry.billing === 'local' ? 'local support' : proposal.entry.billing}${proposal.distinct ? ' (different artist with the same billed name)' : ''}`
  }
  const label = { poster: 'poster', ticket_url: 'ticket link', ticket_provider: 'ticket provider' }[proposal.kind]
  return `${proposal.previous ? 'Replace' : 'Add'} ${label}`
}

function ticketValue(kind: 'ticket_url' | 'ticket_provider', value: string | null) {
  return kind === 'ticket_provider' ? getTicketProvider(value)?.name ?? value : value
}

function PosterPreview({ label, url }: { label: string; url: string | null }) {
  return <figure className="import-enrichment-poster">
    <figcaption className="import-muted">{label}</figcaption>
    {/* eslint-disable-next-line @next/next/no-img-element -- a small preview of a trusted object or a local upload */}
    {url ? <img src={url} alt={label} /> : <p className="import-muted">No preview available</p>}
  </figure>
}
