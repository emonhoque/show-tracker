'use client'

import { useState, useTransition } from 'react'
import { LogOut } from 'lucide-react'
import Link from '@/components/PressLink'
import { Button } from '@/components/ui/button'
import { signOutThisDevice } from '@/lib/sign-out-client'

/** `signedIn`: a session is still open here. Without one, as after a refused sign-in, there is only the way back. */
export function LeaveSuspended({ signedIn }: { signedIn: boolean }) {
  const [error, setError] = useState('')
  const [signingOut, startSignOut] = useTransition()
  if (!signedIn) return <Button asChild variant="outline" className="w-full"><Link href="/auth/login">Back to sign in</Link></Button>
  return (
    <>
      <Button type="button" variant="outline" className="w-full" loading={signingOut} onClick={() => startSignOut(async () => { setError(await signOutThisDevice()) })}>
        {!signingOut && <LogOut aria-hidden="true" />}{signingOut ? 'Signing out…' : 'Sign out'}
      </Button>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    </>
  )
}
