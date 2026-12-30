'use client'

import { useState, useTransition } from 'react'
import { CodeInput } from '@/components/ui/code-input'
import type { AccountOutcome } from '@/lib/accounts/words'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'

/** In a dialog that has just sent a code: the field, how long it works, and a new one. */
export function CodeStep({ value, onValueChange, disabled, invalid, resend }: { value: string; onValueChange: (value: string) => void; disabled?: boolean; invalid?: boolean; resend: () => Promise<AccountOutcome> }) {
  const [note, setNote] = useState('')
  const [sending, start] = useTransition()
  const again = () => {
    if (!navigator.onLine) { setNote(NOT_CONNECTED); return }
    start(async () => {
      const outcome = await resend().catch((): AccountOutcome => ({ ok: false, error: 'The email could not be sent. Try again in a moment.' }))
      if (outcome.ok) onValueChange('')
      setNote(outcome.ok ? 'New code sent. The earlier one doesn’t work anymore.' : outcome.error)
    })
  }
  return (
    <div className="grid gap-2">
      <CodeInput autoFocus value={value} onValueChange={onValueChange} disabled={disabled} aria-invalid={invalid || undefined} />
      <p className="text-center text-sm text-muted-foreground">It works for 10 minutes. <button type="button" className="settings-text-link" disabled={disabled || sending} onClick={again}>{sending ? 'Sending…' : 'Send a new code'}</button></p>
      <p role="status" className={note ? 'text-center text-sm' : 'sr-only'}>{note}</p>
    </div>
  )
}
