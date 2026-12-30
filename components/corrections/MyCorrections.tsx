'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { MessageCircleWarning } from 'lucide-react'
import { CorrectionValueText } from '@/components/corrections/CorrectionValues'
import { readOwnCorrections, withdrawCorrection } from '@/components/corrections/own'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { IdentityThumb } from '@/components/ui/identity-row'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminDate } from '@/lib/admin-time'
import { recordHref, STATE_LABELS, topicLabel, type OwnCorrection } from '@/lib/corrections'
import { useLoad } from '@/lib/hooks/use-load'
import './corrections.css'

/** Settings, Your corrections (V2.3.6, FT-0408): what the member suggested, what came of it, and withdrawing what is still pending. */
export function MyCorrections() {
  const { showToast } = useToast()
  const { load, reload, setData } = useLoad(readOwnCorrections)
  const [taking, setTaking] = useState<OwnCorrection | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (load.phase === 'loading') return <div role="status" aria-label="Loading your corrections" className="settings-skeleton"><Skeleton className="h-24 rounded-card" /><Skeleton className="h-24 rounded-card" /></div>
  if (load.phase !== 'ready') return <ErrorState title="Could not load your corrections" description="Check your connection and try again." onRetry={reload} />
  if (!load.data.length) return <EmptyState plain icon={MessageCircleWarning} title="No corrections yet" description="Choose “Suggest a correction” in the menu of a show, artist, venue or group." />
  const withdraw = async () => {
    if (!taking) return
    setBusy(true)
    const problem = await withdrawCorrection(taking.id)
    setBusy(false)
    if (problem) return setError(problem)
    setData((all) => all.map((one) => (one.id === taking.id ? { ...one, state: 'withdrawn', answered_at: new Date().toISOString() } : one)))
    setOpen(false)
    showToast({ title: 'Correction withdrawn', type: 'success', duration: 4000, about: taking.id })
  }
  const ask = (one: OwnCorrection) => { setError(''); setTaking(one); setOpen(true) }
  const pending = load.data.filter((one) => one.state === 'open'), reviewed = load.data.filter((one) => one.state !== 'open')
  return (
    <>
      <div className="correction-history">
        {pending.length > 0 && <History title={STATE_LABELS.open} corrections={pending} onWithdraw={ask} />}
        {reviewed.length > 0 && <History title="Reviewed" corrections={reviewed} />}
      </div>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Withdraw correction?" tone="default"
        description={taking ? `${taking.record_label} · ${topicLabel(taking.kind, taking.topic)}` : ''} confirmLabel="Withdraw" loadingLabel="Withdrawing…" loading={busy} error={error}
        onConfirm={() => void withdraw()} />
    </>
  )
}

function History({ title, corrections, onWithdraw }: { title: string; corrections: OwnCorrection[]; onWithdraw?: (one: OwnCorrection) => void }) {
  const id = `corrections-${title.toLowerCase()}`
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}<span>{corrections.length}</span></h3>
      <ul className="correction-group">
        {corrections.map((one) => {
          const href = recordHref(one.kind, one.record)
          return (
            <li key={one.id} className="correction-own">
              <IdentityThumb src={one.record?.image_url} kind={one.kind} size={40} />
              <div>
                <div>
                  <h4>{href ? <Link href={href}>{one.record!.label}</Link> : one.record_label}</h4>
                  <p className="correction-sub">{topicLabel(one.kind, one.topic)} · {formatAdminDate(one.created_at)}</p>
                </div>
                <div>
                  {one.topic === 'duplicate' ? one.other && <p>Same as {one.other.label}</p> : one.proposed && <p className="correction-value"><CorrectionValueText topic={one.topic} value={one.proposed} /></p>}
                  {one.note && <p className="correction-quote">{one.note}</p>}
                  {one.reason && <p className="correction-reason"><b>Reason:</b> <span className="correction-quote">{one.reason}</span></p>}
                </div>
              </div>
              {onWithdraw ? <Button type="button" variant="outline" size="sm" onClick={() => onWithdraw(one)}>Withdraw<span className="sr-only">: {one.record_label}</span></Button>
                : <Badge variant={one.state === 'done' ? 'success' : 'neutral'}>{STATE_LABELS[one.state]}</Badge>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
