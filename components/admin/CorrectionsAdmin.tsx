'use client'

import { useCallback, useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { CorrectionValues, OutsideLink } from '@/components/corrections/CorrectionValues'
import { DeclineDialog } from '@/components/corrections/DeclineDialog'
import { answerCorrection, readCorrections, TRY_AGAIN } from '@/components/corrections/useCorrectionWork'
import { openCorrectionsChanged } from '@/components/corrections/useOpenCorrections'
import Link from '@/components/PressLink'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { IdentityThumb } from '@/components/ui/identity-row'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminDate, formatAdminTimestamp } from '@/lib/admin-time'
import { answersFor, changedSince, editorHref, KIND_LABELS, recordHref, STATE_LABELS, topicLabel, type AdminCorrection, type CorrectionKind } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'
import { useLoad } from '@/lib/hooks/use-load'
import '@/components/corrections/corrections.css'

type View = 'open' | 'answered'

/**
 * Administration, Corrections (V2.3.6, FT-0408): what members suggest, the oldest first, the same suggestion for the same record as one row. A
 * delegate sees the kinds of record they manage. There is no conversation, no assignment and no deadline.
 */
export function CorrectionsAdmin() {
  const { showToast } = useToast()
  const [view, setView] = useState<View>('open')
  const [kind, setKind] = useState<CorrectionKind | null>(null)
  // One answer holds them all until there are more than it can carry; only then a kind is asked for by itself.
  const [split, setSplit] = useState(false)
  const asked = split ? kind : null
  const read = useCallback((signal: AbortSignal) => readCorrections({ state: view, ...(asked ? { kind: asked } : {}) }, signal), [view, asked])
  const { load, reload } = useLoad(read)
  const [declining, setDeclining] = useState<AdminCorrection | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  // The kinds stay on screen while another view loads.
  const [kinds, setKinds] = useState<CorrectionKind[]>([])
  const page = load.phase === 'ready' ? load.data : null
  if (page && page.kinds.join() !== kinds.join()) setKinds(page.kinds)
  const more = page ? page.total > page.corrections.length : false
  if (more && !split) setSplit(true)
  const rows = page?.corrections.filter((one) => !kind || one.kind === kind) ?? []
  const count = (one: CorrectionKind) => (page && !split && view === 'open' ? page.corrections.filter((row) => row.kind === one).length : 0)

  const reviewed = (state: 'done' | 'declined', notified: number) => {
    showToast({ title: `Correction ${STATE_LABELS[state].toLowerCase()}`, description: `${notified} ${notified === 1 ? 'member' : 'members'} notified.`, type: 'success', duration: 4000 })
    openCorrectionsChanged()
    reload()
  }
  const resolve = async (correction: AdminCorrection) => {
    setBusy(correction.id)
    setError(null)
    try { reviewed('done', await answerCorrection(correction.id, 'done')) }
    catch (caught) { setError({ id: correction.id, text: failureText(caught, TRY_AGAIN) }) } finally { setBusy(null) }
  }

  return (
    <AdminWorkspaceLayout section="corrections" title="Corrections" description="Review corrections suggested by members.">
      <div className="admin-directory-page">
        <AdminPageViews>
          <SegmentedControl label="Corrections" value={view} onValueChange={setView} options={[{ value: 'open', label: STATE_LABELS.open }, { value: 'answered', label: 'Reviewed' }]} />
        </AdminPageViews>
        {kinds.length > 1 && (
          <ChipGroup label="Type">
            <FilterChip selected={kind === null} onClick={() => setKind(null)}>All</FilterChip>
            {kinds.map((one) => <FilterChip key={one} selected={kind === one} onClick={() => setKind(kind === one ? null : one)}>{KIND_LABELS[one].many}{count(one) > 0 && ` (${count(one)})`}</FilterChip>)}
          </ChipGroup>
        )}
        {load.phase === 'loading' ? <AdminRecordsLoading label="Loading corrections" />
          : load.phase === 'error' || !page ? <ErrorState title="Could not load corrections" description="Check your connection and try again." onRetry={reload} />
            : rows.length === 0 ? <EmptyState plain icon={CircleCheck} title={view === 'open' ? 'No pending corrections' : 'No reviewed corrections'} description={view === 'open' && !kind ? 'Corrections suggested by members appear here.' : undefined} />
              : (
                <>
                  {more && <p className="admin-directory-count" role="status">Showing {page.corrections.length} of {page.total}</p>}
                  <ul className="correction-group">
                    {rows.map((one) => (view === 'open'
                      ? <PendingRow key={one.id} correction={one} busy={busy === one.id} error={error?.id === one.id ? error.text : ''} onResolve={() => void resolve(one)} onDecline={() => setDeclining(one)} />
                      : <ReviewedRow key={one.id} correction={one} />))}
                  </ul>
                </>
              )}
      </div>
      {declining && <DeclineDialog correction={declining} onClose={() => setDeclining(null)} onDone={(notified) => { setDeclining(null); reviewed('declined', notified) }} />}
    </AdminWorkspaceLayout>
  )
}

