'use client'

import { useState } from 'react'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { EnterCode } from '../EnterCode'
import { ResendEmail } from '../ResendEmail'

/** For someone who comes back later, when the page that knew the address is gone: ask for the confirmation again by address. */
export function ConfirmAgain() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  if (sent) return <EnterCode email={email.trim()} purpose="signup" onChangeAddress={() => setSent(false)} />
  return (
    <div className="grid gap-4">
      <Field label="Email" required>
        <Input type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={(event) => setEmail(event.target.value)} />
      </Field>
      <ResendEmail email={email} purpose="signup" label="Send a new code" primary onSent={() => setSent(true)} />
    </div>
  )
}
