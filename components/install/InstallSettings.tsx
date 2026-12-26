'use client'

import { Check, Download } from 'lucide-react'
import { installSummary } from '@/lib/install/copy'
import type { InstallEnvironment } from '@/lib/install/client'
import { useInstallEnvironment } from '@/lib/install/use-install'
import { InstallButton, InstallSteps, useInstallAction } from './InstallAction'
import './install.css'

/**
 * Settings → This app: the permanent way to install (FC-054, DEC-503). Shown wherever this browser offers a way to install,
 * whatever the automatic invitation's record says; absent where it offers none, so no control promises what the browser
 * cannot do. In the installed app it says so instead.
 */
export function InstallSettings() {
  const environment = useInstallEnvironment()
  if (!environment) return null
  return <InstallSettingsRow environment={environment} />
}

export function InstallSettingsRow({ environment }: { environment: InstallEnvironment }) {
  const action = useInstallAction(environment)
  const done = environment.installedMode || environment.installedHere
  if (!done && environment.platform === 'unsupported') return null
  return (
    <section className="settings-item settings-signout install-settings" aria-labelledby="settings-install-heading">
      <span className="settings-item-icon" aria-hidden="true">{done ? <Check /> : <Download />}</span>
      <div className="settings-item-text settings-signout-text">
        <h3 id="settings-install-heading" className="settings-item-title">App</h3>
        <p className="settings-item-body">
          {environment.installedMode
            ? 'You’re using the installed app on this device.'
            : environment.installedHere
              ? 'Show Tracker is installed. Open it from your Home Screen, dock or app list.'
              : installSummary(environment.platform)}
        </p>
      </div>
      {!done && <InstallButton action={action} variant="outline" />}
      {!done && <InstallSteps action={action} />}
    </section>
  )
}
