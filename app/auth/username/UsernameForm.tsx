'use client'

import { useActionState, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { UsernameField } from '@/components/UsernameField'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { suggestUsername } from '@/lib/username'
import { claimUsername } from './actions'

export function UsernameForm({ displayName, next }: { displayName: string; next: string }) {
  const [error, submit, pending] = useActionState(claimUsername, '')
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [username, setUsername] = useState(() => suggestUsername(displayName))
  const [status, setStatus] = useState<string | null>(null)
  const blocked = status === 'taken' || status === 'reserved' || status === 'invalid' || status === 'checking' || !username.trim()

  return (
      <form action={submit} onSubmit={onSubmit} className="grid gap-3">
        <input type="hidden" name="next" value={next} />
        <UsernameField required showsAddress name="username" value={username} onChange={setUsername} onAvailability={setStatus} disabled={pending} />
        {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
        <Button type="submit" className="w-full" loading={pending} disabled={blocked}>
          {pending ? 'Saving…' : 'Save and continue'}
          {!pending && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>
  )
}
