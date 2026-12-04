'use client'

import { useActionState } from 'react'
import { signOut } from '@/app/auth/actions'
import { AppearancePicker } from '@/components/AppearancePicker'
import { ProfileShell } from '@/components/ProfileShell'
import { Button } from '@/components/ui/button'

export default function ProfileSettingsPage() {
  const [signOutError, signOutAction, signingOut] = useActionState(signOut, '')

  return (
    <ProfileShell title="Settings" mainClassName="profile-main profile-main-narrow">
      <section aria-labelledby="appearance-heading" className="rounded-card border bg-card px-4 py-5 sm:px-6">
        <AppearancePicker />
      </section>
      <section aria-labelledby="account-heading" className="rounded-card border bg-card px-4 py-5 sm:px-6">
        <h2 id="account-heading" className="text-lg font-semibold">Account</h2>
        <form action={signOutAction} className="mt-4">
          <Button type="submit" variant="outline" disabled={signingOut}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
          {signOutError && <p role="alert" className="mt-2 text-sm text-danger">{signOutError}</p>}
        </form>
      </section>
    </ProfileShell>
  )
}
