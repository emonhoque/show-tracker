// The people Going to each show, as the achievement rules count them (MAINT-15 part C, decision D3). Pure: the evaluator
// (lib/badges.ts) reads the rows with the server role and passes them here; nothing here leaves the evaluator.
import { LEGACY_PREFIX } from '@/lib/achievements/rules'

export type GoingRow = { id: string; show_id: string; user_id: string | null; name: string | null }
export type LegacyIdentityRow = { id: string; legacy_name: string; user_id: string | null }
export type ShowGoing = { people: Set<string>; unnamed: number }

/**
 * A member's RSVP counts as the account. An RSVP without an account counts through the pinned identity mapping
 * (public.legacy_identities, matched on the exact stored legacy name, as the claim itself is): the claiming account
 * once claimed, otherwise the identity. So a claimed person is one person, and the result does not depend on who has
 * claimed or signed in yet. An RSVP with neither counts only at its own show (`unnamed`). Display names are never
 * compared with each other, and the mapping is never returned beyond these opaque keys.
 */
export function goingPeople(rows: readonly GoingRow[], identities: readonly LegacyIdentityRow[]): Map<string, ShowGoing> {
  const byName = new Map(identities.map((identity) => [identity.legacy_name, identity]))
  const result = new Map<string, ShowGoing>()
  for (const row of rows) {
    const entry = result.get(row.show_id) ?? { people: new Set<string>(), unnamed: 0 }
    result.set(row.show_id, entry)
    if (row.user_id) {
      entry.people.add(row.user_id)
      continue
    }
    const identity = row.name ? byName.get(row.name) : undefined
    if (identity) entry.people.add(identity.user_id ?? `${LEGACY_PREFIX}${identity.id}`)
    else entry.unnamed++
  }
  return result
}
