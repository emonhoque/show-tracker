'use client'

import { useState, useTransition } from 'react'
import { LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { signOutThisDevice } from '@/lib/sign-out-client'

/** The way out of the required account setup, for someone who signed in with the wrong account or wants to finish later. */
export function LeaveSetup() {
  const [error, setError] = useState('')
  const [signingOut, startSignOut] = useTransition()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
      <span className="text-muted-foreground">Not you, or want to finish later?</span>
      <Button type="button" variant="outline" size="sm" loading={signingOut} onClick={() => startSignOut(async () => { setError(await signOutThisDevice()) })}>
        {!signingOut && <LogOut aria-hidden="true" />}{signingOut ? 'Signing out…' : 'Sign out'}
      </Button>
      {error && <p role="alert" className="w-full text-danger">{error}</p>}
    </div>
  )
}
