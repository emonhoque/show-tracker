'use client'

import { useEffect, useRef, useState } from 'react'
import { EXPENSE_VISIBILITY_URL } from '@/components/FinancialPrivacy'
import { useTheme } from '@/components/ThemeProvider'
import { defaultThemeId, themeRegistry } from '@/lib/theme-registry'
import { readOfflinePaused } from '@/lib/offline/store'
import { useFirstAnswers } from '@/lib/page-answers'
import type { SettingsSection } from '@/lib/settings-sections'

/**
 * V2.1.6: the directory describes each category by what is saved now, not by a fixed sentence. A summary that cannot be
 * read (not loaded yet, offline, a failed request) is simply absent, and the row keeps its fixed description.
 * The requests run only while the directory is on screen.
 */
export type SettingsSummaries = Partial<Record<SettingsSection, string>>

const MODE_LABEL = { light: 'Light', dark: 'Dark', system: 'System' } as const

type Answer = Record<string, unknown> | null
/** What the three summaries are read from, in the order `summariesOf` takes them. */
const SOURCES = ['/api/notifications/preferences', '/api/calendar/subscription', EXPENSE_VISIBILITY_URL] as const

/** What each answer says of its category. An answer that is missing or not what it should be says nothing. */
function summariesOf([notifications, calendar, expenses]: readonly Answer[]): SettingsSummaries {
  const categories = notifications?.categories, shown = expenses?.show_expenses_by_default
  const summaries: SettingsSummaries = {}
  if (Array.isArray(categories) && categories.length) {
    const on = categories.filter((category: { inApp?: boolean; push?: boolean }) => category.inApp || category.push).length
    summaries.notifications = on === 0 ? 'All off' : on === categories.length ? 'All on' : `${on} of ${categories.length} on`
  }
  if (calendar && typeof calendar.available === 'boolean') {
    summaries.calendar = !calendar.available ? 'Not available' : calendar.active ? 'Subscribed' : 'Not subscribed'
  }
  if (typeof shown === 'boolean') summaries.privacy = shown ? 'Spending shown' : 'Spending hidden by default'
  return summaries
}

async function json(url: string, signal: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal })
    return response.ok ? await response.json() as Record<string, unknown> : null
  } catch { return null }
}

export function useSettingsSummaries({ enabled, elsewhere, username, displayName }: { enabled: boolean; /** A category is open. */ elsewhere: boolean; username: string | null | undefined; displayName: string | null | undefined }): SettingsSummaries {
  const { preferences } = useTheme()
  // The page brings them on a phone. Ones kept from an earlier visit are not shown: a choice changed since would say its old value first.
  const first = useFirstAnswers<Answer>(SOURCES)
  const [given] = useState(() => (first?.current ? summariesOf(first.data) : null))
  const [remote, setRemote] = useState<SettingsSummaries>(given ?? {})
  // The page's answers are for its opening. Once a category has been open they may be of the past, and all are read again.
  const opening = useRef(given !== null)

  useEffect(() => {
    if (elsewhere) opening.current = false
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    const put = (summaries: SettingsSummaries) => { if (!signal.aborted) setRemote((previous) => ({ ...previous, ...summaries })) }
    const readRest = !opening.current
    void (async () => {
      const [answers, paused] = await Promise.all([
        readRest ? Promise.all(SOURCES.map((url) => json(url, signal))) : null,
        typeof indexedDB === 'undefined' ? Promise.resolve(null) : readOfflinePaused().catch(() => null),
      ])
      if (signal.aborted) return
      opening.current = false
      put({ ...(answers && summariesOf(answers)), ...(paused !== null && { offline: paused ? 'Saving paused' : 'Saving on' }) })
    })()
    return () => controller.abort()
  }, [enabled, elsewhere])

  const themeId = preferences.theme_id ?? defaultThemeId
  const own: SettingsSummaries = {
    account: username ? `@${username}` : displayName || undefined,
    appearance: `${themeRegistry[themeId].label} · ${MODE_LABEL[preferences.appearance_mode]}`,
  }
  return { ...remote, ...Object.fromEntries(Object.entries(own).filter(([, value]) => value)) }
}
