'use client'

import { useEffect, useState, useActionState } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { signOut } from '@/app/auth/actions'
import { AppearancePicker } from '@/components/AppearancePicker'
import { ProfileShell } from '@/components/ProfileShell'
import { Button } from '@/components/ui/button'
import { Mail, Shield, ChevronRight } from 'lucide-react'
import { useIsClient } from '@/lib/hooks/browser-state'

interface Profile {
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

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

  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <ProfileShell title="Settings" mainClassName="profile-main profile-main-narrow">
      {/* Minimal identity placeholder -- avatar/name/role move here out of My
          Shows. The full visual-preview redesign (theme swatches, segmented
          appearance control, etc.) is a separate, dedicated Settings
          checkpoint; this keeps the information from disappearing meanwhile. */}
      <section aria-label="Your account" className="rounded-card border bg-card px-4 py-5 sm:px-6">
        <div className="profile-identity" style={{ marginBottom: 0 }}>
          <span className="profile-identity-avatar" aria-hidden="true">
            {profile.avatar_url ? (
              <Image src={profile.avatar_url} alt="" width={40} height={40} />
            ) : (
              profile.display_name.charAt(0).toUpperCase()
            )}
          </span>
          <span className="profile-identity-name">{profile.display_name}</span>
          {profile.is_admin && <span className="profile-identity-badge">Admin</span>}
        </div>
      </section>

      <section aria-labelledby="appearance-heading" className="rounded-card border bg-card px-4 py-5 sm:px-6">
        <AppearancePicker />
      </section>

      {profile.is_admin && (
        <section aria-labelledby="admin-heading" className="rounded-card border bg-card px-4 py-5 sm:px-6">
          <h2 id="admin-heading" className="text-lg font-semibold mb-3">Administration</h2>
          <div className="divide-y divide-border -mx-4 sm:-mx-6">
            <button
              type="button"
              onClick={() => router.push('/my-profile/invitations/admin')}
              className="w-full flex items-center gap-3 px-4 sm:px-6 py-3 text-left hover:bg-muted/50 transition-colors"
            >
              <Mail className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="flex-1 text-sm font-medium text-foreground">Manage Invitations</span>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => router.push('/my-profile/badges/admin')}
              className="w-full flex items-center gap-3 px-4 sm:px-6 py-3 text-left hover:bg-muted/50 transition-colors"
            >
              <Shield className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="flex-1 text-sm font-medium text-foreground">Secret Badge Admin</span>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
          </div>
        </section>
      )}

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
