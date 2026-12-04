'use client'

import { useEffect, useState, useActionState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { signOut } from '@/app/auth/actions'
import { AppearancePicker } from '@/components/AppearancePicker'
import { ProfileShell } from '@/components/ProfileShell'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Mail, Shield, ChevronRight, LogOut } from 'lucide-react'
import { useIsClient } from '@/lib/hooks/browser-state'
import './settings.css'

interface Profile {
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

// Administrative destinations. Each is also protected server-side; this list
// only decides what an administrator sees, and it is rendered for
// administrators only.
const ADMIN_LINKS = [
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
  const [profile, setProfile] = useState<Profile | null>(null)
  const [signOutError, signOutAction, signingOut] = useActionState(signOut, '')
  const router = useRouter()

  useEffect(() => {
    let cancelled = false
    fetch('/api/profile')
      .then((res) => {
        if (res.status === 401) {
          router.push('/auth/login')
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data) => {
        if (!cancelled && data) setProfile(data)
      })
      .catch((err) => console.error('Failed to load profile:', err))
    return () => {
      cancelled = true
    }
  }, [router])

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
              <span className="settings-avatar" aria-hidden="true">
                {profile.avatar_url ? (
                  <Image src={profile.avatar_url} alt="" width={56} height={56} />
                ) : (
                  profile.display_name.charAt(0).toUpperCase()
                )}
              </span>
              <div className="settings-identity-text">
                <p className="settings-name">{profile.display_name}</p>
                <span className="settings-role">{profile.is_admin ? 'Administrator' : 'Member'}</span>
              </div>
            </div>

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
        ) : (
          <div className="settings-skeleton" aria-hidden="true">
            <Skeleton className="h-14 rounded-card" />
            <Skeleton className="h-10 rounded-control" />
          </div>
        )}
      </section>

      <section className="settings-card settings-appearance">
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
