// ---------------------------------------------------------------------------
// Achieved-date corrections (MAINT-15 part C, decision D4; MIG-042). Pure functions: no database access, no clock.
//
// The rules (rules.ts) reconstruct the earliest Eastern date on which the member met each achievement's current
// criteria. When current records support a different known date for an edition the member already holds (an older
// show entered later, a corrected show date, a late legacy claim), the evaluator sends that date to
// public.correct_badge_dates, which changes only the achieved date, the evidence and the rule version.
//
// A stored date that current records give no date for is one of two cases (owner direction, MAINT-15 final corrections):
//   - Temporary lack of evidence: the records the date rests on still give exactly that date, and the only uncertainty
//     is a record added since without a date (a merchandise item awaiting its purchase date). The date is kept; once the
//     item is dated the rules either confirm it or move it to a known earlier date.
//   - Demonstrated unsupported: the records with known dates no longer give that date (the edition no longer qualifies,
//     or its dated evidence was removed, re-dated or had its date cleared). The date is withdrawn: the award shows
//     "Recorded [date]" until records support a date again, which the next evaluation then writes.
// Both are judged only after a complete evaluation (a failed read writes nothing), and only for definitions this
// evaluation covered: archived secrets, retired and superseded keys are never touched.
//
// Never: a recorded date (unlocked_at), key, scope or owner changed; a row created or removed; a notification sent.
// Awards are permanent whatever happens to their date. Rows are matched by their exact key and scope year, never through
// a superseded key.
//
// This supersedes MAINT-12 design R-12 ("written once at award time and never rewritten") for achieved dates only;
// the recorded date stays written once (DEC-242).
// ---------------------------------------------------------------------------

import { DEFINITIONS, keyStatus } from '@/lib/achievements/catalogue'
import type { Evidence, Qualification, RuleInput } from '@/lib/achievements/rules'
import { showDay } from '@/lib/show-calendar'

export interface HeldAward {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata: Record<string, unknown> | null
}

export interface DateCorrection {
  badge_key: string
  scope_year: number | null
  /** The corrected date; null only with `withdraw`. */
  achievedOn: string | null
  evidence: Evidence
  rule: string
  /** The stored date is withdrawn because current records demonstrably no longer support it. */
  withdraw?: true
}

/** What, beyond the current qualifications, decides whether a stored date without a reconstructed one is kept. */
export interface CorrectionContext {
  /** Qualifications from records with known dates only (see `datedRecordsOnly`). */
  datedOnly: readonly Qualification[]
  /** The secret keys and merchandise twins this evaluation covered; other secret awards are left as they are. */
  secrets: ReadonlySet<string>
}

/** The same input without merchandise that lacks a purchase date: what the dated records alone establish. */
export function datedRecordsOnly(input: RuleInput): RuleInput {
  return { ...input, merch: input.merch.filter((item) => !!item.purchaseDate) }
}

/** At most this many corrections go in one call (the function's own limit). */
export const CORRECTION_BATCH = 1000

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const edition = (key: string, scopeYear: number | null) => `${key}|${scopeYear ?? ''}`

/** The rule version an award's metadata names. */
export const ruleOf = (key: string) => `${key}@${DEFINITIONS[key]?.ruleVersion ?? 1}`

/** The date stored on a held award, when it has a well-formed one. */
export function storedAchievedOn(row: Pick<HeldAward, 'metadata'>): string | null {
  const value = row.metadata?.achievedOn
  return typeof value === 'string' && DAY.test(value) ? value : null
}

/** Each edition's earliest known qualification (a rule may report one edition more than once). */
function earliestByEdition(all: readonly Qualification[]): Map<string, Qualification> {
  const result = new Map<string, Qualification>()
  for (const q of all) {
    const id = edition(q.key, q.scopeYear)
    const existing = result.get(id)
    if (!existing || (q.achievedOn !== null && (existing.achievedOn === null || q.achievedOn < existing.achievedOn))) result.set(id, q)
  }
  return result
}

type Plan =
  | { kind: 'unevaluated' }
  | { kind: 'keep'; date: string | null }
  | { kind: 'set'; q: Qualification & { achievedOn: string } }
  | { kind: 'withdraw'; evidence: Evidence }

