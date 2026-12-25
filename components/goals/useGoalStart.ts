'use client'

import { useEffect, useState } from 'react'
import { periodProblem, type GoalKind, type GoalPeriod } from '@/lib/goals'

/**
 * How far the member's own shows already take a goal that is being written, from the server's one counting rule. Null until it is known, or
 * while the goal cannot be counted yet. Asked again only when what is counted changes, never for a new target.
 */
export function useGoalStart(goal: { kind: GoalKind; artistId: string | null } & GoalPeriod, enabled: boolean): number | null {
  const [answer, setAnswer] = useState<{ query: string; current: number } | null>(null)
  const countable = enabled && periodProblem(goal) === null && (goal.kind !== 'artist' || goal.artistId !== null)
  const query = countable ? new URLSearchParams({
    kind: goal.kind, period_kind: goal.period_kind,
    ...(goal.kind === 'artist' && goal.artistId ? { artist_id: goal.artistId } : {}),
    ...(goal.period_start && goal.period_end ? { period_start: goal.period_start, period_end: goal.period_end } : {}),
  }).toString() : ''

  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/goals/start?${query}`, { signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (response.ok && typeof data?.current === 'number') setAnswer({ query, current: data.current })
      } catch { /* the form works without it */ }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query])

  return query && answer?.query === query ? answer.current : null
}
