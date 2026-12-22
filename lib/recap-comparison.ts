// FT-0197: the year-over-year line under the annual Recap hero figures. Pure: the figures themselves come from the same
// calculation as the Recap (lib/recap-comparison.server.ts), so a comparison can never disagree with its own year.

export interface RecapComparison {
  /** The year compared with (the one before the Recap's year). */
  year: number
  /** The Recap's year is still running, so the earlier year was cut at the same point in its calendar ("so far"). */
  partial: boolean
  shows: number
  artists: number
  venues: number
  /** Shows per month over the same months the Recap's per-month figure covers. */
  perMonth: number
}

export type ComparedFigure = 'shows' | 'artists' | 'venues' | 'perMonth'

/**
 * The words under a figure: "+3 vs 2025", "−2 vs 2025", "same as 2025", with "so far" added for a year still running.
 * Plain text, no colour or arrow. Null when history is unavailable (no comparison, or a figure that is not a number). An earlier year with
 * no recorded shows is not unavailable: the shows line says "No shows recorded in 2025".
 */
export function describeDelta(current: number, comparison: RecapComparison | null | undefined, figure: ComparedFigure): string | null {
  if (!comparison || !Number.isFinite(current)) return null
  const previous = comparison[figure]
  if (!Number.isFinite(previous)) return null
  const suffix = `${comparison.year}${comparison.partial ? ' so far' : ''}`
  // Zero recorded attendance in the earlier year (WS-Q, Q-07): say so on the shows line, and compare nothing else against nothing.
  if (comparison.shows === 0) return figure === 'shows' ? `No shows recorded in ${suffix}` : null
  const digits = figure === 'perMonth' ? 1 : 0
  const scale = 10 ** digits
  const delta = Math.round(current * scale) / scale - Math.round(previous * scale) / scale
  if (Math.abs(delta) < 1 / (2 * scale)) return `same as ${suffix}`
  const size = Math.abs(delta).toFixed(digits)
  return `${delta > 0 ? '+' : '\u2212'}${size} vs ${suffix}`
}
