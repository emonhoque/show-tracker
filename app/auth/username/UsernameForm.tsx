'use client'

import { useActionState, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { UsernameField } from '@/components/UsernameField'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { claimUsername } from './actions'

export function UsernameForm({ next }: { next: string }) {
  const [error, submit, pending] = useActionState(claimUsername, '')
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [username, setUsername] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const blocked = status === 'taken' || status === 'reserved' || status === 'invalid' || status === 'checking' || !username.trim()

  return (
      <form action={submit} onSubmit={onSubmit} className="grid gap-3">
        <input type="hidden" name="next" value={next} />
        <UsernameField required name="username" value={username} onChange={setUsername} onAvailability={setStatus} disabled={pending} />
        <p className="text-sm text-muted-foreground">
          Your profile link becomes /member/<span className="font-medium text-foreground">{username.trim().toLowerCase() || 'username'}</span>.
          Other members see it; you can change it in Settings. It is not used to sign in.
        </p>
        {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" className="w-full sm:w-auto sm:min-w-56" loading={pending} disabled={blocked}>
            {pending ? 'Saving…' : 'Save username and continue'}
            {!pending && <ArrowRight aria-hidden="true" />}
          </Button>
        </div>
      </form>
  )
}
