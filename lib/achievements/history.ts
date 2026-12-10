// Historical reconciliation rules (Bundle 2, DEC-358; B-90 requirement 6). Pure functions: no database access, no clock.
//
// V1 awards are not imported. When a member's approved historical identity is claimed, the current evaluator recomputes
// every achievement from their complete history and dates each one by the records (lib/achievements/corrections.ts).
// Two decisions are made here, both from evaluations the evaluator has already run:
//
//   1. Which new awards are HISTORY (DEC-362): the carried-over records alone are enough to earn them, and the member's
//      own V2 records alone are not (so no V2 activity was needed). They are recorded silently (origin 'backfill', which
//      public.claim_badge_notifications excludes). Any other new award is a live V2 achievement and is announced as usual,
//      even when carried-over records contribute to it and even when it was found during a reconciliation: an award that
//      needed a record made in V2 to complete it was completed by V2 activity.
//   2. Which held awards were earned ONLY through a double count and must be archived (B-90 requirement 6, DEC-268): the
//      member qualified for them while an account and its own identity were counted as two people, and no longer
//      qualify now that the verified link counts them once.
import { COUNTING_DEPENDENT_KEYS } from '@/lib/achievements/catalogue'
import type { HeldAward } from '@/lib/achievements/corrections'
import type { Qualification } from '@/lib/achievements/rules'

export const editionId = (key: string, scopeYear: number | null) => `${key}|${scopeYear ?? ''}`

/**
 * The editions that are retrospective: the member's carried-over records alone satisfy them (`historical`) and their V2
 * records alone do not (`native`). The rule depends only on which records exist and what the rules require, never on the
 * order the identities were claimed in, on when a reconciliation ran, or on whether an evaluation was interrupted, so a
 * repeated or late evaluation classifies an award the same way and an award is classified once, when it is first recorded.
 *   - 7 carried-over shows, a five-show award: retrospective (silent).
 *   - the same member later completes three V2 shows and reaches ten: neither set alone satisfies ten, so it is live.
 *   - V2 records that satisfy an award by themselves: live, whatever else the member carried over.
 * Empty when the member has no carried-over record (`historical` is null): then every award is a live V2 award.
 */
export function retrospectiveEditions(historical: readonly Qualification[] | null, native: readonly Qualification[]): Set<string> {
  if (!historical) return new Set()
  const live = new Set(native.map((q) => editionId(q.key, q.scopeYear)))
  return new Set(historical.map((q) => editionId(q.key, q.scopeYear)).filter((id) => !live.has(id)))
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
