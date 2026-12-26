'use client'

import { InstallInvitationCard } from '@/components/install/HomeInstallInvitation'
import { InstallSettingsRow } from '@/components/install/InstallSettings'
import type { InstallEnvironment } from '@/lib/install/client'
import type { InstallPlatform } from '@/lib/install/platform'

/**
 * Installing Show Tracker (FC-054) for every platform, with made-up environments: the one-time Home card and the
 * Settings → This app row. Nothing is recorded: the card's buttons write to this browser's storage only when pressed,
 * and the native-prompt variant falls back to its steps here (no prompt was captured).
 */
const environment = (platform: InstallPlatform, extra: Partial<InstallEnvironment> = {}): InstallEnvironment =>
  ({ platform, installedMode: false, canPrompt: false, installedHere: false, ...extra })

export const INSTALL_SPECIMENS = {
  'iPhone and iPad': environment('ios'),
  'Chrome, Edge or Samsung Internet (browser dialog ready)': environment('chromium', { canPrompt: true }),
  'Chromium, no dialog ready yet': environment('chromium'),
  'Safari on a Mac': environment('macos-safari'),
  'Firefox for Android': environment('android-firefox'),
} as const

export function InstallCardSpecimens() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(['iPhone and iPad', 'Chrome, Edge or Samsung Internet (browser dialog ready)'] as const).map((name) => (
        <div key={name} className="space-y-2">
          <p className="text-xs text-muted-foreground">{name}</p>
          <InstallInvitationCard environment={INSTALL_SPECIMENS[name]} onClose={() => {}} />
        </div>
      ))}
    </div>
  )
}

export function InstallSettingsSpecimens() {
  return (
    <div className="space-y-4 max-w-3xl">
      {Object.entries(INSTALL_SPECIMENS).map(([name, value]) => (
        <div key={name}>
          <p className="text-xs text-muted-foreground">{name}</p>
          <InstallSettingsRow environment={value} />
        </div>
      ))}
      <div>
        <p className="text-xs text-muted-foreground">Running as the installed app</p>
        <InstallSettingsRow environment={environment('chromium', { installedMode: true })} />
      </div>
      <p className="text-xs text-muted-foreground">Desktop Firefox, in-app browsers and other browsers with no way to install: no row.</p>
    </div>
  )
}