function planner(all: readonly Qualification[], context: CorrectionContext) {
  const current = earliestByEdition(all)
  const dated = earliestByEdition(context.datedOnly)
  return (row: HeldAward): Plan => {
    const status = keyStatus(row.badge_key)
    if (status !== 'active' && status !== 'secret') return { kind: 'unevaluated' }
    if (status === 'secret' && !context.secrets.has(row.badge_key)) return { kind: 'unevaluated' }
    const id = edition(row.badge_key, row.scope_year)
    const q = current.get(id)
    const stored = row.metadata?.v === 1 ? storedAchievedOn(row) : null
    if (q?.achievedOn && DAY.test(q.achievedOn)) {
      return row.metadata?.v === 1 && stored === q.achievedOn ? { kind: 'keep', date: stored } : { kind: 'set', q: q as Qualification & { achievedOn: string } }
    }
    // No date from current records. Nothing stored: nothing to decide. Still given by the dated records: temporary.
    if (!stored || dated.get(id)?.achievedOn === stored) return { kind: 'keep', date: stored }
    return { kind: 'withdraw', evidence: q?.evidence ?? {} }
  }
}

/**
 * The corrections for the awards the member holds: every held active or evaluated secret edition whose current
 * qualification has a known date different from the stored one (or which has no version 1 metadata yet), and every stored
 * date that current records demonstrably no longer support (withdrawn). In key order, so the same records always give the
 * same list.
 */
export function dateCorrections(all: readonly Qualification[], held: readonly HeldAward[], context: CorrectionContext): DateCorrection[] {
  const plan = planner(all, context)
  const result: DateCorrection[] = []
  for (const row of held) {
    const decided = plan(row)
    const base = { badge_key: row.badge_key, scope_year: row.scope_year, rule: ruleOf(row.badge_key) }
    if (decided.kind === 'set') result.push({ ...base, achievedOn: decided.q.achievedOn, evidence: decided.q.evidence })
    if (decided.kind === 'withdraw') result.push({ ...base, achievedOn: null, evidence: decided.evidence, withdraw: true })
  }
  return result.sort((a, b) => a.badge_key.localeCompare(b.badge_key) || (a.scope_year ?? 0) - (b.scope_year ?? 0))
}

/** One definition's line in the reconciliation dry run (DATABASE §5.10 step 3, MAINT-15 gap 4). */
export interface DatingLine {
  key: string
  /** Held editions with a known achieved date after reconciliation. */
  dated: number
  /** Held editions whose records support no date (the award keeps "Recorded [date]"). */
  undated: number
  /** Of those, editions whose stored date current records demonstrably no longer support (withdrawn, for review). */
  withdrawn: number
  /** Held editions whose reconstructed date is later than the recorded date, for review: [scope year, achieved, recorded]. */
  laterThanRecorded: Array<[number | null, string, string]>
}

/**
 * The dry-run report for one member: per definition, how many held editions end up dated and undated, and every
 * reconstructed date later than the date the award was recorded. Counts and dates only, never evidence or identities.
 */
export function datingReport(all: readonly Qualification[], held: readonly HeldAward[], context: CorrectionContext): DatingLine[] {
  const plan = planner(all, context)
  const lines = new Map<string, DatingLine>()
  for (const row of held) {
    const decided = plan(row)
    if (decided.kind === 'unevaluated') continue
    const line = lines.get(row.badge_key) ?? { key: row.badge_key, dated: 0, undated: 0, withdrawn: 0, laterThanRecorded: [] }
    lines.set(row.badge_key, line)
    const achieved = decided.kind === 'set' ? decided.q.achievedOn : decided.kind === 'keep' ? decided.date : null
    if (decided.kind === 'withdraw') line.withdrawn++
    if (!achieved) { line.undated++; continue }
    line.dated++
    const recorded = showDay(row.unlocked_at)
    if (achieved > recorded) line.laterThanRecorded.push([row.scope_year, achieved, recorded])
  }
  return [...lines.values()].sort((a, b) => a.key.localeCompare(b.key))
}
