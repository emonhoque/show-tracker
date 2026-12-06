'use client'

import { useState, useActionState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { signOut } from '@/app/auth/actions'
import { AppearancePicker } from '@/components/AppearancePicker'
import { EditProfileDialog, type EditableProfile } from '@/components/EditProfileDialog'
import { ProfileAvatarPreview } from '@/components/ProfileAvatar'
import { ProfileShell } from '@/components/ProfileShell'
import { CommunityProfileSettings } from '@/components/CommunityProfileSettings'
import { ExpenseVisibilitySettings } from '@/components/ExpenseVisibilitySettings'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { Mail, Shield, ChevronRight, LogOut, UserRoundPlus } from 'lucide-react'
import { useIsClient } from '@/lib/hooks/browser-state'
import './settings.css'

interface Profile extends EditableProfile {
  id: string
  is_admin: boolean
  username: string | null
  bio: string | null
}

// Administrative destinations. Each is also protected server-side; this list
// only decides what an administrator sees, and it is rendered for
// administrators only.
const ADMIN_LINKS = [
  {
    href: '/my-profile/settings/registration',
    label: 'Registration Settings',
    description: 'Choose who can create a Show Tracker account.',
    icon: UserRoundPlus,
  },
  {
    href: '/my-profile/invitations/admin',
    label: 'Manage Invitations',
    description: 'Invite new members and review pending invitations.',
    icon: Mail,
  },
  {
    href: '/my-profile/badges/admin',
    label: 'Secret Badge Admin',
    description: 'Create and maintain secret artist badges.',
    icon: Shield,
  },
] as const

export default function ProfileSettingsPage() {
  const mounted = useIsClient()
  const router = useRouter()
  const { profile, setProfile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [profileStatus, setProfileStatus] = useState('')
  const [signOutError, signOutAction, signingOut] = useActionState(signOut, '')

  const ready = mounted && profile

  return (
    <ProfileShell title="Settings" mainClassName="settings-layout">
      {/* Account: identity, role, and the sign-out action in one section.
          Sign-out sits below a divider so it reads as an account action, not
          as one of the preferences. */}
      <section aria-labelledby="account-heading" className="settings-card settings-account">
        <h2 id="account-heading" className="settings-heading">Account</h2>
        {ready ? (
          <>
            <div className="settings-identity">
              <ProfileAvatarPreview name={profile.display_name} url={profile.avatar_url} />
              <div className="settings-identity-text">
                <p className="settings-name">{profile.display_name}</p>
                <span className="settings-role">{profile.is_admin ? 'Administrator' : 'Member'}</span>
              </div>
              <EditProfileDialog profile={profile} onSaved={(updated) => {
                setProfile({ ...profile, ...updated })
                setProfileStatus('Profile updated.')
                router.refresh() // the account menu in the navigation shows the saved name and photo
              }} />
            </div>
            <p role="status" className={profileStatus ? 'text-sm text-muted-foreground' : 'sr-only'}>{profileStatus}</p>

            <form action={signOutAction} className="settings-signout">
              <div className="settings-signout-text">
                <p>Sign out</p>
                <span>End your session on this device.</span>
              </div>
              <Button type="submit" variant="outline" disabled={signingOut}>
                <LogOut aria-hidden="true" />
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Button>
              {signOutError && <p role="alert" className="settings-error">{signOutError}</p>}
            </form>
          </>
        ) : profileFailed ? (
          <ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={retryProfile} />
        ) : (
          <div className="settings-skeleton" aria-hidden="true">
            <Skeleton className="h-14 rounded-card" />
            <Skeleton className="h-10 rounded-control" />
          </div>
        )}
      </section>

      {ready && (
        <CommunityProfileSettings userId={profile.id} username={profile.username} bio={profile.bio}
          onSaved={(change) => setProfile({ ...profile, ...change })} />
      )}

      {ready && <ExpenseVisibilitySettings />}

      <section id="appearance" aria-labelledby="appearance-heading" className="settings-card settings-appearance">
        <AppearancePicker />
      </section>

      {ready && profile.is_admin && (
        <section aria-labelledby="admin-heading" className="settings-card settings-admin">
          <h2 id="admin-heading" className="settings-heading">Administration</h2>
          <ul className="settings-rows">
            {ADMIN_LINKS.map(({ href, label, description, icon: Icon }) => (
              <li key={href}>
                <Link href={href} className="settings-row">
                  <span className="settings-row-icon" aria-hidden="true"><Icon className="w-4 h-4" /></span>
                  <span className="settings-row-text">
                    <span className="settings-row-label">{label}</span>
                    <span className="settings-row-desc">{description}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="settings-row-chevron" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </ProfileShell>
  )
}
