'use client'

import { useEffect, useState } from 'react'
import { useIsClient } from '@/lib/hooks/browser-state'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import { profileOverviewUrl, type LifetimeFigures, type ProfileOverview } from '@/lib/profile-overview'
import { showYear } from '@/lib/show-calendar'

/**
 * The member's lifetime figures and, with `sections`, one fact for each section of the phone list: one request beside the page's own
 * reading, and never needed by it. Figures kept from an earlier visit are shown and read again once.
 */
export function useProfileOverview(sections: boolean) {
  const mounted = useIsClient()
  const url = profileOverviewUrl(sections)
  const first = useFirstAnswer<ProfileOverview>(url)
  const [overview, setOverview] = useState<ProfileOverview | null>(first?.data ?? null)
  const [failed, setFailed] = useState(false)
  const [stale, setStale] = useState(first?.current === false)
  const needed = mounted && (stale || overview === null || (sections && overview.sections === null))
  useEffect(() => {
    if (!needed) return
    const controller = new AbortController()
    const keep = answerKeeper(url)
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load your profile figures')
        const data = await response.json() as ProfileOverview
        if (controller.signal.aborted) return
        keep(data)
        setOverview(data)
        setStale(false)
        setFailed(false)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.error('Error fetching profile overview:', error)
        setFailed(true)
      })
    return () => controller.abort()
  }, [needed, url])
  // The figures hold their place while they load; when they cannot be read there are none to show.
  return { overview, failed, figures: overview?.figures ?? null, loading: !overview && !failed }
}

/** The years to offer, latest first: from this one (or `latest`, if later) back to the member's first show. Without the figures, the latest few. */
export function yearsToOffer(selected: number | 'all', figures: LifetimeFigures | null, loading: boolean, latest = 0): number[] {
  const thisYear = showYear(new Date())
  const chosen = selected === 'all' ? thisYear : selected
  const last = Math.max(thisYear, latest, chosen)
  const first = Math.min(figures ? figures.since ?? thisYear : loading ? thisYear : thisYear - 3, chosen)
  return Array.from({ length: last - first + 1 }, (_, index) => last - index)
}
