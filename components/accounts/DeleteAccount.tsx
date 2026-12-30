'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { CodeStep } from '@/components/accounts/CodeStep'
import { WhatIsDeleted } from '@/components/accounts/WhatIsDeleted'
import { scheduleDeletion, sendDeletionCode } from '@/app/auth/leaving/actions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { HELD_PATHS } from '@/lib/account-state'
import { deletionDay, FEEDBACK_MAX } from '@/lib/accounts/status'
import type { AccountOutcome } from '@/lib/accounts/words'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'
import { memberHeld } from '@/lib/member-session'
import './accounts.css'

const DAYS = 14 * 24 * 60 * 60 * 1000
const FAILED: AccountOutcome<never> = { ok: false, error: 'That didn’t work just now. Try again in a moment.' }

/** The end of an account, below signing out. It is only scheduled here; the page that follows can take it back for 14 days. */
export function DeleteAccount({ administrator }: { administrator: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="settings-item settings-signout" role="group" aria-labelledby="settings-delete-heading">
      <span className="settings-item-icon" aria-hidden="true"><Trash2 /></span>
      <div className="settings-item-text settings-signout-text">
        <h3 id="settings-delete-heading" className="settings-item-title">Delete account</h3>
        <p className="settings-item-body">{administrator ? 'You’re an administrator. Another administrator has to remove that role first.' : 'You have 14 days to change your mind.'}</p>
      </div>
      {!administrator && <Button type="button" variant="outline" className="text-danger hover:bg-danger/12 hover:text-danger" onClick={() => setOpen(true)}>Delete account</Button>}
      {open && <DeleteDialog onClose={() => setOpen(false)} />}
    </div>
  )
}

function DeleteDialog({ onClose }: { onClose: () => void }) {
  const [due] = useState(() => deletionDay(new Date(Date.now() + DAYS)))
  const [email, setEmail] = useState('')
  const [feedback, setFeedback] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, start] = useTransition()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!navigator.onLine) { setError(NOT_CONNECTED); return }
    setError('')
    start(async () => {
      if (!email) {
        const outcome = await sendDeletionCode().catch(() => FAILED)
        if (outcome.ok) setEmail(outcome.email)
        else setError(outcome.error)
        return
      }
      const outcome = await scheduleDeletion({ code, feedback }).catch(() => FAILED)
      if (!outcome.ok) { setError(outcome.error); return }
      memberHeld('leaving') // every tab leaves; this one goes to the page of that state
      window.location.replace(HELD_PATHS.leaving)
      await new Promise(() => {})
    })
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy} onOpenAutoFocus={focusDialogTitle}>
        <form onSubmit={submit} aria-busy={busy || undefined} className="contents">
          <DialogHeader>
            <DialogTitle tabIndex={-1}>{email ? 'Check your email' : 'Delete your account?'}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{email
              ? <>Enter the 6-digit code we sent to <b className="font-semibold text-foreground">{email}</b>.</>
              : <>It would be deleted on <b className="font-semibold text-foreground">{due}</b>. Until then you can only sign in to keep it or download your data, and other members can’t see you.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {email ? (
              <>
                <CodeStep value={code} onValueChange={setCode} disabled={busy} invalid={Boolean(error)} resend={sendDeletionCode} />
                {/* Not in the description: that one is hidden while the keyboard is open. */}
                <p className="text-center text-sm">Your account will be deleted on <b className="font-semibold">{due}</b>, unless you change your mind.</p>
              </>
            ) : (
              <>
                <WhatIsDeleted />
                <p className="text-sm text-muted-foreground">Journal pictures can only be downloaded before this, under Your data.</p>
                <Field label="Why are you leaving?" description="Optional. Administrators read it without your name.">
                  <Textarea rows={2} maxLength={FEEDBACK_MAX} disabled={busy} value={feedback} onChange={(event) => setFeedback(event.target.value)} />
                </Field>
              </>
            )}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={email ? 'destructive' : 'default'} loading={busy}>{busy ? 'One moment…' : email ? 'Schedule deletion' : 'Email me a code'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
