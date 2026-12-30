'use client'

import { useEffect, useRef, useState } from 'react'
import { EXPENSE_VISIBILITY_URL } from '@/components/FinancialPrivacy'
import { useFeatures } from '@/components/features/FeatureVisibility'
import type { AvailableFeature } from '@/lib/feature-access'
import { shownCategories, type FeatureChoices } from '@/lib/features'
import { useFirstAnswers } from '@/lib/page-answers'

/**
 * What the tiles of the Settings Board say is saved now (FT-0387). A fact that cannot be read (not loaded yet, offline, a failed request)
 * is simply absent, and its tile keeps the section's fixed description. The requests run only while the Board is on screen. The calendar
 * and offline tiles hold a switch and bring their own state.
 */
export interface SettingsFacts {
  notifications?: { inApp: number; push: number; quiet: { start: string; end: string } | null }
  /** Amounts are always shown. */
  spendingShown?: boolean
  /** The member's name may appear on show artwork and in Discord reminders. */
  nameShared?: boolean
  /** What the member reported as wrong; the tile is there once there is something. */
  corrections?: { all: number; open: number }
}

type Answer = Record<string, unknown> | null
/** What the facts are read from, in the order `factsOf` takes them. */
const SOURCES = ['/api/notifications/preferences', EXPENSE_VISIBILITY_URL, '/api/profile/attendance-name-sharing', '/api/corrections'] as const

function factsOf([notifications, expenses, name, corrections]: readonly Answer[], choices: FeatureChoices, off: readonly AvailableFeature[]): SettingsFacts {
  const facts: SettingsFacts = {}
  // A hidden feature's category is not in Notifications either (FT-0384), so it is not counted.
  const categories = Array.isArray(notifications?.categories) ? shownCategories(notifications.categories as { id: string; inApp?: boolean; push?: boolean }[], choices, off) : null, settings = notifications?.settings as Record<string, unknown> | undefined
  if (categories) {
    const { quietEnabled, quietStart, quietEnd } = settings ?? {}
    facts.notifications = {
      inApp: categories.filter((category) => category.inApp).length,
      push: categories.filter((category) => category.push).length,
      quiet: quietEnabled === true && typeof quietStart === 'string' && typeof quietEnd === 'string' ? { start: quietStart, end: quietEnd } : null,
    }
  }
  if (typeof expenses?.show_expenses_by_default === 'boolean') facts.spendingShown = expenses.show_expenses_by_default
  if (typeof name?.share_attendance_names === 'boolean') facts.nameShared = name.share_attendance_names
  if (Array.isArray(corrections?.corrections)) facts.corrections = { all: corrections.corrections.length, open: (corrections.corrections as { state?: string }[]).filter(({ state }) => state === 'open').length }
  return facts
}

async function json(url: string, signal: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal })
    return response.ok ? await response.json() as Record<string, unknown> : null
  } catch { return null }
}

export function useSettingsFacts({ enabled, elsewhere }: { enabled: boolean; /** A section is open. */ elsewhere: boolean }): SettingsFacts {
  // The page brings them on a phone. Ones kept from an earlier visit are not shown: a choice changed since would say its old value first.
  const { choices, off } = useFeatures()
  const first = useFirstAnswers<Answer>(SOURCES)
  const [given] = useState(() => (first?.current ? factsOf(first.data, choices, off) : null))
  const [facts, setFacts] = useState<SettingsFacts>(given ?? {})
  // The page's answers are for its opening. Once a section has been open they may be of the past, and all are read again.
  const opening = useRef(given !== null)

  useEffect(() => {
    if (elsewhere) opening.current = false
    if (!enabled || opening.current) return
    const controller = new AbortController()
    void Promise.all(SOURCES.map((url) => json(url, controller.signal))).then((answers) => {
      if (!controller.signal.aborted) setFacts((previous) => ({ ...previous, ...factsOf(answers, choices, off) }))
    })
    return () => controller.abort()
  }, [enabled, elsewhere, choices, off])

  return facts
}
