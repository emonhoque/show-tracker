'use client'

import { useEffect, useState } from 'react'
import { fetchExpenseVisibilityPreference } from '@/components/FinancialPrivacy'
import { useTheme } from '@/components/ThemeProvider'
import { defaultThemeId, themeRegistry } from '@/lib/theme-registry'
import { readOfflinePaused } from '@/lib/offline/store'
import type { SettingsSection } from '@/lib/settings-sections'

/**
 * V2.1.6: the directory describes each category by what is saved now, not by a fixed sentence. A summary that cannot be
 * read (not loaded yet, offline, a failed request) is simply absent, and the row keeps its fixed description.
 * The requests run only while the directory is on screen.
 */
export type SettingsSummaries = Partial<Record<SettingsSection, string>>

const MODE_LABEL = { light: 'Light', dark: 'Dark', system: 'System' } as const

async function json(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal })
    return response.ok ? await response.json() as Record<string, unknown> : null
  } catch { return null }
}

export function useSettingsSummaries({ enabled, username, displayName }: { enabled: boolean; username: string | null | undefined; displayName: string | null | undefined }): SettingsSummaries {
  const { preferences } = useTheme()
  const [remote, setRemote] = useState<SettingsSummaries>({})

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    const put = (id: SettingsSection, text: string | null) => { if (text && !signal.aborted) setRemote((previous) => ({ ...previous, [id]: text })) }
    void (async () => {
      const [notifications, calendar, expenses, paused] = await Promise.all([
        json('/api/notifications/preferences', signal),
        json('/api/calendar/subscription', signal),
        fetchExpenseVisibilityPreference(signal).catch(() => null),
        typeof indexedDB === 'undefined' ? Promise.resolve(null) : readOfflinePaused().catch(() => null),
      ])
      const categories = notifications?.categories
      if (Array.isArray(categories) && categories.length) {
        const on = categories.filter((category: { inApp?: boolean; push?: boolean }) => category.inApp || category.push).length
        put('notifications', on === 0 ? 'All off' : on === categories.length ? 'All on' : `${on} of ${categories.length} on`)
      }
      if (calendar && typeof calendar.available === 'boolean') {
        put('calendar', !calendar.available ? 'Not available' : calendar.active ? 'Subscribed' : 'Not subscribed')
      }
      if (expenses !== null && expenses !== undefined) put('privacy', expenses ? 'Spending shown' : 'Spending hidden by default')
      if (paused !== null) put('offline', paused ? 'Saving paused' : 'Saving on')
    })()
    return () => controller.abort()
  }, [enabled])

  const themeId = preferences.theme_id ?? defaultThemeId
  const own: SettingsSummaries = {
    account: username ? `@${username}` : displayName || undefined,
    appearance: `${themeRegistry[themeId].label} · ${MODE_LABEL[preferences.appearance_mode]}`,
  }
  return { ...remote, ...Object.fromEntries(Object.entries(own).filter(([, value]) => value)) }
}