/** What tells records of one name apart; the day of a show comes as a plain date. */
const detailText = (detail: string | null | undefined) => (detail && /^\d{4}-\d{2}-\d{2}$/.test(detail) ? formatAdminDate(`${detail}T12:00:00Z`) : detail)

function Subject({ correction, children }: { correction: AdminCorrection; children?: React.ReactNode }) {
  const { kind, record } = correction
  const label = record?.label ?? correction.record_label, href = recordHref(kind, record)
  return (
    <div className="correction-subject">
      <IdentityThumb src={record?.image_url} kind={kind} size={40} />
      <div>
        <h3>{href ? <Link href={href}>{label}</Link> : label}</h3>
        <p className="correction-sub">{[KIND_LABELS[kind].one, detailText(record?.detail)].filter(Boolean).join(' · ')}</p>
        {children}
      </div>
    </div>
  )
}

function People({ requests }: Pick<AdminCorrection, 'requests'>) {
  return (
    <ul className="correction-people">
      {requests.map((asked) => (
        <li key={asked.id}>
          <Avatar name={asked.name} url={asked.avatar_url} size={24} className="text-[0.625rem]" />
          <div>
            <span><b>{asked.name}</b> <time dateTime={asked.created_at} title={formatAdminTimestamp(asked.created_at)}>{formatAdminDate(asked.created_at)}</time></span>
            {asked.note && <q>{asked.note}</q>}
            {asked.source_url && <OutsideLink href={asked.source_url} />}
          </div>
        </li>
      ))}
    </ul>
  )
}

function PendingRow({ correction, busy, error, onResolve, onDecline }: { correction: AdminCorrection; busy: boolean; error: string; onResolve: () => void; onDecline: () => void }) {
  const { topic, record, requests, gone, recycled, met } = correction
  const label = record?.label ?? correction.record_label
  const editor = editorHref(correction), can = answersFor(correction)
  return (
    <li className="correction-row">
      <Subject correction={correction}>
        {gone ? <Badge variant="warning">Record deleted</Badge>
          : recycled ? <Badge variant="warning">In the recycling bin</Badge>
            : met ? <Badge variant="success">Already updated</Badge>
              : changedSince(correction) && <Badge variant="warning">Changed since sent</Badge>}
      </Subject>
      {gone ? <dl className="correction-values"><div><dt>Field</dt><dd>{topicLabel(correction.kind, topic)}</dd></div></dl> : <CorrectionValues correction={correction} withField />}
      <People requests={requests} />
      <div className="correction-actions">
        {can.edit && editor && <Button asChild size="sm"><Link href={editor}>Review<span className="sr-only">: {label}</span></Link></Button>}
        {can.right && <Button type="button" size="sm" loading={busy} onClick={onResolve}>Resolve<span className="sr-only">: {label}</span></Button>}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onDecline}>{gone && !can.right ? 'Close' : 'Decline'}<span className="sr-only">: {label}</span></Button>
      </div>
      {error && <p role="alert" className="settings-error">{error}</p>}
    </li>
  )
}

function ReviewedRow({ correction }: { correction: AdminCorrection }) {
  const { state, requests, gone, topic, kind, answered_by, answered_at, reason } = correction
  return (
    <li className="correction-row" data-reviewed="">
      <Subject correction={correction} />
      <div className="correction-outcome">
        {gone ? <dl className="correction-values"><div><dt>Field</dt><dd>{topicLabel(kind, topic)}</dd></div></dl> : <CorrectionValues correction={correction} withField />}
        {reason && <p className="correction-reason"><b>Reason:</b> <span className="correction-quote">{reason}</span></p>}
      </div>
      <People requests={requests} />
      <div className="correction-verdict">
        <Badge variant={state === 'done' ? 'success' : 'neutral'}>{STATE_LABELS[state]}</Badge>
        <small>{answered_by ?? 'Former administrator'}, <time dateTime={answered_at ?? undefined}>{formatAdminDate(answered_at)}</time></small>
      </div>
    </li>
  )
}
