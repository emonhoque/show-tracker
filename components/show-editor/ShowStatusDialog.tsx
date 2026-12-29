'use client'

// An administrator postpones, cancels, reschedules or restores a show (V2.3.4, FT-0293). One question with what each answer does; a show in the
// past first says what the answer changes for members, in the words of every other correction. Nothing is deleted by any of it.
import { useState } from 'react'
import { CorrectionEffect } from '@/components/admin/MemberEffect'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import { failureText } from '@/lib/failure-text'
import { hasShowStarted } from '@/lib/attendance'
import { STATUS_ACTIONS, type StatusAction, type StatusShow } from '@/lib/show-editor/status-actions'
import { withoutSeconds } from '@/lib/show-start-times'
import { formatShowClock, formatUserTime, showClockOf } from '@/lib/time'
import './show-editor.css'

export function ShowStatusDialog({ show, open, onOpenChange, onSaved }: {
  show: StatusShow
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the words for the message that it is done. */
  onSaved: (done: string) => void
}) {
  const choices = STATUS_ACTIONS.filter((choice) => choice.offered(show))
  const [action, setAction] = useState<StatusAction | null>(null)
  const [date, setDate] = useState(show.lifecycle_status === 'postponed' ? '' : showClockOf(show.date_time, show.venue_time_zone).date)
  const [time, setTime] = useState(withoutSeconds(show.time_local).padStart(5, '0'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [effect, setEffect] = useState<{ value: ImportEffect; again?: string } | null>(null)
  const chosen = choices.find((choice) => choice.value === action)
  const incomplete = !chosen || (action === 'reschedule' && (!date || !time))

  const choose = (value: StatusAction) => { setAction(value); setError(''); setEffect(null) }
  const save = async () => {
    if (!chosen || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/shows/${show.id}/lifecycle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action, expected: { lifecycle_status: show.lifecycle_status ?? null, date_time: show.date_time },
          ...(action === 'reschedule' ? { date_local: date, time_local: time } : {}), ...(effect ? { effect_print: effect.value.print } : {}),
        }),
      })
      if (!response.ok) {
        const answer = await response.json().catch(() => ({})) as { error?: string; effect?: ImportEffect }
        if (response.status === 409 && answer.effect) return setEffect({ value: answer.effect, again: effect ? answer.error : undefined })
        throw new Error(answer.error || 'Could not change the show')
      }
      onOpenChange(false)
      onSaved(chosen.done)
    } catch (failure) {
      setError(failureText(failure, 'Could not change the show'))
    } finally {
      setBusy(false)
    }
  }

  const clock = formatShowClock(show.date_time, show.time_local, show.venue_time_zone)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="confirm" busy={busy}>
        <DialogHeader>
          <DialogTitle>{effect ? 'What changes for members' : 'Postpone, cancel or move'}</DialogTitle>
          <DialogDescription>
            <strong>{show.title}</strong>, {formatUserTime(show.date_time, '', show.venue_time_zone)}{clock && `, ${clock}`} <ShowStatusBadge show={show} />
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="show-editor-stack">
            {effect ? (
              <>
                {effect.again && <Alert tone="warning">{effect.again}</Alert>}
                <CorrectionEffect effect={effect.value} />
              </>
            ) : (
              <>
                <fieldset className="show-status-choices" disabled={busy}>
                  <legend className="sr-only">What happens to the show</legend>
                  {choices.map((choice) => (
                    <label key={choice.value} data-focus-proxy="" data-state={action === choice.value ? 'active' : undefined}>
                      <input type="radio" name="show-status" value={choice.value} checked={action === choice.value} onChange={() => choose(choice.value)} />
                      <span><strong>{choice.label}</strong><small>{choice.effect(show, hasShowStarted(show.date_time))}</small></span>
                    </label>
                  ))}
                </fieldset>
                {action === 'reschedule' && (
                  <div className="show-editor-pair">
                    <Field label="New date" required><Input type="date" value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} /></Field>
                    <Field label="Start time" required description="The clock at the venue"><Input type="time" value={time} onChange={(event) => setTime(event.target.value)} disabled={busy} /></Field>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">Answers, tickets, expenses, notes and photos stay with the show, whatever you choose.</p>
              </>
            )}
          </div>
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={() => (effect ? setEffect(null) : onOpenChange(false))} disabled={busy}>{effect ? 'Back' : 'Close'}</Button>
          <Button type="button" variant={action === 'cancel' ? 'destructive' : 'default'} onClick={() => void save()} disabled={incomplete} loading={busy}>{chosen?.button ?? 'Choose what happens'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
