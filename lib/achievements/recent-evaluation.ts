/*
 * Remembers, per member and per server instance, when an evaluation of their achievements last finished and which years it
 * covered. Only the Recap request uses it, to skip a catch-up evaluation that the page's own all-years load has just done (or
 * is doing): switching between Recap years otherwise ran a full evaluation (about ten reads) for every year viewed.
 * Everything that changes a member's records (an RSVP, a selection, a merchandise save, the Home check) evaluates by itself and
 * never consults this, so a change is never held back. An instance that has not seen the member simply evaluates.
 */
export const RECENT_EVALUATION_MS = 60_000
const MAX_MEMBERS = 5000

export interface RecentEvaluations {
  record(userId: string, years: readonly number[] | undefined, at?: number): void
  covered(userId: string, year: number, at?: number): boolean
}

export function createRecentEvaluations(windowMs: number = RECENT_EVALUATION_MS): RecentEvaluations {
  const finished = new Map<string, { at: number; years: readonly number[] | undefined }>()
  return {
    record(userId, years, at = Date.now()) {
      finished.set(userId, { at, years })
      if (finished.size > MAX_MEMBERS) for (const [id, entry] of finished) if (at - entry.at >= windowMs) finished.delete(id)
    },
    covered(userId, year, at = Date.now()) {
      const entry = finished.get(userId)
      return !!entry && at - entry.at < windowMs && (entry.years === undefined || entry.years.includes(year))
    },
  }
}
