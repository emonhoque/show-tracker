'use client'

import { useActionState, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { EditProfileDialog, type EditableProfile } from '@/components/EditProfileDialog'
import { ProfileAvatarPreview } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

/**
 * Account: identity, role and the sign-out action. Sign-out sits below a divider so it reads as an account action,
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
      <form ref={signOutForm} action={signOutAction} className="settings-signout" aria-labelledby="settings-session-heading" onSubmit={(event) => {
        if (unsaved && !approvedSignOut.current) { event.preventDefault(); setConfirmSignOut(true) }
      }}>
        <div className="settings-signout-text">
          <h3 id="settings-session-heading" className="text-sm font-semibold">Session</h3>
          <p className="text-sm text-muted-foreground">End your session on this device.</p>
        </div>
        <Button type="submit" variant="outline" disabled={signingOut}>
          <LogOut aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
        {signOutError && <p role="alert" className="settings-error">{signOutError}</p>}
      </form>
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
