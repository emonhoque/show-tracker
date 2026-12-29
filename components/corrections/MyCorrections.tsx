'use client'

import { useState } from 'react'
import Link from '@/components/PressLink'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { CircleCheck } from 'lucide-react'
import { formatAdminDate } from '@/lib/admin-time'
import { recordHref, topicLabel, valueText, type CorrectionState, type OwnCorrection } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'
import { useLoad } from '@/lib/hooks/use-load'
import './corrections.css'

const STATES: Record<CorrectionState, { label: string; tone: 'info' | 'success' | 'neutral' }> = {
  open: { label: 'Open', tone: 'info' }, done: { label: 'Done', tone: 'success' }, declined: { label: 'Not taken over', tone: 'neutral' }, withdrawn: { label: 'Taken back', tone: 'neutral' },
}

async function readOwn(signal?: AbortSignal): Promise<OwnCorrection[]> {
  const response = await fetch('/api/corrections', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('load')
  return (await response.json() as { corrections: OwnCorrection[] }).corrections
}

/** Settings, Your corrections (V2.3.6, FT-0408): what the member reported, what became of it, and taking back what is still open. */
export function MyCorrections() {
  const { showToast } = useToast()
  const { load, reload, setData } = useLoad(readOwn)
  const [taking, setTaking] = useState<OwnCorrection | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (load.phase === 'loading') return <div role="status" aria-label="Loading your corrections" className="settings-skeleton"><Skeleton className="h-24 rounded-card" /><Skeleton className="h-24 rounded-card" /></div>
  if (load.phase !== 'ready') return <ErrorState title="Your corrections could not be read" description="Check your connection and try again." onRetry={reload} />
  if (!load.data.length) return <EmptyState plain icon={CircleCheck} title="Nothing reported" description="When something about a show, an artist, a venue or a group is wrong, choose “Something wrong?” in its menu." />
  const withdraw = async () => {
    if (!taking) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/corrections/${taking.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error || 'Could not be taken back. Try again.')
      setData((all) => all.map((one) => (one.id === taking.id ? { ...one, state: 'withdrawn', answered_at: new Date().toISOString() } : one)))
      setTaking(null)
      showToast({ title: 'Taken back', type: 'success', duration: 3000 })
    } catch (caught) { setError(failureText(caught, 'Could not be taken back. Try again.')) } finally { setBusy(false) }
  }
  return (
    <>
      <ul className="correction-list">
        {load.data.map((one) => {
          const href = recordHref(one.kind, one.record), state = STATES[one.state], proposed = one.topic === 'duplicate' ? one.other?.label ?? null : valueText(one.proposed)
          return (
            <li key={one.id} className="correction">
              <div className="correction-head">
                <div>
                  <h3>{href ? <Link href={href}>{one.record!.label}</Link> : one.record_label}</h3>
                  <p>{topicLabel(one.kind, one.topic)} · {formatAdminDate(one.created_at)}</p>
                </div>
                <div className="correction-badges"><Badge variant={state.tone}>{state.label}</Badge></div>
              </div>
              {(proposed || one.note || one.reason) && (
                <dl className="correction-values">
                  {proposed && <div><dt>{one.topic === 'duplicate' ? 'The same as' : 'It should be'}</dt><dd>{proposed}</dd></div>}
                  {one.note && <div><dt>Your note</dt><dd className="correction-quote">{one.note}</dd></div>}
                  {one.reason && <div><dt>Answer</dt><dd className="correction-quote">{one.reason}</dd></div>}
                </dl>
              )}
              {one.state === 'open' && <div className="correction-actions"><Button type="button" variant="outline" onClick={() => { setError(''); setTaking(one) }}>Take back<span className="sr-only">: {one.record_label}</span></Button></div>}
            </li>
          )
        })}
      </ul>
      <ConfirmDialog open={taking !== null} onOpenChange={(open) => { if (!open) setTaking(null) }} title="Take this back?" tone="default"
        description={taking ? `Administrators no longer see that you reported ${taking.record_label}.` : ''} confirmLabel="Take back" loadingLabel="Taking back…" loading={busy} error={error}
        onConfirm={() => void withdraw()} />
    </>
  )
}
