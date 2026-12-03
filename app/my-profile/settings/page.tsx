'use client'

import { useActionState, useState } from 'react'
import { signOut } from '@/app/auth/actions'
import { PageHeader } from '@/components/PageHeader'
import { ProfileTabs } from '@/components/ProfileTabs'
import { useTheme } from '@/components/ThemeProvider'
import { Button } from '@/components/ui/button'
import { appearanceModes, defaultThemeId, isAppearanceMode, isThemeId, themeRegistry, type ThemePreferences } from '@/lib/theme-registry'

const selectClass = 'h-11 w-full rounded-control border border-input bg-background px-3 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-44'

export default function ProfileSettingsPage() {
  const { preferences, accountStatus, savePreferences } = useTheme()
  const [signOutError, signOutAction, signingOut] = useActionState(signOut, '')
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  async function changePreferences(patch: Partial<ThemePreferences>) {
    setSaving(true)
    setSaveFailed(false)
    setSaveFailed(!(await savePreferences(patch)))
    setSaving(false)
  }

  return (
    <div className="min-h-screen bg-background">
      <PageHeader title="Settings" backHref="/my-profile" />
      <ProfileTabs />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        <section aria-labelledby="appearance-heading" className="rounded-card border bg-card px-4 py-5 sm:px-6">
          <h2 id="appearance-heading" className="text-lg font-semibold">Appearance</h2>
          <p className="mt-1 text-sm text-muted-foreground" role="status">
            {accountStatus === 'loading' ? 'Loading your appearance preferences…'
              : accountStatus === 'ready' ? 'Your preferences follow your account across devices.'
              : 'Sync is unavailable. Changes stay in this browser.'}
          </p>
          <div className="mt-5 grid gap-4" aria-busy={saving}>
            <label className="grid gap-2 text-sm font-medium sm:flex sm:items-center sm:justify-between">
              Color theme
              <select
                className={selectClass}
                value={preferences.theme_id ?? ''}
                disabled={saving || accountStatus === 'loading'}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  if (value === '' || isThemeId(value)) void changePreferences({ theme_id: value === '' ? null : value })
                }}
              >
                <option value="">Default ({themeRegistry[defaultThemeId].label})</option>
                {Object.entries(themeRegistry).map(([id, theme]) => (
                  <option key={id} value={id}>{theme.label}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium sm:flex sm:items-center sm:justify-between">
              Appearance mode
              <select
                className={selectClass}
                value={preferences.appearance_mode}
                disabled={saving || accountStatus === 'loading'}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  if (isAppearanceMode(value)) void changePreferences({ appearance_mode: value })
                }}
              >
                {appearanceModes.map((mode) => <option key={mode} value={mode}>{mode[0].toUpperCase() + mode.slice(1)}</option>)}
              </select>
            </label>
          </div>
          {saveFailed && <p role="alert" className="mt-2 text-sm text-danger">Could not save your preference. Please try again.</p>}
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
      </main>
    </div>
  )
}
