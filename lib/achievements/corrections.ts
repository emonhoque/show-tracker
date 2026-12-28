// ---------------------------------------------------------------------------
// The achieved dates of held awards (MAINT-15 part C, decision D4; MIG-042). Pure functions: no database access, no clock.
//
// The rules (rules.ts) reconstruct the earliest Eastern date on which the member met each achievement's current
// criteria. An award keeps the achieved date it was first given (owner direction, 2026-12-28): when historical data is
// corrected later (an older show entered, a show's date, venue, lineup or group changed, a show or an answer removed),
// the date is neither moved nor cleared. This supersedes the re-dating of D4 and the withdrawal of DEC-266 and DEC-268.
//
// The evaluator still writes a first date (dateCorrections): an award without one, such as a legacy award or one that
// rested on a merchandise item awaiting its purchase date, gains the date its records give, and keeps it from then on.
// public.correct_badge_dates writes it, changing only the achieved date, the evidence and the rule version.
//
// Where the records say something else than a stored date, that is only told (dateDifferences, datingReport): another
// known date, or none (the records with known dates no longer give it). A merchandise item without a purchase date is
// no such difference while the dated records still give exactly the stored date.
//
// Judged only after a complete evaluation (a failed read writes nothing), and only for definitions this evaluation
// covered: archived secrets, retired and superseded keys are never touched.
//
// Never: a recorded date (unlocked_at), key, scope or owner changed; a row created or removed; a notification sent.
// Rows are matched by their exact key and scope year, never through a superseded key.
// ---------------------------------------------------------------------------

import { DEFINITIONS, keyStatus } from '@/lib/achievements/catalogue'
import type { Evidence, Qualification, RuleInput } from '@/lib/achievements/rules'
import { appDay } from '@/lib/show-calendar'

export interface HeldAward {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata: Record<string, unknown> | null
}

export interface DateCorrection {
  badge_key: string
  scope_year: number | null
  /** The date the records give; null only with `withdraw`. */
  achievedOn: string | null
  evidence: Evidence
  rule: string
  /** Current records demonstrably no longer support the stored date. Only told, never written. */
  withdraw?: true
}

/** What, beyond the current qualifications, decides whether the records differ from a stored date. */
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
 * The dates to write: every held active or evaluated secret edition without an achieved date whose current qualification
 * has a known one. A stored date is never compared, so it never changes.
 */
export function dateCorrections(all: readonly Qualification[], held: readonly HeldAward[], { secrets }: Pick<CorrectionContext, 'secrets'>): DateCorrection[] {
  return dateDifferences(all, held.filter((row) => row.metadata?.v !== 1 || !storedAchievedOn(row)), { secrets, datedOnly: [] })
}

/**
 * Every held active or evaluated secret edition whose current qualification has a known date different from the stored one
 * (or that has none stored), and every stored date that current records demonstrably no longer support. In key order, so
 * the same records always give the same list. For a preview or a review: only dateCorrections may be written.
 */
export function dateDifferences(all: readonly Qualification[], held: readonly HeldAward[], context: CorrectionContext): DateCorrection[] {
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
  /** Held editions without one (the award says "Recorded [date]"). */
  undated: number
  /** Dated editions whose stored date current records demonstrably no longer support, for review. The date stays. */
  unsupported: number
  /** Held editions whose achieved date is later than the recorded date, for review: [scope year, achieved, recorded]. */
  laterThanRecorded: Array<[number | null, string, string]>
}

/**
 * The dry-run report for one member: per definition, how many held editions end up dated and undated, and every
 * achieved date later than the date the award was recorded. Counts and dates only, never evidence or identities.
 */
export function datingReport(all: readonly Qualification[], held: readonly HeldAward[], context: CorrectionContext): DatingLine[] {
  const plan = planner(all, context)
  const lines = new Map<string, DatingLine>()
  for (const row of held) {
    const decided = plan(row)
    if (decided.kind === 'unevaluated') continue
    const line = lines.get(row.badge_key) ?? { key: row.badge_key, dated: 0, undated: 0, unsupported: 0, laterThanRecorded: [] }
    lines.set(row.badge_key, line)
    const achieved = (row.metadata?.v === 1 ? storedAchievedOn(row) : null) ?? (decided.kind === 'set' ? decided.q.achievedOn : null)
    if (decided.kind === 'withdraw') line.unsupported++
    if (!achieved) { line.undated++; continue }
    line.dated++
    const recorded = appDay(row.unlocked_at)
    if (achieved > recorded) line.laterThanRecorded.push([row.scope_year, achieved, recorded])
  }
  return [...lines.values()].sort((a, b) => a.key.localeCompare(b.key))
}
