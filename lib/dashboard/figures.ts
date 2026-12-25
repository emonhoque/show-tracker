import type { GoalKind, GoalView } from '@/lib/goals'
import { lifetimePeriod, yearPeriod } from '@/lib/goals'
import type { ShowStats } from './types'

export type Period = 'year' | 'all'
export type FigureKey = 'pastShows' | 'sets' | 'uniqueArtists' | 'badges'

const COUNTED_BY: Partial<Record<GoalKind, FigureKey>> = { shows: 'pastShows', unique_artists: 'uniqueArtists' }

/**
 * Which goals a figure can carry ("17 of 20"): the goal counts the same thing, over exactly the time the figure covers, and has reached
 * the same number. Anything else (one artist, another year, a custom period, new venues) keeps its own line, so nothing is ever
 * read as progress towards a goal it is not part of. A figure carries one goal, the first; `goals` arrives closest to done first.
 */
export function figureGoals(goals: readonly GoalView[], values: Pick<ShowStats, 'pastShows' | 'uniqueArtists'>, period: Period, year: number) {
  const covered = period === 'year' ? yearPeriod(year) : lifetimePeriod()
  const joined = new Map<FigureKey, GoalView>()
  const others = goals.filter((goal) => {
    const figure = COUNTED_BY[goal.kind]
    if (!figure || joined.has(figure) || goal.period_start !== covered.period_start || goal.period_end !== covered.period_end) return true
    if (goal.current !== values[figure as 'pastShows' | 'uniqueArtists']) return true
    joined.set(figure, goal)
    return false
  })
  return { joined, others }
}
