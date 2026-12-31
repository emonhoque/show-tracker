'use client'

import { useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { deletionDay, type DeletionHold } from '@/lib/accounts/status'
import { accountErrors } from '@/lib/accounts/words'
import { liftSuspension, releaseMemberDeletion, scheduleMemberDeletion, sendPasswordReset, stopDeletionForMember, stopMemberDeletion, suspendMember, type AdminAccountOutcome } from './account-actions'

export type AccountStep = 'suspend' | 'lift' | 'delete' | 'stop' | 'stop_for_member' | 'release' | 'reset'
/** `deletion`: the one that is planned already, if any. */
export type AccountTarget = { step: AccountStep; id: string; name: string; username: string | null; deletion?: { byMember: boolean; held: DeletionHold | null; locked: boolean } }

const DAYS = 14 * 24 * 60 * 60 * 1000

/** One decision about one member: who, what happens, and whether it can be taken back. The database decides whether it is allowed. */
export function MemberAccountDialog({ target, onClose, onDone }: { target: AccountTarget; onClose: () => void; onDone: (message: string, emailed: boolean, note?: string) => void }) {
  const { step, id, name, deletion } = target
  const confirmWith = target.username ?? name
  const [due] = useState(() => deletionDay(new Date(Date.now() + DAYS)))
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [busy, start] = useTransition()

  const steps: Record<AccountStep, { title: string; about: ReactNode; action: string; busy: string; danger?: boolean; done: string; run: () => Promise<AdminAccountOutcome> }> = {
    suspend: { title: `Suspend ${name}?`, about: 'They’re signed out everywhere right away and can’t sign in. Nothing is deleted, and you can lift it at any time. They get an email and can appeal.' + (deletion ? ' Their planned deletion goes on hold until a full administrator reviews it.' : ''),
      action: 'Suspend', busy: 'Suspending…', danger: true, done: `${name} is suspended`, run: () => suspendMember({ userId: id, reason }) },
    lift: { title: `Lift ${name}’s suspension?`, about: deletion ? 'They can sign in again. Their account is still scheduled to be deleted, at least 7 days from now. They get an email, and an open appeal is closed.' : 'They can sign in again and find everything as they left it. They get an email, and an open appeal is closed.',
      action: 'Lift suspension', busy: 'Lifting…', done: `${name} can sign in again`, run: () => liftSuspension(id) },
    delete: { title: `Delete ${name}’s account?`, about: <>It would be deleted on <b className="font-semibold text-foreground">{due}</b>. Until then they can only download their data or appeal, other members can’t see them, and any full administrator can stop it. They get an email.</>,
      action: 'Schedule deletion', busy: 'Scheduling…', danger: true, done: `${name}’s account will be deleted`, run: () => scheduleMemberDeletion({ userId: id, confirm: typed, reason }) },
    stop: { title: `Stop deleting ${name}’s account?`, about: 'They get everything back as it was, and other members see them again. They get an email, and an open appeal is closed.',
      action: 'Stop deletion', busy: 'Stopping…', done: `${name}’s account stays`, run: () => stopMemberDeletion(id) },
    stop_for_member: { title: `Stop ${name}’s deletion at their request?`, about: `They planned it themselves and can’t sign in to stop it. Only go on if you’re sure the request came from them. Their account stays ${deletion?.locked ? 'locked' : 'suspended'}, and nothing is deleted. They get an email.`,
      action: 'Stop deletion', busy: 'Stopping…', done: `${name}’s account stays`, run: () => stopDeletionForMember({ userId: id, reason }) },
    release: { title: `Let ${name}’s deletion go ahead?`, about: `${deletion?.held === 'restored' ? 'It’s on hold because the app was restored from a backup, and a newer decision may be missing. ' + (deletion.byMember ? 'Ask them first whether they still want it. ' : '')
      : (deletion?.byMember ? 'They asked for it before they were suspended. ' : 'It was scheduled before they were suspended. ')}The account is deleted 7 days from now or later${deletion?.held === 'suspension' ? ', and the suspension goes with it' : ''}. They get an email with the date.${deletion?.held === 'suspension' ? ' To keep it on hold, cancel.' : ''}`,
      action: 'Let it go ahead', busy: 'One moment…', danger: true, done: `${name}’s account will be deleted`, run: () => releaseMemberDeletion(id) },
    reset: { title: 'Send password reset email?', about: `${name} gets the usual email to choose a new password. You won’t see the email or the password.`,
      action: 'Send email', busy: 'Sending…', done: `Password reset email sent to ${name}`, run: () => sendPasswordReset(id) },
  }
  const now = steps[step], forMember = step === 'stop_for_member', needsReason = step === 'suspend' || step === 'delete' || forMember
  const ready = (!needsReason || reason.trim() !== '') && (step !== 'delete' || typed.trim().toLowerCase() === confirmWith.trim().toLowerCase())
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setError('')
    start(async () => {
      const outcome = await now.run().catch((): AdminAccountOutcome => ({ ok: false, error: accountErrors.later }))
      if (outcome.ok) { onDone(now.done, outcome.emailed, outcome.note); return }
      setError(outcome.error)
      setStale(outcome.stale === true)
    })
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size={needsReason ? 'form' : 'confirm'} busy={busy} onOpenAutoFocus={focusDialogTitle}>
        <form onSubmit={submit} aria-busy={busy || undefined} className="contents">
          <DialogHeader>
            <DialogTitle tabIndex={-1} className="[overflow-wrap:anywhere]">{now.title}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{now.about}</DialogDescription>
          </DialogHeader>
          {needsReason && (
            <DialogBody>
              {step === 'delete' && <p className="text-sm text-muted-foreground">On {due} their profile, plans, spending, merch, badges, Journal and Studio are deleted. Shows, artists and venues they added stay, without their name.</p>}
              <Field label={forMember ? 'How did you check that it was them?' : 'Reason'} required description={forMember ? 'Only full administrators see it, in the Audit Log. Leave out addresses and phone numbers.' : 'Only full administrators see it, in the Audit Log and with an appeal. Don’t name other members.'}>
                <Textarea rows={2} maxLength={300} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} />
              </Field>
              {step === 'delete' && (
                <Field label={<>Type <strong className="[overflow-wrap:anywhere]">{confirmWith}</strong> to confirm</>} required>
                  <Input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} disabled={busy} value={typed} onChange={(event) => setTyped(event.target.value)} />
                </Field>
              )}
            </DialogBody>
          )}
          <DialogFooter error={error || undefined}>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{stale ? 'Close' : 'Cancel'}</Button>
            {!stale && <Button type="submit" variant={now.danger ? 'destructive' : 'default'} disabled={!ready} loading={busy}>{busy ? now.busy : now.action}</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
