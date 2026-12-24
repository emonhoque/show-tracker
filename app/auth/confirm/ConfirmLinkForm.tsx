'use client'

import { useActionState } from 'react'
import Link from '@/components/PressLink'
import { ArrowLeft } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import type { EmailLinkType } from '@/lib/auth/email-link'
import { AuthScreen } from '../AuthScreen'
import { confirmEmailLink } from './actions'

const confirmAddress = {
  title: 'Confirm your email',
  description: 'Press the button to confirm your email address. Confirming doesn’t sign you in. If you didn’t create a Show Tracker account, close this page.',
  submit: 'Confirm email address',
  pending: 'Confirming…',
}

const links: Record<EmailLinkType, typeof confirmAddress> = {
  signup: confirmAddress,
  email: confirmAddress,
  recovery: {
    title: 'Reset your password',
    description: 'Press continue to choose a new password.',
    submit: 'Continue',
    pending: 'Opening…',
  },
  email_change: {
    title: 'Confirm your email change',
    description: 'Press the button to confirm the change to your sign-in email.',
    submit: 'Confirm email change',
    pending: 'Confirming…',
  },
}

export function ConfirmLinkForm({ tokenHash, type, next }: { tokenHash: string; type: EmailLinkType; next: string }) {
  const details = links[type]
  const [error, submit, pending] = useActionState(confirmEmailLink, '')
  const { notConnected, onSubmit } = useConnectedSubmit()

  return (
    <AuthScreen title={details.title} description={details.description}>
      <form action={submit} onSubmit={onSubmit} className="grid gap-4">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="next" value={next} />
        {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
        <Button type="submit" className="w-full" loading={pending}>{pending ? details.pending : details.submit}</Button>
      </form>
      <nav aria-label="Account options" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
        <Button asChild variant="link" className="min-h-9">
          <Link href="/auth/login"><ArrowLeft aria-hidden="true" /> Back to sign in</Link>
        </Button>
      </nav>
    </AuthScreen>
  )
}
