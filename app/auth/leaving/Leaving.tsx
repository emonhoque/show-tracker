'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Download, LogOut } from 'lucide-react'
import { AppealForm, AppealSent } from '@/components/accounts/AppealForm'
import { WhatIsDeleted } from '@/components/accounts/WhatIsDeleted'
import { ExportDialog } from '@/components/settings/ExportMyData'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'
import { signOutThisDevice } from '@/lib/sign-out-client'
import type { AccountStatus } from '@/lib/accounts/status'
import { appealMyDeletion, keepMyAccount } from './actions'
import '@/components/accounts/accounts.css'

/** What a member can still do before their account is deleted. `member`: whom the page was made for; every action names them. */
export function Leaving({ member, status }: { member: string; status: AccountStatus }) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [keeping, startKeep] = useTransition()
  const [signingOut, startSignOut] = useTransition()
  const byMember = status.deletion!.by_member
  const keep = () => {
    if (!navigator.onLine) { setError(NOT_CONNECTED); return }
    setError('')
    startKeep(async () => {
      const outcome = await keepMyAccount(member).catch(() => ({ ok: false as const, error: 'Your account could not be kept. Try again.' }))
      if (!outcome.ok) { setError(outcome.error); return }
      window.location.replace('/') // a new document: the application starts with everything of theirs again
      await new Promise(() => {})
    })
  }
  return (
    <>
      {status.appeal && <AppealSent appeal={status.appeal} />}
      <div className="account-actions">
        {byMember && <Button type="button" className="w-full" loading={keeping} onClick={keep}>{keeping ? 'One moment…' : 'Keep my account'}</Button>}
        {status.can_appeal && <AppealForm send={(message) => appealMyDeletion(member, message)} onSent={() => router.refresh()} />}
        <ExportDialog leaving={{ member, photos: status.journal_photos }} trigger={<Button type="button" variant="outline" className="w-full" disabled={keeping}><Download aria-hidden="true" />Download your data</Button>} />
        <Button type="button" variant="outline" className="w-full" loading={signingOut} disabled={keeping} onClick={() => startSignOut(async () => { setError(await signOutThisDevice()) })}>
          {!signingOut && <LogOut aria-hidden="true" />}{signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <Disclosure title="What is deleted and what stays" as="h2"><WhatIsDeleted /></Disclosure>
    </>
  )
}
