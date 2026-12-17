'use client'

import { useActionState, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { LogOut, RotateCcw } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { EditProfileDialog, type EditableProfile } from '@/components/EditProfileDialog'
import { InstallSettings } from '@/components/install/InstallSettings'
import { ReplayIntroduction } from '@/components/introduction/ReplayIntroduction'
import { ProfileAvatarPreview } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DEMO_UI } from '@/lib/demo/presentation'

/**
 * Account: identity, role, replaying the welcome tour (FT-0308), installing the app on this device (FC-054) and the sign-out action. Sign-out sits below a divider so it reads as an account action,
 * not as one of the preferences.
 */
export function AccountSettings({ profile, onSaved, children, unsaved = false, onKeepEditing }: {
  profile: EditableProfile & { is_admin: boolean }
  onSaved: (updated: EditableProfile) => void
  children?: ReactNode
  unsaved?: boolean
  onKeepEditing?: () => void
}) {
  const router = useRouter()
  const [status, setStatus] = useState('')
  const [signOutError, signOutAction, signingOut] = useActionState(signOut, '')
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const signOutForm = useRef<HTMLFormElement>(null)
  const approvedSignOut = useRef(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const resetForm = useRef<HTMLFormElement>(null)

  return (
    <>
      <div className="settings-identity">
        <ProfileAvatarPreview name={profile.display_name} url={profile.avatar_url} />
        <div className="settings-identity-text">
          <p className="settings-name text-lg font-semibold">{profile.display_name}</p>
          <Badge variant="neutral">{profile.is_admin ? 'Administrator' : 'Member'}</Badge>
        </div>
        <EditProfileDialog profile={profile} onSaved={(updated) => {
          onSaved(updated)
          setStatus('Profile updated.')
          router.refresh() // the account menu in the navigation shows the saved name and photo
        }} />
      </div>
      <p role="status" className={status ? 'text-sm text-muted-foreground' : 'sr-only'}>{status}</p>

      {children}
      <ReplayIntroduction />
      <InstallSettings />
      <form ref={signOutForm} action={signOutAction} className="settings-signout" aria-labelledby="settings-session-heading" onSubmit={(event) => {
        if (unsaved && !approvedSignOut.current) { event.preventDefault(); setConfirmSignOut(true) }
      }}>
        <div className="settings-signout-text">
          <h3 id="settings-session-heading" className="text-sm font-semibold">Session</h3>
          <p className="text-sm text-muted-foreground">{DEMO_UI
            ? 'Sign out to switch between the demo member and administrator. Your changes stay.'
            : 'End your session on this device.'}</p>
        </div>
        <Button type="submit" variant="outline" disabled={signingOut}>
          <LogOut aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
        {signOutError && <p role="alert" className="settings-error">{signOutError}</p>}
      </form>
      {DEMO_UI && (
        // Demo Mode (TD-01b): discards this browser's demo changes only (app/auth/demo/reset/route.ts).
        <form ref={resetForm} method="post" action="/auth/demo/reset" className="settings-signout" aria-labelledby="settings-demo-heading"
          onSubmit={(event) => { event.preventDefault(); setConfirmReset(true) }}>
          <div className="settings-signout-text">
            <h3 id="settings-demo-heading" className="text-sm font-semibold">Demo</h3>
            <p className="text-sm text-muted-foreground">Everything here is fictional. Reset to undo every change made in this browser, as either account.</p>
          </div>
          <Button type="submit" variant="outline">
            <RotateCcw aria-hidden="true" />
            Reset demo
          </Button>
        </form>
      )}
      {DEMO_UI && (
        <ConfirmDialog open={confirmReset} onOpenChange={setConfirmReset} title="Reset the demo?"
          description="Your RSVPs, spending, merch, settings and every other change in this browser are discarded, and you return to the start. Other visitors are not affected."
          confirmLabel="Reset demo" cancelLabel="Cancel" onConfirm={() => resetForm.current?.submit()} />
      )}
      <ConfirmDialog open={confirmSignOut} onOpenChange={setConfirmSignOut} title="Discard changes and sign out?"
        description="Your profile has changes that are not saved." confirmLabel="Discard changes and sign out" cancelLabel="Keep editing"
        onCloseAutoFocus={(event) => { event.preventDefault(); onKeepEditing?.() }}
        onConfirm={() => {
          approvedSignOut.current = true
          setConfirmSignOut(false)
          signOutForm.current?.requestSubmit()
          approvedSignOut.current = false
        }} />
    </>
  )
}
