'use client'

import { useCallback, useState, type FormEvent } from 'react'
import { CircleCheck } from 'lucide-react'
import { AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { CorrectionValues, OutsideLink } from '@/components/corrections/CorrectionValues'
import { answerCorrection, readCorrections, TRY_AGAIN } from '@/components/corrections/useCorrectionWork'
import { openCorrectionsChanged } from '@/components/corrections/useOpenCorrections'
import Link from '@/components/PressLink'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { IdentityThumb } from '@/components/ui/identity-row'
import { Textarea } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
import { answersFor, changedSince, editorHref, KIND_LABELS, recordHref, topicLabel, type AdminCorrection, type CorrectionKind } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'
import { useLoad } from '@/lib/hooks/use-load'
import '@/components/corrections/corrections.css'

type View = 'open' | 'answered'

/**
 * Administration, Corrections (V2.3.6, FT-0408): what members report as wrong, the oldest first, the same proposal for the same record as one row. A
 * delegate sees the kinds of record they manage. There is no conversation, no assignment and no deadline.
 */
export function CorrectionsAdmin() {
  const { showToast } = useToast()
  const [view, setView] = useState<View>('open')
  const [kind, setKind] = useState<CorrectionKind | null>(null)
  const read = useCallback((signal: AbortSignal) => readCorrections({ state: view, ...(kind ? { kind } : {}) }, signal), [view, kind])
  const { load, reload } = useLoad(read)
  const [declining, setDeclining] = useState<AdminCorrection | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  // The kinds stay on screen while another filter loads.
  const [kinds, setKinds] = useState<CorrectionKind[]>([])
  const page = load.phase === 'ready' ? load.data : null
  if (page && page.kinds.join() !== kinds.join()) setKinds(page.kinds)

  const answered = (correction: AdminCorrection, text: string) => {
    showToast({ title: text, description: `${correction.requests.length === 1 ? correction.requests[0].name : `${correction.requests.length} members`} can read it in Settings.`, type: 'success', duration: 4000 })
    openCorrectionsChanged()
    reload()
  }
  const right = async (correction: AdminCorrection) => {
    setBusy(correction.id)
    setError(null)
    try { await answerCorrection(correction.id, 'done'); answered(correction, 'Marked as done') }
    catch (caught) { setError({ id: correction.id, text: failureText(caught, TRY_AGAIN) }) } finally { setBusy(null) }
  }

  return (
    <AdminWorkspaceLayout section="corrections" title="Corrections" description="What members report as wrong. Nothing changes until somebody saves it in the editor.">
      <div className="admin-directory-page">
        <AdminPageViews>
          <SegmentedControl label="Corrections" value={view} onValueChange={setView} options={[{ value: 'open', label: 'Open' }, { value: 'answered', label: 'Answered' }]} />
        </AdminPageViews>
        {kinds.length > 1 && (
          <ChipGroup label="Kind of record">
            <FilterChip selected={kind === null} onClick={() => setKind(null)}>All</FilterChip>
            {kinds.map((one) => <FilterChip key={one} selected={kind === one} onClick={() => setKind(kind === one ? null : one)}>{KIND_LABELS[one].many}</FilterChip>)}
          </ChipGroup>
        )}
        {load.phase === 'loading' ? <AdminRecordsLoading label="Loading corrections" />
          : load.phase === 'error' || !page ? <ErrorState title="Could not read the corrections" description="Check your connection and try again." onRetry={reload} />
            : page.corrections.length === 0 ? <EmptyState plain icon={CircleCheck} title={view === 'open' ? 'Nothing is waiting' : 'Nothing was answered yet'} description={view === 'open' ? 'When a member reports something, it is here.' : undefined} />
              : (
                <>
                  <p className="admin-directory-count" role="status">{page.total} {page.total === 1 ? 'correction' : 'corrections'}{page.total > page.corrections.length && `, the first ${page.corrections.length} are shown`}</p>
                  <ul className="correction-list">
                    {page.corrections.map((one) => (
                      <CorrectionRow key={one.id} correction={one} busy={busy === one.id} error={error?.id === one.id ? error.text : ''} onRight={() => void right(one)} onDecline={() => setDeclining(one)} />
                    ))}
                  </ul>
                </>
              )}
      </div>
      {declining && <DeclineDialog correction={declining} onClose={() => setDeclining(null)} onDone={() => { const one = declining; setDeclining(null); answered(one, 'Declined') }} />}
    </AdminWorkspaceLayout>
  )
}

/** What tells records of one name apart; the day of a show comes as a plain date. */
const detailText = (detail: string | null | undefined) => (detail && /^\d{4}-\d{2}-\d{2}$/.test(detail) ? formatAdminDate(`${detail}T12:00:00Z`) : detail)

function CorrectionRow({ correction, busy, error, onRight, onDecline }: { correction: AdminCorrection; busy: boolean; error: string; onRight: () => void; onDecline: () => void }) {
  const { kind, topic, record, state, requests } = correction
  const label = record?.label ?? correction.record_label
  const href = recordHref(kind, record), editor = editorHref(correction), can = answersFor(correction)
  return (
    <li className="correction">
      <div className="correction-head">
        <IdentityThumb src={record?.image_url} kind={kind} size={40} />
        <div>
          <h3>{href ? <Link href={href}>{label}</Link> : label}</h3>
          <p>{[KIND_LABELS[kind].one, detailText(record?.detail), topicLabel(kind, topic)].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="correction-badges">
          {correction.gone && <Badge variant="warning">Record is gone</Badge>}
          {correction.recycled && <Badge variant="warning">In the recycling bin</Badge>}
          {state === 'open' && !correction.met && changedSince(correction) && <Badge variant="warning">Changed since</Badge>}
          {state === 'open' && correction.met && !correction.gone && <Badge variant="success">Already right</Badge>}
          {state === 'done' && <Badge variant="success">Done</Badge>}
          {state === 'declined' && <Badge variant="neutral">Declined</Badge>}
        </div>
      </div>
      {!correction.gone && <CorrectionValues correction={correction} />}
      <ul className="correction-people">
        {requests.map((asked) => (
          <li key={asked.id}>
            <Avatar name={asked.name} url={asked.avatar_url} size={24} className="text-[0.625rem]" />
            <div>
              <span><b>{asked.name}</b>, <time dateTime={asked.created_at} title={formatAdminTimestamp(asked.created_at)}>{formatAdminDate(asked.created_at)}</time></span>
              {asked.note && <q>{asked.note}</q>}
              {asked.source_url && <OutsideLink href={asked.source_url} />}
            </div>
          </li>
        ))}
      </ul>
      {state !== 'open' && <p className="text-xs text-muted-foreground">{state === 'done' ? 'Done' : 'Declined'} by {correction.answered_by ?? 'a former administrator'}, {formatAdminDate(correction.answered_at)}{correction.reason && <>. <q className="correction-quote">{correction.reason}</q></>}</p>}
      {state === 'open' && (
        <div className="correction-actions">
          {can.edit && editor && <Button asChild><Link href={editor}>{kind === 'show' || (kind === 'group' && topic !== 'duplicate') ? 'Open the page' : 'Open in editor'}<span className="sr-only">: {label}</span></Link></Button>}
          {can.right && <Button type="button" loading={busy} onClick={onRight}>{topic === 'delete' ? 'It is gone' : 'Already right'}<span className="sr-only">: {label}</span></Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={onDecline}>{correction.gone && !can.right ? 'Close' : 'Decline'}<span className="sr-only">: {label}</span></Button>
        </div>
      )}
      {error && <p role="alert" className="settings-error">{error}</p>}
    </li>
  )
}

function DeclineDialog({ correction, onClose, onDone }: { correction: AdminCorrection; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const who = correction.requests.length === 1 ? correction.requests[0].name : `These ${correction.requests.length} members`
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!correction.gone && !reason.trim()) return setError('Give a short reason.')
    setBusy(true)
    setError('')
    try { await answerCorrection(correction.id, 'declined', reason); onDone() } catch (caught) { setError(failureText(caught, TRY_AGAIN)); setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <form onSubmit={submit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>{correction.gone ? 'Close this correction?' : 'Decline this correction?'}</DialogTitle>
            <DialogDescription>{correction.record?.label ?? correction.record_label}. Nothing about it changes.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Reason" required={!correction.gone} description={`${who} will read this.${correction.gone ? ' Left empty, it says that the record no longer exists.' : ''}`}>
              <Textarea rows={3} value={reason} maxLength={300} onChange={(event) => { setReason(event.target.value); setError('') }} />
            </Field>
          </DialogBody>
          <DialogFooter error={error || undefined}>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy}>{busy ? 'Saving…' : correction.gone ? 'Close' : 'Decline'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
