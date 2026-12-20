'use client'

import { useActionState, useState } from 'react'
import { ArrowRight, LogOut } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { UsernameField } from '@/components/UsernameField'
import { signOut } from '@/app/auth/actions'
import { clearOfflineCopy } from '@/lib/offline/store'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'
import { claimUsername } from './actions'

export function UsernameForm({ next }: { next: string }) {
  const [error, submit, pending] = useActionState(claimUsername, '')
  const [signOutError, signOutAction, signingOut] = useActionState(async () => {
    await clearOfflineCopy()
    discardAllSettingsDrafts()
    return signOut()
  }, '')
  const [username, setUsername] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const blocked = status === 'taken' || status === 'reserved' || status === 'invalid' || status === 'checking' || !username.trim()

  return (
    <div className="grid gap-6">
      <form action={submit} className="grid gap-3">
        <input type="hidden" name="next" value={next} />
        <UsernameField name="username" value={username} onChange={setUsername} onAvailability={setStatus} disabled={pending} />
        <p className="text-sm text-muted-foreground">
          Your profile link becomes /member/<span className="font-medium text-foreground">{username.trim().toLowerCase() || 'username'}</span>.
          Other members see it; you can change it in Settings. It is not used to sign in.
        </p>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" className="w-full sm:w-auto sm:min-w-56" loading={pending} disabled={blocked}>
            {pending ? 'Saving…' : 'Save username and continue'}
            {!pending && <ArrowRight aria-hidden="true" />}
          </Button>
        </div>
      </form>
      <form action={signOutAction} className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
        <span className="text-muted-foreground">Not you, or want to finish later?</span>
        <Button type="submit" variant="outline" size="sm" disabled={signingOut}>
          <LogOut aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
        {signOutError && <p role="alert" className="w-full text-danger">{signOutError}</p>}
      </form>
    </div>
  )
}
