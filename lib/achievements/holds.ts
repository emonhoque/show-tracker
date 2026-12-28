// Badges that wait for a decision (FT-0404, DEC-957; MIG-127). When a corrected show date makes a badge possible that was not possible
// before, it is held: the evaluator does not award it until an administrator says yes. A held badge the member earns without those shows is
// awarded like any other. A badge date that rests on such a show is held as well: no date is written
// while it waits. A stored date stays in any case (lib/achievements/corrections.ts). Pure.
import type { HeldAward } from '@/lib/achievements/corrections'
import type { Qualification } from '@/lib/achievements/rules'

export interface BadgeHold {
  badge_key: string
  scope_year: number | null
  kind: 'award' | 'date'
  /** The shows whose date moved. */
  shows: string[]
}

const edition = (key: string, year: number | null) => `${key}|${year ?? ''}`
const holdsOf = (holds: readonly BadgeHold[], kind: BadgeHold['kind']) =>
  new Map(holds.filter((hold) => hold.kind === kind).map((hold) => [edition(hold.badge_key, hold.scope_year), hold]))

/** The held awards that may be given a date. */
export function datesToCheck<T extends HeldAward>(held: readonly T[], holds: readonly BadgeHold[]): T[] {
  const fixed = holdsOf(holds, 'date')
  return held.filter((row) => !fixed.has(edition(row.badge_key, row.scope_year)))
}

/** The new awards that may be written: everything not held, and what is held but also earned `without` the shows whose date moved. */
export function awardsToWrite(awards: readonly Qualification[], holds: readonly BadgeHold[], without: (shows: ReadonlySet<string>) => readonly Qualification[]): Qualification[] {
  const waiting = holdsOf(holds, 'award')
  if (waiting.size === 0) return [...awards]
  const earned = new Map<string, Map<string, Qualification>>()
  return awards.flatMap((award) => {
    const id = edition(award.key, award.scopeYear)
    const hold = waiting.get(id)
    if (!hold) return [award]
    const shows = [...hold.shows].sort(), set = shows.join(' ')
    if (!earned.has(set)) earned.set(set, new Map(without(new Set(shows)).map((q) => [edition(q.key, q.scopeYear), q])))
    return earned.get(set)!.get(id) ?? []
  })
}
