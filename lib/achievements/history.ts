// Historical reconciliation rules (Bundle 2, DEC-358; B-90 requirement 6). Pure functions: no database access, no clock.
//
// V1 awards are not imported. When a member's approved historical identity is claimed, the current evaluator recomputes
// every achievement from their complete history and dates each one by the records (lib/achievements/corrections.ts).
// Two decisions are made here, both from evaluations the evaluator has already run:
//
//   1. Which new awards are HISTORY: the member would not have earned them from records made in V2 alone. They are
//      recorded silently (origin 'backfill', which public.claim_badge_notifications excludes). Any other new award is a
//      live V2 achievement and is announced as usual, even when it was found during a reconciliation.
//   2. Which held awards were earned ONLY through a double count and must be archived (B-90 requirement 6, DEC-268): the
//      member qualified for them while an account and its own identity were counted as two people, and no longer
//      qualify now that the verified link counts them once.
import { COUNTING_DEPENDENT_KEYS } from '@/lib/achievements/catalogue'
import type { HeldAward } from '@/lib/achievements/corrections'
import type { Qualification } from '@/lib/achievements/rules'

export const editionId = (key: string, scopeYear: number | null) => `${key}|${scopeYear ?? ''}`

/**
 * The editions the member qualifies for with all their records but not with the records made in V2 alone. Empty when the
 * member has no history-attributed record (`native` is null): then every award is a live V2 award.
 */
export function historyOnlyEditions(all: readonly Qualification[], native: readonly Qualification[] | null): Set<string> {
  if (!native) return new Set()
  const live = new Set(native.map((q) => editionId(q.key, q.scopeYear)))
  return new Set(all.map((q) => editionId(q.key, q.scopeYear)).filter((id) => !live.has(id)))
}

const COUNTING = new Set(COUNTING_DEPENDENT_KEYS)

/**
 * The held awards earned only through a double count: a co-attendance, crew, squad or member-count award that the same
 * complete records support when every identity is counted as a separate person (`unlinked`, what was counted before any
 * link was verified) but not when verified links count each person once (`linked`, now). Links only ever merge people, so
 * this does not depend on the order links were approved or claimed in. The difference between the two
 * evaluations is exactly the counting, so anything else that no longer qualifies (a deleted show, a changed RSVP) is
 * never archived. An award that still qualifies without the duplicate stays active.
 */
export function doubleCountedAwards(
  held: readonly HeldAward[], linked: readonly Qualification[], unlinked: readonly Qualification[],
): HeldAward[] {
  const now = new Set(linked.map((q) => editionId(q.key, q.scopeYear)))
  const before = new Set(unlinked.map((q) => editionId(q.key, q.scopeYear)))
  return held.filter((row) => {
    if (!COUNTING.has(row.badge_key)) return false
    const id = editionId(row.badge_key, row.scope_year)
    return before.has(id) && !now.has(id)
  })
}
