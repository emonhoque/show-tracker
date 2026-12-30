'use client'

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { ChevronRight, LogOut, RotateCcw } from 'lucide-react'
import { SignOutDialog } from '@/components/SignOutDialog'
import { EmailSettings } from '@/components/settings/EmailSettings'
import { ExportMyData } from '@/components/settings/ExportMyData'
import { DeleteAccount } from '@/components/accounts/DeleteAccount'
import { SignInMethods } from '@/components/accounts/SignInMethods'
import { readAccountOptions, type AccountOptions } from '@/app/auth/methods'
import { signOutThisDevice } from '@/lib/sign-out-client'
import { EditProfileDialog, type EditableProfile } from '@/components/EditProfileDialog'
import { ProfileAvatarPreview } from '@/components/ProfileAvatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DEMO_UI } from '@/lib/demo/presentation'
import { memberPath } from '@/lib/entities'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'

/**
 * Account: identity, role, email and the sign-out action. What concerns this device (installing, the tour, updates) is on This app. Sign-out sits below a divider so it reads as an account action,
 * not as one of the preferences.
 */
export function AccountSettings({ profile, onSaved, children, unsaved = false, onKeepEditing }: {
  profile: EditableProfile & { is_admin: boolean; id?: string; username?: string | null }
  onSaved: (updated: EditableProfile) => void
  children?: ReactNode
  unsaved?: boolean
  onKeepEditing?: () => void
}) {
  const router = useRouter()
  // Only functions that are turned on are offered; until that is known, and when it cannot be read, neither is.
  const [options, setOptions] = useState<AccountOptions | null>(null)
  const loadOptions = useCallback(() => readAccountOptions().then(setOptions).catch(() => undefined), [])
  useEffect(() => { void loadOptions() }, [loadOptions])
  const [status, setStatus] = useState('')
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, startSignOut] = useTransition()
  const signOutButton = useRef<HTMLButtonElement>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const resetForm = useRef<HTMLFormElement>(null)

  return (
    <>
      <div className="settings-identity">
        <ProfileAvatarPreview name={profile.display_name} url={profile.avatar_url} size={76} />
        <div className="settings-identity-text">
          <p className="settings-name">{profile.display_name}</p>
          <p className="settings-handle">
            {profile.username && <span>@{profile.username}</span>}
            <Badge variant={profile.is_admin ? 'info' : 'neutral'}>{profile.is_admin ? 'Administrator' : 'Member'}</Badge>
          </p>
        </div>
        <div className="settings-identity-actions">
          <EditProfileDialog profile={profile} accountId={profile.id} onSaved={(updated) => {
            onSaved(updated)
            setStatus('Profile updated.')
            router.refresh() // the account menu in the navigation shows the saved name and photo
          }} />
          {profile.id && (
            <Button asChild variant="outline">
              <Link href={memberPath({ userId: profile.id, username: profile.username ?? null })}>
                View profile<ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <p role="status" className={status ? 'settings-note' : 'sr-only'}>{status}</p>

      {children}
      <div className="settings-group">
        <EmailSettings />
        {options?.methods && <SignInMethods methods={options.methods} held={options.held} onChanged={loadOptions} />}
        <ExportMyData />
      </div>
      <div className="settings-group settings-session-group">
      <div className="settings-item settings-signout" role="group" aria-labelledby="settings-session-heading">
        <span className="settings-item-icon" aria-hidden="true"><LogOut /></span>
        <div className="settings-item-text settings-signout-text">
          <h3 id="settings-session-heading" className="settings-item-title">Session</h3>
          <p className="settings-item-body">{DEMO_UI ? 'Sign out to switch between the demo member and administrator. Your changes stay.' : 'Sign out of this device. Your other devices stay signed in.'}</p>
        </div>
        <Button ref={signOutButton} type="button" variant="outline" disabled={signingOut} onClick={() => { setSignOutError(''); setConfirmSignOut(true) }}>
          <LogOut aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
      </div>
      {DEMO_UI && (
        // Demo Mode (TD-01b): discards this browser's demo changes only (app/auth/demo/reset/route.ts).
        <form ref={resetForm} method="post" action="/auth/demo/reset" className="settings-item settings-signout" aria-labelledby="settings-demo-heading"
          onSubmit={(event) => { event.preventDefault(); setConfirmReset(true) }}>
          <span className="settings-item-icon" aria-hidden="true"><RotateCcw /></span>
          <div className="settings-item-text settings-signout-text">
            <h3 id="settings-demo-heading" className="settings-item-title">Demo</h3>
            <p className="settings-item-body">Everything here is fictional. Reset to undo every change made in this browser, as either account.</p>
          </div>
          <Button type="submit" variant="outline">
            <RotateCcw aria-hidden="true" />
            Reset demo
          </Button>
        </form>
      )}
      {options?.deletion && <DeleteAccount administrator={profile.is_admin} />}
      </div>
      {DEMO_UI && (
        <ConfirmDialog open={confirmReset} onOpenChange={setConfirmReset} title="Reset the demo?"
          description="Your RSVPs, spending, merch, settings and every other change in this browser are discarded, and you return to the start. Other visitors are not affected."
          confirmLabel="Reset demo" cancelLabel="Cancel" onConfirm={() => { discardAllSettingsDrafts(); resetForm.current?.submit() }} />
      )}
      <SignOutDialog open={confirmSignOut} onOpenChange={(next) => { if (!next) setSignOutError(''); setConfirmSignOut(next) }}
        unsaved={unsaved} loading={signingOut} error={signOutError}
        onCloseAutoFocus={(event) => { event.preventDefault(); if (unsaved) onKeepEditing?.(); else signOutButton.current?.focus() }}
        onConfirm={() => { setSignOutError(''); startSignOut(async () => { setSignOutError(await signOutThisDevice()) }) }} />
    </>
  )
}
