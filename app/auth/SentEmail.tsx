'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { EmailPurpose } from '@/lib/auth/email-request'
import { AuthScreen } from './AuthScreen'
import { ResendEmail } from './ResendEmail'

/** The step after an email was sent, in place of the form that asked for it: which address it went to, and the way to another one. */
export function SentEmail({ email, purpose, signedIn = false, onChangeAddress }: {
  email: string
  purpose: EmailPurpose
  signedIn?: boolean
  onChangeAddress: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [sentAt] = useState(() => Date.now())
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); window.scrollTo?.({ top: 0 }) }, [])

  return (
    <AuthScreen title="Check your inbox" headingRef={headingRef} description={<>
      {purpose === 'recovery' ? 'If it’s registered, a reset link is on its way to ' : 'We sent a confirmation link to '}
      <b className="font-semibold break-words text-foreground">{email}</b>. It works once, for 1 hour.
    </>}>
      <p className="text-center text-sm text-muted-foreground">No email? Look in spam or junk, or ask for a new one.</p>
      <ResendEmail email={email} purpose={purpose} label="Send a new link" sentAt={sentAt} />
      <nav aria-label="Account options" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
        <Button type="button" variant="link" className="min-h-9" onClick={onChangeAddress}>Use a different address</Button>
        <Button asChild variant="link" className="min-h-9">
          <Link href={signedIn ? '/' : '/auth/login'}><ArrowLeft aria-hidden="true" /> {signedIn ? 'Back to Home' : 'Back to sign in'}</Link>
        </Button>
      </nav>
    </AuthScreen>
  )
}
