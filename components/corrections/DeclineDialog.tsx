'use client'

import { useState, type FormEvent } from 'react'
import { answerCorrection, TRY_AGAIN } from '@/components/corrections/useCorrectionWork'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { topicLabel, type AdminCorrection } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'

/** Declines a correction with a reason its members read. One about a deleted record is closed, with or without one. */
export function DeclineDialog({ correction, onClose, onDone }: { correction: AdminCorrection; onClose: () => void; onDone: (notified: number | null) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const { requests, gone } = correction
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!gone && !reason.trim()) return setMissing(true)
    setBusy(true)
    setError('')
    try { onDone(await answerCorrection(correction.id, 'declined', reason)) } catch (caught) { setError(failureText(caught, TRY_AGAIN)); setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <form onSubmit={submit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>{gone ? 'Close correction?' : 'Decline correction?'}</DialogTitle>
            <DialogDescription>{correction.record?.label ?? correction.record_label} · {topicLabel(correction.kind, correction.topic)}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label={gone ? 'Reason (optional)' : 'Reason'} required={!gone} error={missing ? 'Enter a reason.' : undefined}
              description={requests.length === 1 ? `Sent to ${requests[0].name}.` : `Sent to the ${requests.length} members who suggested this.`}>
              <Textarea rows={3} value={reason} maxLength={300} onChange={(event) => { setReason(event.target.value); setMissing(false) }} />
            </Field>
          </DialogBody>
          <DialogFooter error={error || undefined}>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy}>{gone ? 'Close correction' : 'Decline'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
