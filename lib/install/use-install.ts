'use client'

import { useSyncExternalStore } from 'react'
import { useIsClient } from '@/lib/hooks/browser-state'
import {
  getInstallSnapshot, getServerInstallSnapshot, installPlatform, isInstalledMode, subscribeInstall, subscribeInstalledMode, type InstallEnvironment,
} from '@/lib/install/client'

/** Whether this page runs as the installed app (false during the server render and hydration). */
export function useInstalledMode(): boolean {
  return useSyncExternalStore(subscribeInstalledMode, isInstalledMode, () => false)
}

/**
 * The install environment for React (FC-054). `null` during the server render and hydration: neither knows anything
 * about the browser, so nothing install-related renders until then (no hydration mismatch, no flash of a wrong control).
 * Follows the captured prompt and `appinstalled` as they happen.
 */
export function useInstallEnvironment(): InstallEnvironment | null {
  const { canPrompt, installedHere } = useSyncExternalStore(subscribeInstall, getInstallSnapshot, getServerInstallSnapshot)
  const client = useIsClient()
  if (!client) return null
  // The platform and running mode do not change during a page's life; they are cheap to read on each render.
  return { platform: installPlatform(), installedMode: isInstalledMode(), canPrompt, installedHere }
}
